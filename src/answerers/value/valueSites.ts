import * as fs from 'fs';
import * as path from 'path';
import { classifyPath } from '../shared/hitClass';
import { grepWord, readRepoFile, VALUE_PATHSPECS } from '../shared/workingTreeSearch';
import {
    codeBefore, Expression, Frame, framesAt, languageOf, lineIndexOf, lineText, readExpression, regionAt, scanSource, ScannedFile
} from './sourceScan';

/**
 * Definition sites of a name and the value each one gives (T-024, `value` answerer; the rules are
 * pre-registered in `eval_data/benchmark_fr/value_impact_T024_prereg.md` section 1.2).
 *
 * A site is found by text (`git grep -w` over tier-1 product files, plus any line the fact store
 * holds for the name) and placed by the lexer in `sourceScan.ts`. The value is the expression
 * exactly as written. Only a literal is stated as a value; a name is followed one step to a single
 * literal constant; anything else is reported as computed, with the line, never evaluated.
 */

export type SiteKind =
    | 'module_constant' | 'class_constant' | 'attribute' | 'property' | 'parameter_default'
    | 'keyed_fallback' | 'environment_read' | 'import';

export type ValueReading =
    | { kind: 'literal'; text: string }
    /** A bare name: `resolved` is set when it leads to one literal constant, a definition or a builtin. */
    | { kind: 'name'; text: string; resolved?: NameResolution }
    /** A fallback chain (`a || b || 'x'`) that ends in a literal; `steps` are the reads before it. */
    | { kind: 'chain'; text: string; steps: string[]; literal: string }
    | { kind: 'computed'; text: string; reason: string };

export type NameResolution =
    | { kind: 'literal'; literal: string; file: string; line: number }
    | { kind: 'definition'; what: 'class' | 'function'; file: string; line: number }
    | { kind: 'builtin' };

export interface ValueSite {
    file: string;
    line: number;
    kind: SiteKind;
    /** The name as it appears at the site. */
    name: string;
    /** The site's line as written, trimmed (for the answer). */
    sourceLine: string;
    reading: ValueReading;
    /** A comment on the value's line (`1gb`, `in milliseconds`): the only unit shown. */
    comment?: string;
    className?: string;
    functionName?: string;
    /** The object or dict holding a property (`DEFAULT_SETTINGS`, `module.exports`), when named. */
    container?: string;
    /** For environment reads. */
    envVar?: string;
    /** For imports: the module named, and whether it is outside this repository. */
    importFrom?: string;
    external?: boolean;
}

export interface SiteSearch {
    sites: ValueSite[];
    /** Files git listed with the name (product code only are read). */
    filesWithName: number;
    /** Lines with the name outside product code (tests, docs, examples, vendored), not read. */
    linesNotRead: Record<string, number>;
    truncated: boolean;
    failed?: string;
}

const BUILTIN_NAMES = new Set(['int', 'str', 'float', 'bool', 'dict', 'list', 'tuple', 'set', 'object', 'bytes', 'frozenset', 'complex',
    'Number', 'String', 'Boolean', 'Object', 'Array', 'Map', 'Set', 'Symbol', 'BigInt', 'Date', 'RegExp', 'Promise', 'Error', 'Function']);
const NAME_RE = /^[A-Za-z_$][\w$]*$/;
const MAX_FILES_READ = 400;

function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------------------------------------------------------------------------------------------
// Literals

const NUMBER = String.raw`(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][-+]?\d+)?)[njJlL]?`;
const NUMBER_RE = new RegExp(`^[-+]?${NUMBER}$`);
const ARITHMETIC_RE = new RegExp(`^[-+(\\s]*${NUMBER}(?:[\\s)]*(?:\\*\\*|<<|>>|//|[-+*/%])[\\s(]*[-+]?${NUMBER}[\\s)]*)*$`);

