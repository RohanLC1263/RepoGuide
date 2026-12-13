import { buildCallEdgeFactsItem, CallEdgeGraph, describeSubject, resolveSubjects } from './callEdgeFacts';

/**
 * The deterministic call-graph answer template of the 2026-11-01 measurement (T-021).
 *
 * Moved here from `scripts/graph_only_answers.js` (commit 909272c0, ledger #90), which now calls
 * this module, so the product and the measurement share one implementation. It only selects
 * sections of the edge-fact builder's output (`callEdgeFacts.ts`) and adds fixed sentences; it
 * never invents an edge and never says a symbol has no callers (ledger #52).
 *
 * `shapefix` is the rule found after the frozen 2026-11-01 run: a "Does X call ...?" question
 * whose X resolves to no indexed definition ("Does anything call ... besides ...?") is a callers
 * question, not a negative one. The product uses it (pre-registered in
 * `eval_data/benchmark_fr/relations_T021_prereg.md`); the script keeps `--variant frozen`.
 */

export type RelationShape = 'callers' | 'callees' | 'negative';

export interface TemplateOptions {
    shapefix: boolean;
}

export interface TemplateAnswer {
    shape: RelationShape;
    /** Template lines, without a heading line. */
    lines: string[];
    /** True when the text lists at least one resolved edge. */
    assertsEdges: boolean;
    verdictHint: 'edges' | 'cannot' | 'yes' | 'no';
    /** Set for negative questions: the Yes/No/Cannot-determine verdict. */
    negativeVerdict?: 'yes' | 'no' | 'cannot';
}

interface Section { name: string; heading: string; lines: string[] }
interface Block { subject: string; sections: Section[]; scope: string | null; omitted?: string[] }

/** Splits the builder's item text into header lines and per-subject blocks of (heading, lines) sections. */
export function parseItem(content: string): { header: string[]; blocks: Block[] } {
    const header: string[] = [];
    const blocks: Block[] = [];
    let block: Block | null = null;
    let section: Section | null = null;
    for (const line of content.split('\n')) {
        if (line.startsWith('SUBJECT ')) {
            block = { subject: line, sections: [], scope: null };
            blocks.push(block);
            section = null;
            continue;
        }
        if (!block) {
            header.push(line);
            continue;
        }
        if (line.startsWith('Static call sites found for')) {
            block.scope = line;
            section = null;
            continue;
        }
        const heading = /^(CALLERS|POSSIBLE CALLERS|CALLEES|UNRESOLVED calls made by)\b/.exec(line);
        if (heading) {
            section = { name: heading[1], heading: line, lines: [] };
            block.sections.push(section);
            continue;
        }
        if (section) {
            section.lines.push(line);
        } else {
            block.omitted = (block.omitted ?? []).concat(line);
        }
    }
    return { header, blocks };
}

const NEGATIVE_SHAPE = /^\s*does\s+(.+?)\s+call\s+(.+?)\s*\?\s*$/i;

export function shapeOf(question: string): RelationShape {
    if (/^\s*does\s+.+?\s+call\s+.+\?\s*$/i.test(question)) {
        return 'negative';
    }
    if (/\bwhat\s+does\s+.+?\bcall\b/i.test(question)) {
        return 'callees';
    }
    return 'callers';
}

export const cannotDetermine = (reasons: string[]): string =>
    `Cannot determine statically: ${reasons.join('; ')}. Callbacks, event listeners, option functions and dynamic dispatch may add callers or callees not listed.`;

function subjectLabel(subjectLine: string): string {
    return subjectLine.replace(/^SUBJECT /, '').split(' (')[0];
}

function render(parsed: { header: string[]; blocks: Block[] }, shape: RelationShape, both: boolean): { lines: string[]; reasons: string[] } {
    const out = [...parsed.header];
    const reasons: string[] = [];
    for (const b of parsed.blocks) {
        out.push(b.subject);
        for (const s of b.sections) {
            const isCaller = s.name === 'CALLERS' || s.name === 'POSSIBLE CALLERS';
            if (!both && ((shape === 'callers') !== isCaller)) {
                continue;
            }
            out.push(s.heading, ...s.lines);
            if (s.name !== 'CALLERS' && s.name !== 'CALLEES') {
                reasons.push(`${s.lines.length} unresolved call site(s) shown under "${s.name}" for ${subjectLabel(b.subject)}`);
            }
            if (s.name === 'CALLERS' && s.lines.some(l => l.startsWith('No resolved static callers found'))) {
                const label = subjectLabel(b.subject);
                out.push(`No resolved static callers were found for ${label}.`);
                reasons.push(`no resolved caller of ${label}`);
            }
        }
        if (b.scope) {
            out.push(b.scope);
        }
    }
    if (parsed.header.some(h => h.startsWith('NOT FOUND'))) {
        reasons.push('a name in the question is not an indexed definition');
    }
    return { lines: out, reasons };
}

