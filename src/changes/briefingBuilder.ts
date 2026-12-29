import * as fs from 'fs';
import * as path from 'path';
import {
    AffectedCaller, Briefing, BriefingGroup, ChangeBase, ChangeFact, ChangeRange, CoverageNote, OtherChangedFile
} from './changeTypes';
import { diffReaderBudget, FileChange, readHunks, readNameStatus } from './diffReader';
import { diffUnitFacts, diffValues, UnitFactChange } from './factDiff';
import { catFileBatch, runGit } from './gitRunner';
import { ImpactFinder } from './impact';
import {
    BriefingMarker, hashWorkingTree, isRepoguidePath, readSnapshotFile, resolveBase, resolveHead, workingTreeChanges
} from './rangeResolver';
import { classifyUnits, FileVersions, UnitChange } from './unitDiff';
import { BriefingUnit, isBriefingLanguage, languageTier, ParsedFile, parseFileForBriefing } from './unitModel';
import { detectLanguage } from '../indexing/languageDetector';

/**
 * The deterministic change briefing (ADR-009 options A and D, T-020): range, diff to units,
 * fact diff, callers, grouping. No model is called anywhere on this path.
 */

export interface BuildBriefingOptions {
    base: ChangeBase;
    /** Default true: staged, unstaged and untracked files are included. */
    includeWorkingTree?: boolean;
    now?: Date;
}

/** Files bigger than this are listed at file level only. */
const MAX_FILE_BYTES = 2 * 1024 * 1024;

const TEST_PATH = /(^|\/)(tests?|__tests__|spec|specs)\/|\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]*\.py$|_test\.py$|(^|\/)conftest\.py$/;

export function areaOf(file: string): string {
    const dir = path.posix.dirname(file);
    if (dir === '.') {
        return '(repository root)';
    }
    const parts = dir.split('/');
    if (['src', 'lib', 'app', 'packages', 'pkg', 'apps'].includes(parts[0]) && parts.length > 1) {
        return parts.slice(0, 2).join('/');
    }
    return parts[0];
}

function isTestFile(file: string, parsed?: ParsedFile): boolean {
    return TEST_PATH.test(file) || parsed?.role === 'test';
}

interface PendingFile {
    change: FileChange;
    /** Old side comes from the "mark as read" snapshot, not from git. */
    snapshotOld?: string | null;
}

async function gitToplevel(dir: string): Promise<string> {
    try {
        return path.resolve((await runGit(dir, ['rev-parse', '--show-toplevel'])).trim());
    } catch (e) {
        throw new Error(`${dir} is not inside a git repository (or git is not installed): ${(e as Error).message}`);
    }
}

async function commitsByFile(repoRoot: string, baseSha: string, headSha: string): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (baseSha === headSha) {
        return map;
    }
    let current = '';
    await runGit(repoRoot, ['log', '--format=%x00%H', '--name-only', '--find-renames', `${baseSha}..${headSha}`], {
        onLine: line => {
            if (line.startsWith('\0')) {
                current = line.slice(1);
            } else if (line.trim() && current) {
                map.set(line, [...(map.get(line) ?? []), current]);
            }
        }
    });
    return map;
}