function isStringLiteral(s: string, language: 'python' | 'js'): boolean {
    if (language === 'python') {
        const m = /^([rRbBuUfF]{0,2})('''|"""|'|")([\s\S]*)\2$/.exec(s);
        if (!m || (/[fF]/.test(m[1]) && m[3].includes('{'))) {
            return false;
        }
        // one string token: the body holds no unescaped closing quote
        const body = m[3].replace(/\\[\s\S]/g, '');
        return m[2].length === 3 ? !body.includes(m[2]) : !body.includes(m[2]) && !body.includes('\n');
    }
    if (/^`[^`]*`$/.test(s)) {
        return !s.includes('${');
    }
    return /^'(?:[^'\\\n]|\\.)*'$/.test(s) || /^"(?:[^"\\\n]|\\.)*"$/.test(s);
}

/** Splits on top-level commas (strings and brackets respected). */
function splitTopLevel(s: string, sep: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let quote = '';
    let cur = '';
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (quote) {
            cur += c;
            if (c === '\\') {
                cur += s[++i] ?? '';
            } else if (c === quote) {
                quote = '';
            }
            continue;
        }
        if (c === '\'' || c === '"' || c === '`') {
            quote = c;
        } else if ('([{'.includes(c)) {
            depth++;
        } else if (')]}'.includes(c)) {
            depth--;
        } else if (depth === 0 && s.startsWith(sep, i)) {
            out.push(cur);
            cur = '';
            i += sep.length - 1;
            continue;
        }
        cur += c;
    }
    out.push(cur);
    return out.map(x => x.trim());
}

export function isLiteral(expr: string, language: 'python' | 'js', depth = 0): boolean {
    const s = expr.trim();
    if (!s || s.length > 400) {
        return false;
    }
    if (/^(?:None|True|False)$/.test(s) && language === 'python') {
        return true;
    }
    if (/^(?:null|undefined|true|false)$/.test(s) && language === 'js') {
        return true;
    }
    if (NUMBER_RE.test(s) || ARITHMETIC_RE.test(s) || isStringLiteral(s, language)) {
        return true;
    }
    if (depth >= 2) {
        return false;
    }
    const container = /^([[({])([\s\S]*)([\])}])$/.exec(s);
    if (!container || '([{'.indexOf(container[1]) !== ')]}'.indexOf(container[3])) {
        return false;
    }
    const items = splitTopLevel(container[2], ',').filter(x => x.length > 0);
    return items.every(item => {
        if (container[1] === '{') {
            const kv = splitTopLevel(item, ':');
            if (kv.length !== 2) {
                return language === 'python' && isLiteral(item, language, depth + 1);
            }
            const key = kv[0];
            return (NAME_RE.test(key) && language === 'js' || isLiteral(key, language, depth + 1)) && isLiteral(kv[1], language, depth + 1);
        }
        return isLiteral(item, language, depth + 1);
    });
}

const ENV_READ_JS = /^process\.env(?:\.([A-Za-z_$][\w$]*)|\[\s*['"]([^'"]+)['"]\s*\])$/;
const ENV_READ_PY = /^os\.(?:environ\.get|getenv)\(\s*['"]([^'"]+)['"]\s*\)$|^os\.environ\[\s*['"]([^'"]+)['"]\s*\]$/;

function envNameOf(expr: string): string | undefined {
    const m = ENV_READ_JS.exec(expr) ?? ENV_READ_PY.exec(expr);
    return m ? (m[1] ?? m[2]) : undefined;
}

/** Why an expression is not a stated value, in plain words. */
function computedReason(expr: string, language: 'python' | 'js'): string {
    const env = envNameOf(expr);
    if (env) {
        return `read from the environment variable ${env}, with no default here`;
    }
    if (/^typeof\b/.test(expr) || /^(?:not\s|!)/.test(expr)) {
        return 'a test evaluated when the program runs';
    }
    if (/\?[^?.]|\sif\s.*\selse\s/.test(expr)) {
        return 'chosen when the program runs (a conditional)';
    }
    if (/^`[\s\S]*\$\{/.test(expr) || /^[rRbB]?[fF][rRbB]?['"]/.test(expr)) {
        return 'a string built when the program runs';
    }
    const call = /^(?:new\s+)?([A-Za-z_$][\w$.]*)\s*\(/.exec(expr);
    if (call) {
        return `the result of calling \`${call[1]}\` when the program runs`;
    }
    if (/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/.test(expr)) {
        return `refers to \`${expr}\`, another value`;
    }
    void language;
    return 'an expression computed when the program runs';
}

/** Reads an expression as a value: literal, name, fallback chain ending in a literal, or computed. */
export function readValue(expr: string, language: 'python' | 'js'): ValueReading {
    const s = expr.trim();
    if (isLiteral(s, language)) {
        return { kind: 'literal', text: s };
    }
    if (NAME_RE.test(s)) {
        return { kind: 'name', text: s };
    }
    const parts = language === 'js'
        ? splitTopLevel(s, '||').flatMap(p => splitTopLevel(p, '??'))
        : splitTopLevel(s, ' or ');
    if (parts.length > 1 && parts.length <= 4) {
        const steps: string[] = [];
        for (let i = 0; i < parts.length; i++) {
            const p = parts[i];
            if (i === parts.length - 1 && isLiteral(p, language)) {
                return { kind: 'chain', text: s, steps, literal: p };
            }
            const env = envNameOf(p);
            if (!env) {
                break;
            }
            steps.push(`the environment variable ${env}`);
        }
    }
    return { kind: 'computed', text: s, reason: computedReason(s, language) };
}

// ---------------------------------------------------------------------------------------------
// Scope

interface ScopeInfo {
    inFunction: boolean;
    className?: string;
    functionName?: string;
}

const continuationCache = new WeakMap<ScannedFile, Uint8Array>();

/** Lines that start inside a bracket or a multi-line string (not statement starts). */
function continuationLines(file: ScannedFile): Uint8Array {
    let out = continuationCache.get(file);
    if (out) {
        return out;
    }
    const n = file.lineStarts.length;
    const diff = new Int32Array(n + 2);
    const mark = (start: number, end: number) => {
        const sl = lineIndexOf(file, start);
        const el = lineIndexOf(file, Math.max(start, end - 1));
        if (el > sl) {
            diff[sl + 1]++;
            diff[el + 1]--;
        }
    };
    for (const f of file.frames) {
        mark(f.start, f.end);
    }
    for (const r of file.regions) {
        if (r.kind === 'string') {
            mark(r.start, r.end);
        }
    }
    out = new Uint8Array(n);
    let acc = 0;
    for (let i = 0; i < n; i++) {
        acc += diff[i];
        out[i] = acc > 0 ? 1 : 0;
    }
    continuationCache.set(file, out);
    return out;
}

function indentOf(line: string): number {
    return (/^[ \t]*/.exec(line)?.[0] ?? '').replace(/\t/g, '    ').length;
}

/** Enclosing `def` and `class` blocks of a Python statement line, by indentation. */
function pythonScope(file: ScannedFile, lineIdx: number): ScopeInfo {
    const cont = continuationLines(file);
    let indent = indentOf(lineText(file, lineIdx));
    const info: ScopeInfo = { inFunction: false };
    for (let k = lineIdx - 1; k >= 0 && indent > 0; k--) {
        if (cont[k]) {
            continue;
        }
        const t = lineText(file, k);
        if (!t.trim() || /^\s*#/.test(t)) {
            continue;
        }
        const ind = indentOf(t);
        if (ind >= indent) {
            continue;
        }
        indent = ind;
        const def = /^\s*(?:async\s+)?def\s+(\w+)/.exec(t);
        const cls = /^\s*class\s+(\w+)/.exec(t);
        if (def) {
            info.inFunction = true;
            info.functionName ??= def[1];
        } else if (cls) {
            info.className ??= cls[1];
            if (!info.inFunction) {
                return info;
            }
        }
    }
    return info;
}

function prevCodeIndex(file: ScannedFile, offset: number): number {
    let i = offset - 1;
    while (i >= 0) {
        const r = regionAt(file, i);
        if (r && r.kind === 'comment') {
            i = r.start - 1;
            continue;
        }
        if (!/\s/.test(file.text[i])) {
            return i;
        }
        i--;
    }
    return -1;
}

type BraceKind = { kind: 'class' | 'function' | 'object' | 'block' | 'type' | 'import' | 'subst'; name?: string };

const braceCache = new WeakMap<Frame, BraceKind>();

/** What a JS `{` opens: a class body, a function body, an object literal, a plain block, a type, or an import list. */
function jsBraceKind(file: ScannedFile, frame: Frame): BraceKind {
    const cached = braceCache.get(frame);
    if (cached) {
        return cached;
    }
    const kind = ((): BraceKind => {
        if (frame.open === '${') {
            return { kind: 'subst' };
        }
        if (frame.open !== '{') {
            return { kind: 'block' };
        }
        const head = codeBefore(file, frame.start, 300);
        let m = /\bclass(?:\s+([\w$]+))?(?:\s+extends\s+[^{]+?)?(?:\s+implements\s+[^{]+?)?$/.exec(head);
        if (m) {
            return { kind: 'class', name: m[1] };
        }
        if (/\b(?:interface|enum|namespace|declare\s+module)\s+[\w$.'"]+(?:\s+extends\s+[^{]+)?$/.test(head) || /\btype\s+[\w$]+(?:<[^>]*>)?\s*=\s*$/.test(head)) {
            return { kind: 'type' };
        }
        if (/\bimport(?:\s+type)?$/.test(head) || /\bexport(?:\s+type)?$/.test(head)) {
            return { kind: 'import' };
        }
        if (/=>$/.test(head)) {
            m = /([\w$]+)\s*[:=]\s*(?:async\s*)?(?:\([^()]*\)|[\w$]+)\s*(?::[^=]+)?=>$/.exec(head);
            return { kind: 'function', name: m?.[1] };
        }
        let p = prevCodeIndex(file, frame.start);
        if (file.text[p] !== ')') {
            // a TypeScript return type: `): T {`
            const rt = /\)\s*:\s*[^(){};=]+$/.exec(head);
            if (rt) {
                let k = p;
                while (k >= 0 && file.text[k] !== ')') {
                    k--;
                }
                p = k;
            }
        }
        if (p >= 0 && file.text[p] === ')') {
            const paren = file.byEnd.get(p);
            const before = paren ? codeBefore(file, paren.start, 200) : '';
            if (/\b(?:if|for|while|switch|catch|with)\s*$/.test(before)) {
                return { kind: 'block' };
            }
            m = /(?:\bfunction\s*\*?\s*([\w$]*)|([\w$]+))\s*(?:<[^>]*>)?\s*$/.exec(before);
            return { kind: 'function', name: m ? (m[1] || m[2]) : undefined };
        }
        if (/\b(?:else|try|finally|do)$/.test(head)) {
            return { kind: 'block' };
        }
        if (head === '' || /(?:[=(,:[?!&|+\-*%]|\breturn|\bexport\s+default|\byield|\bin|\bof|\bawait|\bcase)$/.test(head)) {
            m = /([\w$.]+)\s*[:=]\s*$/.exec(head);
            return { kind: 'object', name: m?.[1] };
        }
        return { kind: 'block' };
    })();
    braceCache.set(frame, kind);
    return kind;
}

function jsScope(file: ScannedFile, frames: Frame[]): ScopeInfo & { kinds: BraceKind[] } {
    const kinds = frames.map(f => f.open === '(' || f.open === '[' ? { kind: 'block' as const } : jsBraceKind(file, f));
    const info: ScopeInfo & { kinds: BraceKind[] } = { inFunction: false, kinds };
    for (let i = kinds.length - 1; i >= 0; i--) {
        const k = kinds[i];
        if (k.kind === 'function') {
            info.inFunction = true;
            info.functionName ??= k.name;
        } else if (k.kind === 'class') {
            info.className ??= k.name;
        }
    }
    return info;
}

/** A JS `(` that holds a function's parameters: followed by `{` or `=>`, not an `if (`/`for (`. */
function jsParamList(file: ScannedFile, frame: Frame): { name?: string } | undefined {
    if (frame.open !== '(' || frame.end >= file.text.length) {
        return undefined;
    }
    const after = file.text.slice(frame.end + 1, frame.end + 200);
    if (!/^\s*(?::\s*[^{=;]+?)?\s*(?:\{|=>)/.test(after)) {
        return undefined;
    }
    const before = codeBefore(file, frame.start, 200);
    if (/\b(?:if|for|while|switch|catch|with)\s*$/.test(before)) {
        return undefined;
    }
    const m = /(?:\bfunction\s*\*?\s*([\w$]*)|([\w$]+)\s*[:=]\s*(?:async\s*)?|([\w$]+))\s*(?:<[^>]*>)?\s*$/.exec(before);
    return { name: m ? (m[1] || m[2] || m[3]) : undefined };
}

// ---------------------------------------------------------------------------------------------
// Sites

interface FileContext {
    root: string;
    rel: string;
    file: ScannedFile;
}

function isInternalModule(root: string, module: string): boolean {
    if (module.startsWith('.')) {
        return true;
    }
    const first = module.split(/[./]/)[0];
    if (!first) {
        return false;
    }
    return ['', 'src', 'lib'].some(dir => fs.existsSync(path.join(root, dir, first)) || fs.existsSync(path.join(root, dir, `${first}.py`)));
}

function site(ctx: FileContext, offset: number, kind: SiteKind, name: string, reading: ValueReading, extra: Partial<ValueSite> = {}): ValueSite {
    const idx = lineIndexOf(ctx.file, offset);
    return { file: ctx.rel, line: idx + 1, kind, name, sourceLine: lineText(ctx.file, idx).trim(), reading, ...extra };
}

function valueAt(ctx: FileContext, start: number, stopAtComma: boolean): { expr: Expression; reading: ValueReading } {
    const expr = readExpression(ctx.file, start, stopAtComma);
    return { expr, reading: readValue(expr.text, ctx.file.language) };
}

/** A whole-string token equal to `name` (`'size_limit'`): a dict key, a `.get('name', d)` key or an environment variable name. */
function stringSite(ctx: FileContext, offset: number, name: string): ValueSite | null {
    const { file } = ctx;
    const r = regionAt(file, offset);
    if (!r || r.kind !== 'string') {
        return null;
    }
    const raw = file.text.slice(r.start, r.end);
    const inner = /^[rRbBuU]{0,2}(['"`])(.*)\1$/s.exec(raw)?.[2];
    if (inner !== name) {
        return null;
    }
    const before = codeBefore(file, r.start, 120);
    const afterText = file.text.slice(r.end, r.end + 200);
    const frames = framesAt(file, r.start);
    const inner0 = frames[frames.length - 1];
    const getCall = /(?:\bos\.environ\.get|\bos\.getenv|\benviron\.get|\bgetenv|\.get|\.pop)\s*\(\s*$/.exec(before);
    if (getCall) {
        const isEnv = /environ|getenv/.test(getCall[0]);
        const comma = /^\s*,/.exec(afterText);
        if (comma) {
            const { expr, reading } = valueAt(ctx, r.end + comma[0].length, true);
            return site(ctx, offset, 'keyed_fallback', name, reading, { comment: expr.comment, ...(isEnv ? { envVar: name } : {}) });
        }
        if (isEnv && /^\s*\)/.test(afterText)) {
            return site(ctx, offset, 'environment_read', name, { kind: 'computed', text: '', reason: `read from the environment variable ${name}, with no default here` }, { envVar: name });
        }
        return null;
    }
    const bracketRead = /(?:\bos\.environ|\bprocess\.env|[\w$)\]])\s*\[\s*$/.exec(before);
    if (bracketRead && /^\s*\]/.test(afterText)) {
        const isEnv = /environ|process\.env/.test(bracketRead[0]);
        const closeAt = r.end + afterText.indexOf(']') + 1;
        const fallback = file.language === 'js' ? /^\s*(?:\|\||\?\?)/.exec(file.text.slice(closeAt, closeAt + 20)) : null;
        if (fallback) {
            const { expr, reading } = valueAt(ctx, closeAt + fallback[0].length, false);
            return site(ctx, offset, 'keyed_fallback', name, reading, { comment: expr.comment, ...(isEnv ? { envVar: name } : {}) });
        }
        return isEnv ? site(ctx, offset, 'environment_read', name, { kind: 'computed', text: '', reason: `read from the environment variable ${name}, with no default here` }, { envVar: name }) : null;
    }
    if (inner0 && inner0.open === '{' && /^\s*:(?!:)/.test(afterText) && /[{,]$/.test(codeBefore(file, r.start, 5) || '{')) {
        const colon = afterText.indexOf(':');
        const { expr, reading } = valueAt(ctx, r.end + colon + 1, true);
        const container = file.language === 'js' ? jsBraceKind(file, inner0).name : /([\w$.]+)\s*[:=]\s*$/.exec(codeBefore(file, inner0.start, 120))?.[1];
        return site(ctx, offset, 'property', name, reading, { comment: expr.comment, container, ...scopeExtra(ctx, inner0.start) });
    }
    return null;
}

function scopeExtra(ctx: FileContext, offset: number): Partial<ValueSite> {
    const { file } = ctx;
    const scope = file.language === 'python' ? pythonScope(file, statementLine(file, offset)) : jsScope(file, framesAt(file, offset));
    return { ...(scope.className ? { className: scope.className } : {}), ...(scope.functionName ? { functionName: scope.functionName } : {}) };
}

/** The line where the statement holding `offset` starts (the line of its outermost open bracket). */
function statementLine(file: ScannedFile, offset: number): number {
    const frames = framesAt(file, offset);
    return lineIndexOf(file, frames.length ? frames[0].start : offset);
}

function pythonSite(ctx: FileContext, offset: number, name: string): ValueSite | null {
    const { file } = ctx;
    const idx = lineIndexOf(file, offset);
    const lineStart = file.lineStarts[idx];
    const before = file.text.slice(lineStart, offset);
    const after = file.text.slice(offset + name.length, offset + name.length + 300);
    const frames = framesAt(file, offset);
    const inner = frames[frames.length - 1];
    const assign = /^\s*(?::\s*[^=\n]+?)?\s*=(?!=)/.exec(after);

    if (/(?:\bself|\bcls)\.\s*$/.test(before)) {
        if (!assign) {
            return null;
        }
        const { expr, reading } = valueAt(ctx, offset + name.length + assign[0].length, false);
        const scope = pythonScope(file, statementLine(file, offset));
        return site(ctx, offset, 'attribute', name, reading, { comment: expr.comment, className: scope.className, functionName: scope.functionName });
    }
    if (/\.\s*$/.test(before)) {
        return null;
    }
    if (inner && inner.open === '(') {
        const def = /\bdef\s+(\w+)\s*$/.exec(codeBefore(file, inner.start, 200));
        if (!def || !assign || !/[(,*]\s*$/.test(codeBefore(file, offset, 200))) {
            return null;
        }
        const { expr, reading } = valueAt(ctx, offset + name.length + assign[0].length, true);
        const scope = pythonScope(file, lineIndexOf(file, inner.start));
        return site(ctx, offset, 'parameter_default', name, reading, { comment: expr.comment, className: scope.className, functionName: def[1] });
    }
    // imports, including a parenthesised multi-line one
    const stmtIdx = statementLine(file, offset);
    const stmt = lineText(file, stmtIdx);
    const from = /^\s*from\s+([\w.]+)\s+import\b/.exec(stmt);
    if (from || /^\s*import\s/.test(stmt)) {
        const module = from ? from[1] : name;
        if (new RegExp(`\\b${escapeRegExp(name)}\\s+as\\s+\\w`).test(stmt)) {
            return null; // `import name as other`: the name is not bound here
        }
        const kw = stmt.search(/\bimport\b/);
        if (stmtIdx === idx && offset - lineStart < kw) {
            return null; // part of the module path (`from .name import x`)
        }
        const external = !isInternalModule(ctx.root, module);
        return site(ctx, offset, 'import', name, { kind: 'computed', text: '', reason: external ? `imported from \`${module}\`, outside this repository` : `imported from \`${module}\`` }, { importFrom: module, external });
    }
    if (frames.length === 0 && before.trim() === '' && assign) {
        const scope = pythonScope(file, idx);
        if (scope.inFunction) {
            return null; // a function-local variable
        }
        const { expr, reading } = valueAt(ctx, offset + name.length + assign[0].length, false);
        return site(ctx, offset, scope.className ? 'class_constant' : 'module_constant', name, reading, { comment: expr.comment, ...(scope.className ? { className: scope.className } : {}) });
    }
    return null;
}

function jsSite(ctx: FileContext, offset: number, name: string): ValueSite | null {
    const { file } = ctx;
    const idx = lineIndexOf(file, offset);
    const lineStart = file.lineStarts[idx];
    const before = file.text.slice(lineStart, offset);
    const end = offset + name.length;
    const after = file.text.slice(end, end + 300);
    const frames = framesAt(file, offset);
    const scope = jsScope(file, frames);
    const inner = frames[frames.length - 1];
    const innerKind = inner ? scope.kinds[scope.kinds.length - 1] : undefined;
    const assign = /^\s*[?!]?\s*(?::\s*[^=;\n]+?)?\s*=(?![=>])/.exec(after);
    const extra: Partial<ValueSite> = { ...(scope.className ? { className: scope.className } : {}), ...(scope.functionName ? { functionName: scope.functionName } : {}) };

    if (innerKind?.kind === 'type' || innerKind?.kind === 'import') {
        return importSite(ctx, offset, name, inner);
    }
    if (/\bthis\.\s*$/.test(before)) {
        if (!/^\s*=(?![=>])/.test(after)) {
            return null;
        }
        const { expr, reading } = valueAt(ctx, end + (/^\s*=/.exec(after)?.[0].length ?? 0), false);
        return site(ctx, offset, 'attribute', name, reading, { comment: expr.comment, ...extra });
    }
    if (/\??\.\s*$/.test(before)) {
        const env = /\bprocess\.env\.\s*$/.test(before);
        const fallback = /^\s*(?:\|\||\?\?)/.exec(after);
        if (fallback) {
            const { expr, reading } = valueAt(ctx, end + fallback[0].length, false);
            return site(ctx, offset, 'keyed_fallback', name, reading, { comment: expr.comment, ...(env ? { envVar: name } : {}), ...extra });
        }
        return env ? site(ctx, offset, 'environment_read', name, { kind: 'computed', text: '', reason: `read from the environment variable ${name}, with no default here` }, { envVar: name, ...extra }) : null;
    }
    const itemStart = /(?:^|[{,(])\s*(?:\.\.\.)?$/.test(codeBefore(file, offset, 200) || '');
    if (inner && inner.open === '{' && innerKind?.kind === 'object' && itemStart) {
        const colon = /^\s*:(?!:)/.exec(after);
        if (colon) {
            const { expr, reading } = valueAt(ctx, end + colon[0].length, true);
            if (new RegExp(`(?:^|\\.)${escapeRegExp(name)}$`).test(expr.text) && expr.text !== name) {
                return null; // `name: options.name` passes a value through
            }
            return site(ctx, offset, 'property', name, reading, { comment: expr.comment, container: innerKind.name, ...extra });
        }
        const eq = /^\s*=(?![=>])/.exec(after);
        if (eq && frames.some(f => f.open === '(' && jsParamList(file, f))) {
            const { expr, reading } = valueAt(ctx, end + eq[0].length, true);
            const params = [...frames].reverse().find(f => f.open === '(' && jsParamList(file, f));
            return site(ctx, offset, 'parameter_default', name, reading, { comment: expr.comment, ...extra, functionName: (params && jsParamList(file, params)?.name) ?? scope.functionName });
        }
        return null;
    }
    if (inner && inner.open === '(') {
        const params = jsParamList(file, inner);
        if (params && assign && /[(,]\s*$/.test(codeBefore(file, offset, 200))) {
            const { expr, reading } = valueAt(ctx, end + assign[0].length, true);
            return site(ctx, offset, 'parameter_default', name, reading, { comment: expr.comment, ...extra, functionName: params.name ?? scope.functionName });
        }
        return null;
    }
    if (inner && inner.open === '{' && innerKind?.kind === 'class') {
        if (/^\s*(?:(?:static|readonly|public|private|protected|declare|override)\s+)*(?:#)?$/.test(before) && assign) {
            const { expr, reading } = valueAt(ctx, end + assign[0].length, false);
            return site(ctx, offset, 'class_constant', name, reading, { comment: expr.comment, ...extra });
        }
        return null;
    }
    if (/^\s*(?:export\s+)?(?:declare\s+)?(?:const|let|var)\s+$/.test(before) && assign) {
        if (scope.kinds.some(k => k.kind === 'function' || k.kind === 'class' || k.kind === 'object')) {
            return null; // a function-local variable
        }
        const { expr, reading } = valueAt(ctx, end + assign[0].length, false);
        return site(ctx, offset, 'module_constant', name, reading, { comment: expr.comment });
    }
    if (inner && inner.open === '{' && innerKind?.kind === 'object' && /\brequire\s*\(/.test(file.text.slice(inner.end, inner.end + 80))) {
        return importSite(ctx, offset, name, inner);
    }
    if (/^\s*import\b/.test(before)) {
        return importSite(ctx, offset, name, undefined);
    }
    return null;
}

/** `import { name } from 'm'`, `import name from 'm'`, `const { name } = require('m')`. */
function importSite(ctx: FileContext, offset: number, name: string, list: Frame | undefined): ValueSite | null {
    const { file } = ctx;
    const tail = file.text.slice(list ? list.end : offset, (list ? list.end : offset) + 200);
    const m = /^[^;\n]*?(?:\bfrom\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/.exec(tail);
    if (!m) {
        return null;
    }
    const head = list ? codeBefore(file, list.start, 40) : file.text.slice(file.lineStarts[lineIndexOf(file, offset)], offset);
    if (!/\b(?:import|const|let|var|export)\b/.test(head)) {
        return null;
    }
    const module = m[1];
    const external = !isInternalModule(ctx.root, module);
    return site(ctx, offset, 'import', name, { kind: 'computed', text: '', reason: external ? `imported from \`${module}\`, outside this repository` : `imported from \`${module}\`` }, { importFrom: module, external });
}

/** Every site of `name` on one line of a scanned file. */
function sitesOnLine(ctx: FileContext, lineIdx: number, name: string): ValueSite[] {
    const { file } = ctx;
    const text = lineText(file, lineIdx);
    const re = new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$])`, 'g');
    const out: ValueSite[] = [];
    for (const m of text.matchAll(re)) {
        const offset = file.lineStarts[lineIdx] + (m.index ?? 0);
        const r = regionAt(file, offset);
        let s: ValueSite | null = null;
        if (r?.kind === 'string') {
            s = stringSite(ctx, offset, name);
        } else if (!r) {
            s = file.language === 'python' ? pythonSite(ctx, offset, name) : jsSite(ctx, offset, name);
        }
        if (s) {
            out.push(s);
        }
    }
    return out;
}

export interface FindOptions {
    /** Extra lines to read (the fact store's lines for the name), repo-relative. */
    extraLines?: Array<{ file: string; line: number }>;
}

/** Definition sites of `name` in product code, each with its value reading (names not yet followed). */
export async function findValueSites(root: string, name: string, options: FindOptions = {}): Promise<SiteSearch> {
    const grep = await grepWord(root, name, VALUE_PATHSPECS);
    const byFile = new Map<string, Set<number>>();
    const linesNotRead: Record<string, number> = {};
    for (const h of [...grep.hits, ...(options.extraLines ?? [])]) {
        const cls = /\.d\.[cm]?ts$/.test(h.file) ? 'type declarations' : classifyPath(h.file);
        if (cls !== 'code') {
            linesNotRead[cls] = (linesNotRead[cls] ?? 0) + 1;
            continue;
        }
        const set = byFile.get(h.file) ?? new Set<number>();
        set.add(h.line);
        byFile.set(h.file, set);
    }
    const sites: ValueSite[] = [];
    if (!NAME_RE.test(name)) {
        return { sites, filesWithName: byFile.size, linesNotRead, truncated: grep.truncated, failed: grep.failed };
    }
    let read = 0;
    for (const [rel, lines] of [...byFile].sort((a, b) => a[0].localeCompare(b[0]))) {
        const language = languageOf(rel);
        if (!language || read >= MAX_FILES_READ) {
            continue;
        }
        const text = readRepoFile(root, rel);
        if (text === undefined) {
            continue;
        }
        read++;
        const ctx: FileContext = { root, rel, file: scanSource(text, language) };
        const seen = new Set<string>();
        for (const line of [...lines].sort((a, b) => a - b)) {
            for (const s of sitesOnLine(ctx, line - 1, name)) {
                const key = `${s.file}:${s.line}`;
                // One site per line: the first one that gives a value, else the first one.
                const existing = sites.findIndex(x => `${x.file}:${x.line}` === key);
                if (existing >= 0) {
                    if (sites[existing].reading.kind === 'computed' && s.reading.kind !== 'computed') {
                        sites[existing] = s;
                    }
                    continue;
                }
                if (!seen.has(key)) {
                    seen.add(key);
                    sites.push(s);
                }
            }
        }
    }
    return { sites, filesWithName: byFile.size, linesNotRead, truncated: grep.truncated || byFile.size > MAX_FILES_READ, failed: grep.failed };
}

/** Lines defining `name` as a class or function (`class name`, `def name`, `function name`). */
async function definitionOf(root: string, name: string, fromFile: string, visible: (file: string) => boolean): Promise<{ what: 'class' | 'function'; file: string; line: number } | undefined> {
    const grep = await grepWord(root, name, VALUE_PATHSPECS);
    const defs: { what: 'class' | 'function'; file: string; line: number }[] = [];
    const re = new RegExp(`\\b(class|def|function\\*?)\\s+${escapeRegExp(name)}\\b`);
    for (const h of grep.hits) {
        if (classifyPath(h.file) !== 'code' || /\.d\.[cm]?ts$/.test(h.file) || !visible(h.file)) {
            continue;
        }
        const text = readRepoFile(root, h.file)?.split(/\r?\n/)[h.line - 1] ?? '';
        const m = re.exec(text);
        if (m) {
            defs.push({ what: m[1] === 'class' ? 'class' : 'function', file: h.file, line: h.line });
        }
    }
    // One definition, or one in the file the name is read in; several elsewhere is not resolved.
    const local = defs.filter(d => d.file === fromFile);
    return local.length === 1 ? local[0] : defs.length === 1 ? defs[0] : undefined;
}

/** A module-level `x = require('…')` / `import(…)`: the name is brought in from another file. */
function isRequireSite(s: ValueSite): boolean {
    return s.kind === 'module_constant' && s.reading.kind === 'computed' && /^(?:await\s+)?(?:require|import)\s*\(/.test(s.reading.text);
}

/**
 * Follows a bare name one step: to its single literal module or class constant, to a class or
 * function definition, or to a builtin type. Otherwise unresolved (the site stays computed).
 *
 * Only definitions the name can refer to from `fromFile` count: one in that file, or, when
 * `fromFile` imports the name, the single one in the repository. A same-named constant in an
 * unrelated file is not followed (T-024: a function-local `nodeOptions` in yarn's `node.js` was
 * resolved to an unrelated `nodeOptions` constant in `scripts/build-webpack.js`).
 */
export async function resolveName(root: string, name: string, fromFile: string, cache: Map<string, NameResolution | null>): Promise<NameResolution | undefined> {
    const key = `${fromFile}\0${name}`;
    if (cache.has(key)) {
        return cache.get(key) ?? undefined;
    }
    let out: NameResolution | null = null;
    const found = await findValueSites(root, name);
    const imported = found.sites.some(s => s.file === fromFile && (s.kind === 'import' || isRequireSite(s)));
    const visible = (file: string) => file === fromFile || imported;
    const all = found.sites.filter(s => (s.kind === 'module_constant' || s.kind === 'class_constant') && !isRequireSite(s));
    const here = all.filter(s => s.file === fromFile);
    const constants = here.length > 0 ? here : imported ? all : [];
    if (constants.length === 1 && constants[0].reading.kind === 'literal') {
        out = { kind: 'literal', literal: constants[0].reading.text, file: constants[0].file, line: constants[0].line };
    } else if (constants.length === 0) {
        const def = await definitionOf(root, name, fromFile, visible);
        if (def) {
            out = { kind: 'definition', what: def.what, file: def.file, line: def.line };
        } else if (BUILTIN_NAMES.has(name)) {
            out = { kind: 'builtin' };
        }
    }
    cache.set(key, out);
    return out ?? undefined;
}

/** True when the site states a value: a literal, a resolved name, or a chain ending in a literal. */
export function givesValue(s: ValueSite): boolean {
    return s.reading.kind === 'literal' || s.reading.kind === 'chain' || (s.reading.kind === 'name' && !!s.reading.resolved);
}
