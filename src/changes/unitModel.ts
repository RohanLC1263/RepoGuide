import Parser = require('../indexing/treeSitter');
import { classifyFileRole } from '../indexing/fileRoleClassifier';
import { detectLanguage, getTreeSitterLanguage } from '../indexing/languageDetector';
import { extractLogicalUnits, extractTopLevelDeclarations } from '../indexing/logicalUnitExtractor';
import { LogicalUnit, LogicalUnitRole } from '../indexing/logicalUnitTypes';
import { parseSourceSafely } from '../indexing/treeSitterParse';

type SyntaxNode = Parser.SyntaxNode;

/**
 * The units a change briefing talks about (T-020), built from RepoGuide's own extractor on text
 * held in memory: the new side is read from disk, the old side from `git show`, never from the
 * stored index (T-016 F-03).
 *
 * A briefing unit is a top-level or class-member definition with a qualified name
 * (`Class.method`, `object.member`) and its "own text": its lines minus the lines of its member
 * units, so a class changes only when something outside its methods changed.
 */

export const TIER1_LANGUAGES = new Set(['python', 'typescript', 'javascript']);
/** Source languages the extractor reads by regex: unit-level briefing only, no fact diff. */
export const TIER2_LANGUAGES = new Set(['java', 'go', 'rust', 'ruby', 'php', 'csharp', 'swift', 'cpp']);

export type BriefingUnitKind = 'function' | 'method' | 'class' | 'value' | 'type';

export interface ValueItem { name: string; value: string; line: number }
export interface ConditionItem { text: string; line: number }
export interface CallItem { callee: string; line: number }

export interface BriefingUnit {
    name: string;
    shortName: string;
    owner?: string;
    kind: BriefingUnitKind;
    startLine: number;
    endLine: number;
    /** Lines minus member units, trailing whitespace removed, blank lines dropped. */
    ownText: string;
    /** Parameters and return type (functions) or heritage (classes), name removed, whitespace collapsed. */
    signature: string;
    childSpans: Array<[number, number]>;
    values: ValueItem[];
    conditions: ConditionItem[];
    calls: CallItem[];
}

export interface ParsedFile {
    path: string;
    language: string | null;
    tier: 1 | 2 | 0;
    role: LogicalUnitRole;
    units: BriefingUnit[];
    /**
     * TS/JS: literal properties of an exported object literal (`module.exports = {...}`,
     * `export default {...}`) on lines no unit covers. Compared per file; not a unit (T-028, #163).
     */
    exportedValues: ValueItem[];
}

const DEF_TYPES = new Set(['function', 'method', 'class', 'interface', 'type_alias']);

export function languageTier(language: string | null): 1 | 2 | 0 {
    if (!language) {
        return 0;
    }
    if (TIER1_LANGUAGES.has(language)) {
        return 1;
    }
    return TIER2_LANGUAGES.has(language) ? 2 : 0;
}

function qualifiedName(u: LogicalUnit): { name: string; owner?: string } | null {
    if (!u.symbol) {
        return null;
    }
    const owner = u.type === 'method' ? (u.metadata.className ?? u.parentSymbol) : undefined;
    return owner ? { name: `${owner}.${u.symbol}`, owner } : { name: u.symbol };
}

function kindOf(u: LogicalUnit): BriefingUnitKind {
    if (u.type === 'method') {
        return 'method';
    }
    if (u.type === 'class') {
        return 'class';
    }
    if (u.type === 'interface' || u.type === 'type_alias') {
        return 'type';
    }
    return 'function';
}

export function ownText(lines: string[], start: number, end: number, childSpans: Array<[number, number]>): string {
    const out: string[] = [];
    for (let l = start; l <= end; l++) {
        if (childSpans.some(([a, b]) => l >= a && l <= b)) {
            continue;
        }
        const t = (lines[l - 1] ?? '').replace(/\s+$/, '');
        if (t.length > 0) {
            out.push(t);
        }
    }
    return out.join('\n');
}

