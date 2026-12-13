import { BriefingUnit, ParsedFile } from './unitModel';

/**
 * Old-to-new unit matching and classification (ADR-009 section 2 steps 2-3, T-020).
 *
 * Candidates are the units whose own lines overlap a diff hunk on their side. Units are matched
 * by the entity-registry identity (file, symbol, type -- here the qualified name and kind), then
 * by name alone. A matched pair is `signature_changed` or `body_changed` when its own text
 * differs, `moved` when only its file changed; unmatched units are `added` or `removed`, except
 * that a removed and an added unit of the same kind with the same text once the name is masked
 * are one `moved` unit (a rename or a move to another file). Code that only shifted inside the
 * same file is not a change.
 */

export type UnitChangeClass = 'unit_added' | 'unit_removed' | 'signature_changed' | 'body_changed' | 'moved';

export interface FileVersions {
    oldPath?: string;
    newPath?: string;
    old?: ParsedFile;
    new?: ParsedFile;
    oldRanges: Array<[number, number]>;
    newRanges: Array<[number, number]>;
    /** Every unit is a candidate (no reliable hunks: snapshot base, budget, added/removed/renamed file). */
    allCandidates: boolean;
}

export interface UnitChange {
    kind: UnitChangeClass;
    oldPath?: string;
    newPath?: string;
    old?: BriefingUnit;
    new?: BriefingUnit;
}

function overlapsOwnLines(u: BriefingUnit, ranges: Array<[number, number]>): boolean {
    for (const [a, b] of ranges) {
        const lo = Math.max(a, u.startLine);
        const hi = Math.min(b, u.endLine);
        for (let l = lo; l <= hi; l++) {
            if (!u.childSpans.some(([s, e]) => l >= s && l <= e)) {
                return true;
            }
        }
    }
    return false;
}

function pairUnits(oldUnits: BriefingUnit[], newUnits: BriefingUnit[]): { pairs: Array<[BriefingUnit, BriefingUnit]>; removed: BriefingUnit[]; added: BriefingUnit[] } {
    const pairs: Array<[BriefingUnit, BriefingUnit]> = [];
    const usedOld = new Set<BriefingUnit>();
    const usedNew = new Set<BriefingUnit>();
    const pass = (key: (u: BriefingUnit) => string) => {
        const byKey = new Map<string, BriefingUnit[]>();
        for (const u of newUnits) {
            if (!usedNew.has(u)) {
                const k = key(u);
                byKey.set(k, [...(byKey.get(k) ?? []), u]);
            }
        }
        for (const o of oldUnits) {
            if (usedOld.has(o)) {
                continue;
            }
            const list = byKey.get(key(o));
            const n = list?.shift();
            if (n) {
                pairs.push([o, n]);
                usedOld.add(o);
                usedNew.add(n);
            }
        }
    };
    pass(u => `${u.name}\0${u.kind}`);
    pass(u => u.name);
    return {
        pairs,
        removed: oldUnits.filter(u => !usedOld.has(u)),
        added: newUnits.filter(u => !usedNew.has(u))
    };
}

export function renameKey(u: BriefingUnit): string {
    const name = u.shortName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const masked = u.ownText.replace(new RegExp(`(?<![\\w$])${name}(?![\\w$])`, 'g'), '__NAME__').replace(/\s+/g, ' ').trim();
    return `${u.kind}\0${masked}`;
}

export function classifyUnits(files: FileVersions[]): UnitChange[] {
    const changes: UnitChange[] = [];
    const removedAll: UnitChange[] = [];
    const addedAll: UnitChange[] = [];
    for (const f of files) {
        const oldUnits = f.old?.units ?? [];
        const newUnits = f.new?.units ?? [];
        const pathChanged = Boolean(f.oldPath && f.newPath && f.oldPath !== f.newPath);
        const { pairs, removed, added } = pairUnits(oldUnits, newUnits);
        for (const [o, n] of pairs) {
            const candidate = f.allCandidates || pathChanged || overlapsOwnLines(o, f.oldRanges) || overlapsOwnLines(n, f.newRanges);
            if (!candidate) {
                continue;
            }
            if (o.ownText !== n.ownText) {
                changes.push({ kind: o.signature !== n.signature ? 'signature_changed' : 'body_changed', oldPath: f.oldPath, newPath: f.newPath, old: o, new: n });
            } else if (pathChanged) {
                changes.push({ kind: 'moved', oldPath: f.oldPath, newPath: f.newPath, old: o, new: n });
            }
        }
        removedAll.push(...removed.map(u => ({ kind: 'unit_removed' as const, oldPath: f.oldPath, old: u })));
        addedAll.push(...added.map(u => ({ kind: 'unit_added' as const, newPath: f.newPath, new: u })));
    }
    const removedByKey = new Map<string, UnitChange[]>();
    for (const r of removedAll) {
        const k = renameKey(r.old as BriefingUnit);
        removedByKey.set(k, [...(removedByKey.get(k) ?? []), r]);
    }
    const matchedRemoved = new Set<UnitChange>();
    for (const a of addedAll) {
        const k = renameKey(a.new as BriefingUnit);
        const candidates = (removedByKey.get(k) ?? []).filter(r => !matchedRemoved.has(r));
        const r = candidates[0];
        if (r && (a.new as BriefingUnit).ownText.trim().length > 0) {
            matchedRemoved.add(r);
            changes.push({ kind: 'moved', oldPath: r.oldPath, newPath: a.newPath, old: r.old, new: a.new });
        } else {
            changes.push(a);
        }
    }
    changes.push(...removedAll.filter(r => !matchedRemoved.has(r)));
    return changes;
}