/** "Does X call Y?": Yes with the edge, No with the scope, or Cannot determine when an unresolved site names Y. */
function negativeAnswer(question: string, graph: CallEdgeGraph): TemplateAnswer {
    const m = NEGATIVE_SHAPE.exec(question) as RegExpExecArray;
    const x = m[1].trim();
    const y = m[2].trim().replace(/\s+on\s+.*$/i, '');
    const rx = resolveSubjects(x, graph);
    const ry = resolveSubjects(y, graph);
    if (rx.subjects.length === 0 || ry.subjects.length === 0) {
        return {
            shape: 'negative', lines: [cannotDetermine([`${rx.subjects.length === 0 ? x : y} is not an indexed definition`])],
            assertsEdges: false, verdictHint: 'cannot', negativeVerdict: 'cannot'
        };
    }
    const unresolved = graph.getUnresolvedCalls();
    const counter = { next: 1 };
    const ylabels = new Set(ry.subjects.map(s => s.label));
    const ysyms = new Set(ry.subjects.map(s => s.node.symbol));
    const yesLines: string[] = [];
    const noLines: string[] = [];
    const unresolvedNamingY: string[] = [];
    let nUnresolved = 0;
    let scope: string | null = null;
    for (const sx of rx.subjects) {
        for (const l of describeSubject(graph, sx, unresolved, counter)) {
            const e = /^E\d+ CALLS caller (.+?) \((.+?)\) -> callee (.+?) \(/.exec(l);
            if (e && e[1] === sx.label) {
                (ylabels.has(e[3]) ? yesLines : noLines).push(l);
            }
            const u = /^U\d+ UNRESOLVED call in (.+?) \((.+?)\): (.+?), receiver type unknown/.exec(l);
            if (u && u[1] === sx.label) {
                nUnresolved++;
                if (u[3].split(', ').some(c => ysyms.has((c.split('.').pop() || c).replace(/\(\)$/, '')))) {
                    unresolvedNamingY.push(l);
                }
            }
            if (l.startsWith('Static call sites found for')) {
                scope = l;
            }
        }
    }
    if (yesLines.length > 0) {
        return { shape: 'negative', lines: [`Yes: ${x} calls ${y}.`, ...yesLines], assertsEdges: true, verdictHint: 'yes', negativeVerdict: 'yes' };
    }
    if (unresolvedNamingY.length === 0 && scope) {
        const xl = rx.subjects.map(s => s.label).join(', ');
        return {
            shape: 'negative',
            lines: [`No: no static call from ${xl} to ${y} was found. Scope: resolved static call edges from the indexed code; none of ${xl}'s ${nUnresolved} unresolved call site(s) names ${y}. ${xl}'s resolved callees:`, ...(noLines.length ? noLines : ['(none resolved)']), scope],
            assertsEdges: true, verdictHint: 'no', negativeVerdict: 'no'
        };
    }
    return {
        shape: 'negative',
        lines: [`Cannot determine statically whether ${x} calls ${y}: ${unresolvedNamingY.length} unresolved call site(s) in ${x} name ${y}'s symbol.`, ...unresolvedNamingY],
        assertsEdges: false, verdictHint: 'cannot', negativeVerdict: 'cannot'
    };
}

/**
 * The template answer for a call-graph question. Returns null when no indexed definition resolves
 * from the question (the caller decides between "not found", "cannot determine" and re-routing).
 */
export function buildTemplateAnswer(question: string, graph: CallEdgeGraph, options: TemplateOptions): TemplateAnswer | null {
    let shape = shapeOf(question);
    if (options.shapefix && shape === 'negative') {
        const mm = NEGATIVE_SHAPE.exec(question) as RegExpExecArray;
        if (resolveSubjects(mm[1].trim(), graph).subjects.length === 0) {
            shape = 'callers';
        }
    }
    if (shape === 'negative') {
        return negativeAnswer(question, graph);
    }
    const item = buildCallEdgeFactsItem(question, graph);
    if (!item) {
        return null;
    }
    const parsed = parseItem(item.content);
    const both = parsed.blocks.some(b => b.subject.includes('second hop')) || parsed.header.some(h => h.startsWith('NOTE:'));
    const { lines, reasons } = render(parsed, shape, both);
    if (reasons.length > 0) {
        lines.push(cannotDetermine(reasons));
    }
    const assertsEdges = lines.some(l => /^E\d+ CALLS/.test(l));
    return { shape, lines, assertsEdges, verdictHint: assertsEdges ? 'edges' : 'cannot' };
}
