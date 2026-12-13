import { Briefing, BriefingGroup, ChangeFact } from './changeTypes';

/**
 * Plain-text rendering of a briefing with template sentences only (T-020): every sentence is
 * built from one fact's fields -- its symbol, file, line, before and after values and its kind's
 * verb. Nothing is paraphrased and no model is called.
 */

const MAX_TEXT = 120;
const MAX_CALLERS_SHOWN = 5;

function clip(s: string | undefined): string {
    const t = (s ?? '').replace(/\s+/g, ' ').trim();
    return t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT - 1)}…` : t;
}

function at(file: string, line?: number): string {
    return line ? `${file}:${line}` : file;
}

function unitWord(f: ChangeFact): string {
    switch (f.unitKind) {
        case 'method': return 'method';
        case 'class': return 'class';
        case 'value': return 'value';
        case 'type': return 'type';
        default: return 'function';
    }
}

function callable(f: ChangeFact, name?: string): string {
    const n = name ?? f.symbol ?? '';
    return f.unitKind === 'function' || f.unitKind === 'method' ? `${n}()` : n;
}

export function factSentence(f: ChangeFact): string {
    const unc = f.committed ? '' : ' (uncommitted)';
    switch (f.kind) {
        case 'file_added': return `file added ${f.file}${unc}`;
        case 'file_removed': return `file removed ${f.file}${unc}`;
        case 'unit_added': return `${unitWord(f)} added ${callable(f)} (${at(f.file, f.line)})${unc}`;
        case 'unit_removed': return `${unitWord(f)} removed ${callable(f)} (was ${at(f.file, f.oldLine)})${unc}`;
        case 'body_changed': return `${unitWord(f)} changed ${callable(f)} (${at(f.file, f.line)})${unc}`;
        case 'signature_changed': return `${unitWord(f)} signature changed ${callable(f)}: ${clip(f.before)} → ${clip(f.after)} (${at(f.file, f.line)})${unc}`;
        case 'moved':
            if (f.oldSymbol) {
                return `${unitWord(f)} renamed ${callable(f, f.oldSymbol)} → ${callable(f)} (${at(f.file, f.line)}${f.oldFile ? `, was in ${f.oldFile}` : ''})${unc}`;
            }
            return `${unitWord(f)} moved ${callable(f)} from ${f.oldFile ?? f.file} to ${at(f.file, f.line)}${unc}`;
        case 'value_changed': return `${f.symbol} changed from ${clip(f.before)} to ${clip(f.after)} (${at(f.file, f.line)})${unc}`;
        case 'condition_changed': return `condition in ${f.unitSymbol}: ${clip(f.before)} → ${clip(f.after)} (${at(f.file, f.line)})${unc}`;
        case 'condition_added': return `condition added in ${f.unitSymbol}: ${clip(f.after)} (${at(f.file, f.line)})${unc}`;
        case 'condition_removed': return `condition removed from ${f.unitSymbol}: ${clip(f.before)} (was ${at(f.file, f.oldLine)})${unc}`;
        case 'call_added': return `${f.unitSymbol} now calls ${clip(f.after)} (${at(f.file, f.line)})${unc}`;
        case 'call_removed': return `${f.unitSymbol} no longer calls ${clip(f.before)}${unc}`;
    }
}

function callerLines(f: ChangeFact): string[] {
    const total = f.affectedCallers.length + (f.moreCallers ?? 0);
    if (total === 0) {
        return [];
    }
    const precise = f.affectedCallers.filter(c => c.precision === 'precise').length;
    const heuristic = f.affectedCallers.length - precise;
    const label = [precise ? `${precise} precise` : '', heuristic ? `${heuristic} by name only` : '', f.moreCallers ? `${f.moreCallers} more not listed` : '']
        .filter(Boolean).join(', ');
    const verb = f.unitKind === 'value' ? 'places that use' : f.kind === 'unit_removed' || f.kind === 'moved' ? 'places that still refer to' : 'callers of';
    const target = f.kind === 'moved' && f.oldSymbol ? f.oldSymbol : f.symbol;
    const lines = [`    could be affected: ${total} ${verb} ${target} (${label})`];
    for (const c of f.affectedCallers.slice(0, MAX_CALLERS_SHOWN)) {
        lines.push(`      - ${c.symbol} ${at(c.file, c.line)}${c.precision === 'heuristic' ? ' [by name]' : ''}`);
    }
    if (f.affectedCallers.length > MAX_CALLERS_SHOWN) {
        lines.push(`      - … ${f.affectedCallers.length - MAX_CALLERS_SHOWN} more in --json`);
    }
    return lines;
}

function groupLines(g: BriefingGroup): string[] {
    const files = new Set(g.facts.map(f => f.file));
    if (g.isTests) {
        const units = g.facts.filter(f => ['unit_added', 'unit_removed', 'body_changed', 'signature_changed', 'moved'].includes(f.kind)).length;
        return [`▸ Tests: ${files.size} file${files.size === 1 ? '' : 's'} changed, ${units} test unit${units === 1 ? '' : 's'}`,
            ...[...files].sort().map(f => `  • ${f}${g.facts.some(x => x.file === f && !x.committed) ? ' (uncommitted)' : ''}`)];
    }
    const lines = [`▸ ${g.area}`];
    for (const f of g.facts) {
        // A value whose change is stated by its value_changed line needs no separate "value changed" line.
        const statedByValue = f.kind === 'body_changed' && f.unitKind === 'value' &&
            g.facts.some(v => v.kind === 'value_changed' && v.unitSymbol === f.symbol && v.file === f.file);
        if (!statedByValue) {
            lines.push(`  • ${factSentence(f)}${f.note ? ` [${f.note}]` : ''}`);
        }
        lines.push(...callerLines(f).map(l => (statedByValue ? l.replace('could be affected', `${f.symbol}: could be affected`) : l)));
        if (f.affectedImporters?.length) {
            lines.push(`    imported by ${f.affectedImporters.length} file${f.affectedImporters.length === 1 ? '' : 's'}: ${f.affectedImporters.slice(0, 5).map(i => i.file).join(', ')}${f.affectedImporters.length > 5 ? ', …' : ''}`);
        }
    }
    return lines;
}

export function renderBriefingText(b: Briefing): string {
    const r = b.range;
    const time = new Date(r.takenAt);
    const hhmm = `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`;
    const all = b.groups.flatMap(g => g.facts);
    const units = all.filter(f => ['unit_added', 'unit_removed', 'body_changed', 'signature_changed', 'moved'].includes(f.kind) && f.unitKind !== 'value').length;
    const values = all.filter(f => f.kind === 'value_changed').length;
    const callers = all.reduce((n, f) => n + f.affectedCallers.length + (f.moreCallers ?? 0), 0);
    const uncommitted = all.some(f => !f.committed) || b.otherFiles.some(f => !f.committed);
    const lines: string[] = [];
    lines.push(`Changes from ${r.baseSha.slice(0, 7)} to ${r.includeWorkingTree ? 'now' : r.headSha.slice(0, 7)}${r.includeWorkingTree ? (uncommitted ? ', including uncommitted work' : ', no uncommitted work') : ''} · ${hhmm}`);
    lines.push(`  base: ${r.baseDescription}`);
    lines.push(`  snapshot: base ${r.baseSha.slice(0, 12)}, head ${r.headSha.slice(0, 12)}${r.workingTreeHash ? `, working tree ${r.workingTreeHash.slice(0, 12)}` : ''}, taken ${r.takenAt}`);
    const areas = b.groups.filter(g => !g.isTests).length;
    lines.push(`${areas} area${areas === 1 ? '' : 's'} changed · ${units} function${units === 1 ? '' : 's'} or class${units === 1 ? '' : 'es'} · ${values} value${values === 1 ? '' : 's'} · ${callers} caller${callers === 1 ? '' : 's'} to look at`);
    if (all.length === 0 && b.otherFiles.length === 0) {
        lines.push('', 'No changes.');
    }
    for (const g of b.groups) {
        lines.push('', ...groupLines(g));
    }
    if (b.otherFiles.length > 0) {
        lines.push('', `▸ Other files (not analysed by unit): ${b.otherFiles.length}`);
        for (const f of b.otherFiles.slice(0, 30)) {
            lines.push(`  • ${f.status} ${f.oldFile ? `${f.oldFile} → ` : ''}${f.file}${f.committed ? '' : ' (uncommitted)'}`);
        }
        if (b.otherFiles.length > 30) {
            lines.push(`  • … ${b.otherFiles.length - 30} more in --json`);
        }
    }
    const c = b.coverage;
    lines.push('', 'How this was checked:');
    lines.push(`  ${c.filesParsed} file versions parsed (new side from disk${r.includeWorkingTree ? '' : ' at head'}, old side from git); no model was used.`);
    lines.push(`  callers: ${c.callerSource === 'program_graph' ? `program graph built ${c.graphBuiltAt}` : c.callerSource === 'mixed' ? `program graph built ${c.graphBuiltAt}, plus text search for ${c.unitsSearchedByText} units it does not know` : c.callerSource === 'text_search' ? 'text search (no graph node for these units), heuristic' : 'none needed'}${c.staleCallerFiles ? `; ${c.staleCallerFiles} caller files changed since the graph and were re-checked on disk` : ''}.`);
    for (const f of c.fileLevelOnly) {
        lines.push(`  file level only: ${f.file} (${f.reason})`);
    }
    if (b.omitted.files > 0) {
        lines.push(`  NOT ANALYSED: ${b.omitted.files} files (${b.omitted.reason}).`);
    }
    for (const n of c.notes) {
        lines.push(`  note: ${n}`);
    }
    lines.push(`  took ${(b.timings.totalMs / 1000).toFixed(1)} s`);
    return lines.join('\n');
}