export async function buildBriefing(repoPath: string, options: BuildBriefingOptions): Promise<Briefing> {
    const t0 = Date.now();
    const now = options.now ?? new Date();
    const includeWorkingTree = options.includeWorkingTree ?? true;
    const repoRoot = await gitToplevel(repoPath);
    const headSha = await resolveHead(repoRoot);
    const resolved = await resolveBase(repoRoot, options.base, headSha);
    const baseSha = resolved.baseSha;
    const marker: BriefingMarker | null = resolved.marker;
    const notes: string[] = [];
    const fileLevelOnly: CoverageNote['fileLevelOnly'] = [];

    // --- 1. which files changed --------------------------------------------------------------
    const wt = includeWorkingTree ? await workingTreeChanges(repoRoot) : { changed: [], untracked: [] };
    const wtSet = new Set([...wt.changed, ...wt.untracked]);
    const listed = (await readNameStatus(repoRoot, baseSha, includeWorkingTree ? null : headSha))
        .filter(f => !isRepoguidePath(f.newPath ?? f.oldPath ?? ''));
    const pending = new Map<string, PendingFile>();
    for (const f of listed) {
        pending.set(f.newPath ?? (f.oldPath as string), { change: f });
    }
    for (const u of wt.untracked) {
        if (!pending.has(u) && isBriefingLanguage(u)) {
            pending.set(u, { change: { status: 'A', newPath: u, oldRanges: [], newRanges: [] } });
        }
    }
    if (marker && includeWorkingTree) {
        // since the last briefing: uncommitted files read then are compared with what was read
        for (const p of Object.keys(marker.snapshot)) {
            const snap = readSnapshotFile(repoRoot, marker, p);
            if (snap === undefined) {
                continue;
            }
            const abs = path.join(repoRoot, p);
            const exists = fs.existsSync(abs);
            const current = exists ? fs.readFileSync(abs, 'utf8') : null;
            if (current === snap) {
                pending.delete(p);
                continue;
            }
            const existing = pending.get(p);
            const status = snap === null ? 'A' : current === null ? 'D' : 'M';
            pending.set(p, {
                change: {
                    status, oldPath: snap === null ? undefined : (existing?.change.status === 'R' ? existing.change.oldPath : p),
                    newPath: current === null ? undefined : p, oldRanges: [], newRanges: []
                },
                snapshotOld: snap
            });
        }
    }
    let files = [...pending.values()].sort((a, b) => (a.change.newPath ?? a.change.oldPath ?? '').localeCompare(b.change.newPath ?? b.change.oldPath ?? ''));
    let omittedFiles = 0;
    if (files.length > diffReaderBudget.maxFiles) {
        omittedFiles = files.length - diffReaderBudget.maxFiles;
        files = files.slice(0, diffReaderBudget.maxFiles);
        notes.push(`${omittedFiles + files.length} files changed: only the first ${diffReaderBudget.maxFiles} (by path) were analysed`);
    }
    const tGit0 = Date.now();
    const gitFiles = files.filter(f => f.snapshotOld === undefined && f.change.status === 'M' && languageTier(detectLanguage(f.change.newPath ?? '')) > 0);
    const hunkBudgetHit = gitFiles.length > 0
        ? await readHunks(repoRoot, baseSha, includeWorkingTree ? null : headSha, gitFiles.map(f => f.change), diffReaderBudget.maxHunks)
        : false;
    if (hunkBudgetHit) {
        notes.push(`more than ${diffReaderBudget.maxHunks} changed regions: files after the cut were compared unit by unit`);
    }

    // --- 2. both versions of every source file, from disk and from git ------------------------
    const needOld: string[] = [];
    const needNew: string[] = [];
    for (const f of files) {
        const lang = detectLanguage(f.change.newPath ?? f.change.oldPath ?? '');
        if (languageTier(lang) === 0) {
            continue;
        }
        if (f.change.oldPath && f.snapshotOld === undefined) {
            needOld.push(`${baseSha}:${f.change.oldPath}`);
        }
        if (f.change.newPath && !includeWorkingTree) {
            needNew.push(`${headSha}:${f.change.newPath}`);
        }
    }
    const blobs = await catFileBatch(repoRoot, [...needOld, ...needNew]);
    const gitMs = Date.now() - tGit0;

    const tParse0 = Date.now();
    const versions: FileVersions[] = [];
    const otherFiles: OtherChangedFile[] = [];
    const changedNewFiles = new Map<string, ParsedFile>();
    const parsedNew = new Map<string, ParsedFile>();
    const parsedOld = new Map<string, ParsedFile>();
    const fileCommitted = (p?: string) => !includeWorkingTree || !(p && wtSet.has(p));
    for (const f of files) {
        const c = f.change;
        const display = c.newPath ?? (c.oldPath as string);
        const lang = detectLanguage(display);
        const tier = languageTier(lang);
        const committed = fileCommitted(c.newPath) && fileCommitted(c.oldPath) && f.snapshotOld === undefined;
        const statusWord: OtherChangedFile['status'] = c.status === 'A' ? 'added' : c.status === 'D' ? 'removed' : c.status === 'R' ? 'renamed' : 'modified';
        if (tier === 0) {
            otherFiles.push({ file: display, oldFile: c.status === 'R' ? c.oldPath : undefined, status: statusWord, committed });
            continue;
        }
        let oldText: string | null = null;
        let newText: string | null = null;
        if (c.oldPath) {
            oldText = f.snapshotOld !== undefined ? f.snapshotOld : (blobs.get(`${baseSha}:${c.oldPath}`)?.toString('utf8') ?? null);
        }
        if (c.newPath) {
            if (includeWorkingTree) {
                try {
                    const abs = path.join(repoRoot, c.newPath);
                    newText = fs.statSync(abs).size > MAX_FILE_BYTES ? null : fs.readFileSync(abs, 'utf8');
                    if (newText === null) {
                        fileLevelOnly.push({ file: display, reason: `larger than ${MAX_FILE_BYTES / 1024 / 1024} MB` });
                    }
                } catch {
                    newText = null;
                }
            } else {
                newText = blobs.get(`${headSha}:${c.newPath}`)?.toString('utf8') ?? null;
            }
        }
        if ((oldText?.length ?? 0) > MAX_FILE_BYTES || (c.newPath && newText === null && c.status !== 'D')) {
            otherFiles.push({ file: display, oldFile: c.status === 'R' ? c.oldPath : undefined, status: statusWord, committed });
            if (!fileLevelOnly.some(x => x.file === display)) {
                fileLevelOnly.push({ file: display, reason: 'too large or unreadable' });
            }
            continue;
        }
        const oldParsed = c.oldPath && oldText !== null ? parseFileForBriefing(c.oldPath, oldText) : undefined;
        const newParsed = c.newPath && newText !== null ? parseFileForBriefing(c.newPath, newText) : undefined;
        if (oldParsed && c.oldPath) {
            parsedOld.set(c.oldPath, oldParsed);
        }
        if (newParsed && c.newPath) {
            parsedNew.set(c.newPath, newParsed);
            changedNewFiles.set(c.newPath, newParsed);
        }
        if (tier === 2) {
            fileLevelOnly.push({ file: display, reason: `${lang}: unit-level only (no value, condition or call diff)` });
        }
        versions.push({
            oldPath: c.oldPath, newPath: c.newPath, old: oldParsed, new: newParsed,
            oldRanges: c.oldRanges, newRanges: c.newRanges,
            allCandidates: c.status !== 'M' || f.snapshotOld !== undefined || Boolean(c.hunksOmitted)
        });
    }
    const unitChanges = classifyUnits(versions);
    // Exported object literals (`module.exports = {...}`) are not units, so their values are
    // compared file by file (T-028, ledger #163).
    const exportedValueChanges = versions
        .map(v => ({ v, changes: v.old && v.new ? diffValues(v.old.exportedValues, v.new.exportedValues) : [] }))
        .filter(x => x.changes.length > 0);

    // --- 3. committed or only in the working tree ---------------------------------------------
    const committedFiles = new Set<string>();
    if (includeWorkingTree && baseSha !== headSha) {
        const out = await runGit(repoRoot, ['diff', '-z', '--name-status', '--find-renames', baseSha, headSha, '--']);
        for (const part of out.split('\0')) {
            if (part && !/^[A-Z]\d*$/.test(part)) {
                committedFiles.add(part);
            }
        }
    }
    // Files whose old side is the "mark as read" snapshot: what changed since then may have been
    // committed after the mark, so they are compared with HEAD like any other file.
    const snapshotPaths = new Set(files.filter(f => f.snapshotOld !== undefined).flatMap(f => [f.change.newPath, f.change.oldPath]).filter((p): p is string => Boolean(p)));
    const headParsedCache = new Map<string, ParsedFile | null>();
    const headVersionSpecs: string[] = [];
    for (const uc of [...unitChanges, ...exportedValueChanges.map(x => x.v)]) {
        for (const p of [uc.newPath, uc.oldPath]) {
            if (p && wtSet.has(p) && (committedFiles.has(p) || snapshotPaths.has(p)) && !headVersionSpecs.includes(`${headSha}:${p}`)) {
                headVersionSpecs.push(`${headSha}:${p}`);
            }
        }
    }
    const headBlobs = await catFileBatch(repoRoot, headVersionSpecs);
    const headParsed = (p: string): ParsedFile | null => {
        if (!headParsedCache.has(p)) {
            const b = headBlobs.get(`${headSha}:${p}`);
            headParsedCache.set(p, b ? parseFileForBriefing(p, b.toString('utf8')) : null);
        }
        return headParsedCache.get(p) ?? null;
    };
    const unitCommitted = (uc: UnitChange): { committed: boolean; headUnit?: BriefingUnit } => {
        if (!includeWorkingTree) {
            return { committed: true };
        }
        const paths = [uc.newPath, uc.oldPath].filter((p): p is string => Boolean(p));
        const inWt = paths.some(p => wtSet.has(p));
        if (!inWt) {
            return { committed: true };
        }
        const p = uc.newPath ?? uc.oldPath as string;
        if (!committedFiles.has(p) && !snapshotPaths.has(p)) {
            return { committed: false };
        }
        const head = headParsed(p);
        if (!head) {
            return { committed: false };
        }
        if (uc.kind === 'unit_removed') {
            return { committed: !head.units.some(u => u.name === uc.old?.name) };
        }
        const hu = head.units.find(u => u.name === uc.new?.name && u.kind === uc.new?.kind) ?? head.units.find(u => u.name === uc.new?.name);
        return { committed: Boolean(hu && hu.ownText === uc.new?.ownText), headUnit: hu };
    };

    // --- 4. facts, callers, importers ---------------------------------------------------------
    const parseMs = Date.now() - tParse0;
    const tImpact0 = Date.now();
    const impact = new ImpactFinder(repoRoot, changedNewFiles);
    await impact.init();
    const commits = await commitsByFile(repoRoot, baseSha, headSha);
    const sources = new Set<string>();
    const facts: ChangeFact[] = [];
    let nextId = 1;
    const mk = (f: Omit<ChangeFact, 'id' | 'commits' | 'affectedCallers'> & { affectedCallers?: AffectedCaller[] }): ChangeFact => ({
        id: `c${nextId++}`, commits: commits.get(f.file) ?? (f.oldFile ? commits.get(f.oldFile) ?? [] : []),
        ...f, affectedCallers: f.affectedCallers ?? []
    });
    for (const f of files) {
        const c = f.change;
        const lang = detectLanguage(c.newPath ?? c.oldPath ?? '');
        if (languageTier(lang) === 0) {
            continue;
        }
        if (c.status === 'A' && c.newPath) {
            facts.push(mk({ kind: 'file_added', file: c.newPath, committed: f.snapshotOld === undefined && fileCommitted(c.newPath) }));
        } else if (c.status === 'D' && c.oldPath) {
            facts.push(mk({ kind: 'file_removed', file: c.oldPath, committed: f.snapshotOld === undefined && fileCommitted(c.oldPath) }));
        }
    }
    const importersDone = new Set<string>();
    for (const uc of unitChanges) {
        const unit = (uc.new ?? uc.old) as BriefingUnit;
        const file = (uc.newPath ?? uc.oldPath) as string;
        const { committed, headUnit } = unitCommitted(uc);
        const renamed = uc.kind === 'moved' && uc.old && uc.new && uc.old.name !== uc.new.name;
        const base: Omit<ChangeFact, 'id' | 'commits' | 'affectedCallers'> = {
            kind: uc.kind, symbol: unit.name, unitKind: unit.kind, file,
            line: uc.new?.startLine, oldFile: uc.oldPath && uc.newPath && uc.oldPath !== uc.newPath ? uc.oldPath : undefined,
            oldLine: uc.old?.startLine, committed,
            ...(renamed ? { oldSymbol: uc.old?.name } : {}),
            ...(uc.kind === 'signature_changed' ? { before: uc.old?.signature, after: uc.new?.signature } : {})
        };
        let callers: AffectedCaller[] = [];
        let more = 0;
        if (uc.kind !== 'unit_added' && unit.kind !== 'type') {
            // removed and moved units: who still refers to the old name or place
            const target = uc.kind === 'unit_removed' || uc.kind === 'moved' ? uc.old as BriefingUnit : unit;
            const targetFile = uc.kind === 'unit_removed' || uc.kind === 'moved' ? (uc.oldPath as string) : file;
            const r = await impact.callersOf(target, targetFile);
            callers = r.callers;
            more = r.more;
            if (r.source !== 'none') {
                sources.add(r.source);
            }
        }
        let importers: Array<{ file: string; line: number }> | undefined;
        const importerFile = uc.oldPath ?? uc.newPath;
        if (importerFile && uc.kind !== 'unit_added' && !importersDone.has(importerFile)) {
            importersDone.add(importerFile);
            importers = await impact.importersOf(importerFile);
        }
        const fact = mk({ ...base, affectedCallers: callers, ...(more ? { moreCallers: more } : {}), ...(importers?.length ? { affectedImporters: importers } : {}) });
        if (uc.kind === 'unit_removed') {
            fact.file = uc.oldPath as string;
            fact.line = undefined;
        }
        const parsed = uc.new ? parsedNew.get(file) : parsedOld.get(uc.oldPath as string);
        if (parsed?.tier === 2) {
            fact.note = `${parsed.language}: unit-level only`;
        }
        facts.push(fact);
        if ((uc.kind === 'signature_changed' || uc.kind === 'body_changed') && uc.old && uc.new && parsed?.tier === 1) {
            const headFacts: UnitFactChange[] = headUnit && !committed ? diffUnitFacts(uc.old, headUnit) : [];
            const key = (x: UnitFactChange) => `${x.kind}\0${x.symbol}\0${(x.before ?? '').replace(/\s+/g, '')}\0${(x.after ?? '').replace(/\s+/g, '')}`;
            const committedKeys = new Set(headFacts.map(key));
            for (const d of diffUnitFacts(uc.old, uc.new)) {
                facts.push(mk({
                    kind: d.kind, symbol: d.symbol, unitSymbol: uc.new.name, file, line: d.line, oldLine: d.oldLine,
                    before: d.before, after: d.after, committed: committed || committedKeys.has(key(d))
                }));
            }
        }
    }
    for (const { v, changes } of exportedValueChanges) {
        const file = v.newPath as string;
        const oldPath = v.oldPath as string;
        const inWt = includeWorkingTree && (wtSet.has(file) || wtSet.has(oldPath));
        // in the working tree: committed only when HEAD already holds the new value
        const head = inWt && (committedFiles.has(file) || snapshotPaths.has(file)) ? headParsed(file) : null;
        for (const d of changes) {
            let importers: Array<{ file: string; line: number }> | undefined;
            if (!importersDone.has(oldPath)) {
                importersDone.add(oldPath);
                importers = await impact.importersOf(oldPath);
            }
            facts.push(mk({
                kind: 'value_changed', symbol: d.symbol, file, line: d.line, oldFile: oldPath !== file ? oldPath : undefined,
                oldLine: d.oldLine, before: d.before, after: d.after,
                committed: !inWt || Boolean(head?.exportedValues.some(x => x.name === d.symbol && x.value === d.after)),
                ...(importers?.length ? { affectedImporters: importers } : {})
            }));
        }
    }
    const impactMs = Date.now() - tImpact0;

    // --- 5. groups ----------------------------------------------------------------------------
    const groupsByArea = new Map<string, BriefingGroup>();
    for (const fact of facts) {
        const parsed = parsedNew.get(fact.file) ?? parsedOld.get(fact.file);
        const tests = isTestFile(fact.file, parsed);
        const area = tests ? 'Tests' : areaOf(fact.file);
        const g = groupsByArea.get(area) ?? { area, isTests: tests, facts: [] };
        g.facts.push(fact);
        groupsByArea.set(area, g);
    }
    const callerCount = (g: BriefingGroup) => g.facts.reduce((n, f) => n + f.affectedCallers.length + (f.moreCallers ?? 0), 0);
    const groups = [...groupsByArea.values()].sort((a, b) =>
        Number(a.isTests) - Number(b.isTests) || callerCount(b) - callerCount(a) || b.facts.length - a.facts.length || a.area.localeCompare(b.area));

    if (!impact.hasGraph) {
        notes.push('no RepoGuide index found (.repoguide/graph/graph.json): callers were found by text search and are heuristic');
    }
    notes.push(...impact.notes);
    const callerSource: CoverageNote['callerSource'] = sources.size === 0 ? 'none' : sources.size > 1 ? 'mixed' : [...sources][0] as CoverageNote['callerSource'];
    const range: ChangeRange = {
        base: options.base, baseSha, headSha, includeWorkingTree,
        workingTreeHash: includeWorkingTree ? hashWorkingTree(repoRoot, [...wtSet]) : undefined,
        takenAt: now.toISOString(), baseDescription: resolved.description
    };
    return {
        schemaVersion: 1,
        range,
        groups,
        omitted: {
            groups: 0, files: omittedFiles,
            reason: omittedFiles > 0 ? `more than ${diffReaderBudget.maxFiles} changed files` : ''
        },
        coverage: {
            callerSource, graphBuiltAt: impact.graphBuiltAt, unitsSearchedByText: impact.unitsSearchedByText,
            staleCallerFiles: impact.staleCallerFiles, filesParsed: parsedNew.size + parsedOld.size, fileLevelOnly, notes
        },
        otherFiles,
        timings: { totalMs: Date.now() - t0, gitMs, parseMs, impactMs }
    };
}