function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Header of a definition up to its body, decorators and the name removed. */
export function signatureOf(text: string, kind: BriefingUnitKind, shortName: string, language: string): string {
    if (kind === 'value' || kind === 'type') {
        return '';
    }
    const body = text.split('\n').filter(l => !/^\s*@/.test(l)).join('\n');
    let end = body.length;
    if (kind === 'class') {
        const brace = language === 'python' ? body.indexOf(':') : body.indexOf('{');
        end = brace >= 0 ? brace : end;
    } else {
        const open = body.indexOf('(');
        if (open >= 0) {
            let depth = 0;
            let i = open;
            for (; i < body.length; i++) {
                const ch = body[i];
                if (ch === '(') {
                    depth++;
                } else if (ch === ')') {
                    depth--;
                    if (depth === 0) {
                        break;
                    }
                }
            }
            const rest = body.slice(i + 1);
            const stop = language === 'python' ? rest.search(/:\s*(#.*)?(\n|$)/) : rest.search(/\{|=>/);
            end = i + 1 + (stop >= 0 ? stop : 0);
        } else {
            const stop = language === 'python' ? body.indexOf(':') : body.search(/\{|=>/);
            end = stop >= 0 ? stop : end;
        }
    }
    return body.slice(0, end)
        .replace(new RegExp(`(?<![\\w$])${escapeRegExp(shortName)}(?![\\w$])`, 'g'), '')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Parses one version of a file (text in memory) into briefing units with their values, conditions and calls. */
export function parseFileForBriefing(relPath: string, content: string): ParsedFile {
    const language = detectLanguage(relPath);
    const tier = languageTier(language);
    const role = classifyFileRole(relPath, content);
    if (!language || tier === 0) {
        return { path: relPath, language, tier, role, units: [], exportedValues: [] };
    }
    const lines = content.split(/\r?\n/);
    const logical = extractLogicalUnits(relPath, content, language);
    const units: BriefingUnit[] = [];
    for (const u of logical) {
        if (!DEF_TYPES.has(u.type)) {
            continue;
        }
        const q = qualifiedName(u);
        if (!q) {
            continue;
        }
        units.push({
            name: q.name, shortName: u.symbol as string, owner: q.owner, kind: kindOf(u),
            startLine: u.startLine, endLine: u.endLine, ownText: '', signature: '', childSpans: [],
            values: [], conditions: [], calls: []
        });
    }
    if (tier === 1) {
        for (const d of extractTopLevelDeclarations(relPath, content, language)) {
            if (d.isImport) {
                continue;
            }
            for (const name of d.names) {
                const isDef = units.some(u => u.name === name && u.startLine <= d.endLine && u.endLine >= d.startLine);
                if (isDef) {
                    continue;
                }
                units.push({
                    name, shortName: name, kind: d.declKind, startLine: d.startLine, endLine: d.endLine, ownText: '',
                    signature: '', childSpans: [], values: [], conditions: [], calls: []
                });
            }
        }
    }
    // Member units: methods owned by a class or an object literal value, inside its span.
    for (const u of units) {
        if (u.kind !== 'class' && u.kind !== 'value') {
            continue;
        }
        u.childSpans = units
            .filter(m => m.kind === 'method' && m.owner === u.name && m.startLine >= u.startLine && m.endLine <= u.endLine && m !== u)
            .map(m => [m.startLine, m.endLine] as [number, number]);
    }
    for (const u of units) {
        u.ownText = ownText(lines, u.startLine, u.endLine, u.childSpans);
        const fullText = lines.slice(u.startLine - 1, u.endLine).join('\n');
        u.signature = signatureOf(fullText, u.kind, u.shortName, language);
    }
    units.sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine);
    const exportedValues = tier === 1 ? attachFactItems(content, language, units) : [];
    return { path: relPath, language, tier, role, units, exportedValues };
}

// ---------------------------------------------------------------------------------------------
// Values, conditions and calls (the fact diff's inputs), collected from the same tree-sitter
// grammar the extractor uses. The stored fact extractor is not used here: it records only
// early-exit `if`s as conditions and no value for arithmetic initialisers such as `8 * 1024`.

const LITERAL_TYPES = new Set([
    'number', 'string', 'template_string', 'true', 'false', 'null', 'undefined', // TS/JS
    'integer', 'float', 'none', 'concatenated_string' // Python
]);

function isLiteralish(node: SyntaxNode): boolean {
    if (LITERAL_TYPES.has(node.type)) {
        return node.type !== 'template_string' || !node.namedChildren.some(c => c.type === 'template_substitution');
    }
    if (node.type === 'unary_expression' || node.type === 'unary_operator' || node.type === 'parenthesized_expression' ||
        node.type === 'binary_expression' || node.type === 'binary_operator') {
        return node.namedChildren.length > 0 && node.namedChildren.every(isLiteralish);
    }
    return false;
}

function text(node: SyntaxNode, content: string): string {
    return content.slice(node.startIndex, node.endIndex);
}

function collapse(s: string, max = 200): string {
    const t = s.replace(/\s+/g, ' ').trim();
    return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function keyName(node: SyntaxNode, content: string): string {
    return text(node, content).replace(/^['"`]|['"`]$/g, '');
}

/** Name of the declaration or assignment target that an object/dict literal belongs to. */
function ownerPath(node: SyntaxNode, content: string): string | null {
    const parts: string[] = [];
    let cur: SyntaxNode | null = node;
    while (cur) {
        const p: SyntaxNode | null = cur.parent;
        if (!p) {
            return null;
        }
        if (p.type === 'pair') {
            const k = p.childForFieldName('key') ?? p.namedChildren[0];
            if (k && k !== cur) {
                parts.unshift(keyName(k, content));
            }
        } else if (p.type === 'variable_declarator') {
            const n = p.childForFieldName('name');
            return n ? [text(n, content), ...parts].join('.') : null;
        } else if (p.type === 'assignment' || p.type === 'assignment_expression') {
            const l = p.childForFieldName('left');
            return l ? [text(l, content), ...parts].join('.') : null;
        } else if (p.type === 'export_statement') {
            return ['default', ...parts].join('.');
        } else if (!['object', 'dictionary', 'pair', 'parenthesized_expression', 'as_expression', 'satisfies_expression'].includes(p.type)) {
            return null;
        }
        cur = p;
    }
    return null;
}

const CONDITION_PARENTS: Record<string, string> = {
    if_statement: 'condition', elif_clause: 'condition', while_statement: 'condition',
    do_statement: 'condition', ternary_expression: 'condition'
};

function stripParens(s: string): string {
    let t = s.trim();
    while (t.startsWith('(') && t.endsWith(')')) {
        let depth = 0;
        let balanced = true;
        for (let i = 0; i < t.length; i++) {
            if (t[i] === '(') {
                depth++;
            } else if (t[i] === ')') {
                depth--;
                if (depth === 0 && i < t.length - 1) {
                    balanced = false;
                    break;
                }
            }
        }
        if (!balanced) {
            break;
        }
        t = t.slice(1, -1).trim();
    }
    return t;
}

/** Names `ownerPath` gives to an exported object literal: `module.exports`, `exports.X`, `default`. */
const EXPORTED_OBJECT = /^(?:(?:module\.)?exports|default)(?:\.|$)/;

/** Fills each unit's fact items; returns the exported-object values that belong to no unit. */
function attachFactItems(content: string, language: string, units: BriefingUnit[]): ValueItem[] {
    const exportedValues: ValueItem[] = [];
    const grammar = getTreeSitterLanguage(language);
    if (!grammar) {
        return exportedValues;
    }
    let tree: Parser.Tree | null = null;
    try {
        const parser = new Parser();
        parser.setLanguage(grammar);
        tree = parseSourceSafely(parser, content);
    } catch {
        tree = null;
    }
    if (!tree) {
        return exportedValues;
    }
    // innermost unit owning a line (member units win over their container)
    const owner = (line: number): BriefingUnit | undefined => {
        let best: BriefingUnit | undefined;
        for (const u of units) {
            if (line < u.startLine || line > u.endLine) {
                continue;
            }
            if (!best || (u.endLine - u.startLine) < (best.endLine - best.startLine)) {
                best = u;
            }
        }
        return best;
    };
    const visit = (node: SyntaxNode) => {
        const line = node.startPosition.row + 1;
        const t = node.type;
        // conditions
        if (t in CONDITION_PARENTS || t === 'conditional_expression') {
            let cond: SyntaxNode | null | undefined = t === 'conditional_expression'
                ? node.namedChildren[1]
                : node.childForFieldName(CONDITION_PARENTS[t]);
            if (cond) {
                owner(line)?.conditions.push({ text: collapse(stripParens(text(cond, content))), line: cond.startPosition.row + 1 });
            }
            cond = null;
        }
        // values: `x = <literal>`, `const x = <literal>`, class fields, object/dict entries
        let target: SyntaxNode | null = null;
        let value: SyntaxNode | null = null;
        if (t === 'variable_declarator') {
            target = node.childForFieldName('name');
            value = node.childForFieldName('value');
        } else if (t === 'assignment' || t === 'assignment_expression' || t === 'augmented_assignment') {
            target = node.childForFieldName('left');
            value = node.childForFieldName('right');
        } else if (t === 'public_field_definition' || t === 'field_definition') {
            target = node.childForFieldName('name') ?? node.childForFieldName('property');
            value = node.childForFieldName('value');
        }
        if (target && value && isLiteralish(value)) {
            owner(line)?.values.push({ name: text(target, content), value: collapse(text(value, content)), line });
        }
        if (t === 'pair') {
            const k = node.childForFieldName('key') ?? node.namedChildren[0];
            const v = node.childForFieldName('value') ?? node.namedChildren[1];
            if (k && v && isLiteralish(v)) {
                const base = node.parent ? ownerPath(node.parent, content) : null;
                if (base) {
                    const item = { name: `${base}.${keyName(k, content)}`, value: collapse(text(v, content)), line };
                    const unit = owner(line);
                    if (unit) {
                        unit.values.push(item);
                    } else if (language !== 'python' && EXPORTED_OBJECT.test(base)) {
                        exportedValues.push(item);
                    }
                }
            }
        }
        // calls
        if (t === 'call_expression' || t === 'call' || t === 'new_expression') {
            const fn = node.childForFieldName(t === 'new_expression' ? 'constructor' : 'function');
            if (fn && fn.type !== 'import') {
                owner(line)?.calls.push({ callee: collapse(text(fn, content), 80), line });
            }
        }
        for (const c of node.namedChildren) {
            visit(c);
        }
    };
    visit(tree.rootNode);
    return exportedValues;
}

/** File-name based language check used for working-tree filtering. */
export function isBriefingLanguage(relPath: string): boolean {
    return detectLanguage(relPath) !== null;
}
