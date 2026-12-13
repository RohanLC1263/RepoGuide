/**
 * A small lexer for the `value` answerer (T-024): where strings, comments and brackets are in a
 * Python or JS/TS file, so a line can be placed in its scope (module or class body, function body,
 * object or dict literal, parameter list) and an expression can be read to its end.
 *
 * Approximate by design and only ever used to CLASSIFY text the answer quotes verbatim: a misread
 * scope can drop or add a definition site, never change the value shown for one.
 */

export type SourceLanguage = 'python' | 'js';

export interface Region {
    start: number;
    end: number;
    kind: 'string' | 'comment';
}

export interface Frame {
    /** `(`, `[`, `{`, or `${` (a template-literal substitution, JS). */
    open: string;
    start: number;
    /** Offset of the closing bracket, or the text length when unclosed. */
    end: number;
}

export interface ScannedFile {
    text: string;
    language: SourceLanguage;
    lineStarts: number[];
    regions: Region[];
    frames: Frame[];
    /** Frame by the offset of its closing bracket. */
    byEnd: Map<number, Frame>;
}

export function languageOf(file: string): SourceLanguage | undefined {
    if (/\.pyi?$/i.test(file)) {
        return 'python';
    }
    return /\.(?:[cm]?js|jsx|ts|tsx|mts|cts)$/i.test(file) ? 'js' : undefined;
}

const CLOSE_OF: Record<string, string> = { '(': ')', '[': ']', '{': '}', '${': '}' };
/** A `/` after one of these starts a regular expression literal (JS), not a division. */
const REGEX_AFTER = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await))\s*$/;

export function scanSource(text: string, language: SourceLanguage): ScannedFile {
    const lineStarts = [0];
    for (let i = 0; i < text.length; i++) {
        if (text[i] === '\n') {
            lineStarts.push(i + 1);
        }
    }
    const regions: Region[] = [];
    const frames: Frame[] = [];
    const stack: Frame[] = [];
    const n = text.length;
    let i = 0;
    // JS template literal: the string part runs until the closing backtick or a `${`.
    const readTemplateChunk = (from: number): number => {
        let j = from;
        while (j < n) {
            if (text[j] === '\\') {
                j += 2;
                continue;
            }
            if (text[j] === '`') {
                regions.push({ start: from, end: j + 1, kind: 'string' });
                return j + 1;
            }
            if (text[j] === '$' && text[j + 1] === '{') {
                regions.push({ start: from, end: j, kind: 'string' });
                const f: Frame = { open: '${', start: j, end: n };
                frames.push(f);
                stack.push(f);
                return j + 2;
            }
            j++;
        }
        regions.push({ start: from, end: n, kind: 'string' });
        return n;
    };
    while (i < n) {
        const c = text[i];
        if (language === 'python') {
            if (c === '#') {
                const e = text.indexOf('\n', i);
                regions.push({ start: i, end: e < 0 ? n : e, kind: 'comment' });
                i = e < 0 ? n : e;
                continue;
            }
            const sm = /^[rRbBuUfF]{0,2}('''|"""|'|")/.exec(text.slice(i, i + 5));
            if (sm && (sm[0].length === sm[1].length || !/[\w]/.test(text[i - 1] ?? ''))) {
                const q = sm[1];
                let j = i + sm[0].length;
                while (j < n) {
                    if (text[j] === '\\') {
                        j += 2;
                        continue;
                    }
                    if (text.startsWith(q, j)) {
                        j += q.length;
                        break;
                    }
                    if (q.length === 1 && text[j] === '\n') {
                        break;
                    }
                    j++;
                }
                regions.push({ start: i, end: Math.min(j, n), kind: 'string' });
                i = j;
                continue;
            }
        } else {
            if (c === '/' && text[i + 1] === '/') {
                const e = text.indexOf('\n', i);
                regions.push({ start: i, end: e < 0 ? n : e, kind: 'comment' });
                i = e < 0 ? n : e;
                continue;
            }
            if (c === '/' && text[i + 1] === '*') {
                const e = text.indexOf('*/', i + 2);
                regions.push({ start: i, end: e < 0 ? n : e + 2, kind: 'comment' });
                i = e < 0 ? n : e + 2;
                continue;
            }
            if (c === '\'' || c === '"') {
                let j = i + 1;
                while (j < n && text[j] !== c && text[j] !== '\n') {
                    j += text[j] === '\\' ? 2 : 1;
                }
                regions.push({ start: i, end: Math.min(j + 1, n), kind: 'string' });
                i = j + 1;
                continue;
            }
            if (c === '`') {
                i = readTemplateChunk(i);
                continue;
            }
            if (c === '/' && REGEX_AFTER.test(text.slice(Math.max(0, i - 12), i))) {
                let j = i + 1;
                let inClass = false;
                while (j < n && text[j] !== '\n') {
                    if (text[j] === '\\') {
                        j += 2;
                        continue;
                    }
                    if (text[j] === '[') {
                        inClass = true;
                    } else if (text[j] === ']') {
                        inClass = false;
                    } else if (text[j] === '/' && !inClass) {
                        break;
                    }
                    j++;
                }
                if (j < n && text[j] === '/') {
                    regions.push({ start: i, end: j + 1, kind: 'string' });
                    i = j + 1;
                    while (i < n && /[a-z]/.test(text[i])) {
                        i++;
                    }
                    continue;
                }
            }
        }
        if (c === '(' || c === '[' || c === '{') {
            const f: Frame = { open: c, start: i, end: n };
            frames.push(f);
            stack.push(f);
        } else if (c === ')' || c === ']' || c === '}') {
            const top = stack[stack.length - 1];
            if (top && CLOSE_OF[top.open] === c) {
                stack.pop();
                top.end = i;
                if (top.open === '${') {
                    i = readTemplateChunk(i + 1);
                    continue;
                }
            }
        }
        i++;
    }
    regions.sort((a, b) => a.start - b.start);
    const byEnd = new Map<number, Frame>();
    for (const f of frames) {
        if (f.end < n) {
            byEnd.set(f.end, f);
        }
    }
    return { text, language, lineStarts, regions, frames, byEnd };
}

/** The region (string or comment) containing `offset`, if any. */
export function regionAt(file: ScannedFile, offset: number): Region | undefined {
    let lo = 0;
    let hi = file.regions.length - 1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const r = file.regions[mid];
        if (offset < r.start) {
            hi = mid - 1;
        } else if (offset >= r.end) {
            lo = mid + 1;
        } else {
            return r;
        }
    }
    return undefined;
}

/** Brackets open at `offset`, outermost first. */
export function framesAt(file: ScannedFile, offset: number): Frame[] {
    return file.frames.filter(f => f.start < offset && offset <= f.end && !(f.end === offset && f.end < file.text.length))
        .sort((a, b) => a.start - b.start);
}

export function lineIndexOf(file: ScannedFile, offset: number): number {
    let lo = 0;
    let hi = file.lineStarts.length - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (file.lineStarts[mid] <= offset) {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }
    return lo;
}

export function lineText(file: ScannedFile, index: number): string {
    const start = file.lineStarts[index];
    const end = index + 1 < file.lineStarts.length ? file.lineStarts[index + 1] - 1 : file.text.length;
    return file.text.slice(start, end).replace(/\r$/, '');
}

/** Code text before `offset` with comments removed, trimmed at the right (`maxChars` at most). */
export function codeBefore(file: ScannedFile, offset: number, maxChars = 300): string {
    let out = '';
    let i = offset - 1;
    const stop = Math.max(0, offset - maxChars);
    while (i >= stop) {
        const r = regionAt(file, i);
        if (r && r.kind === 'comment') {
            i = r.start - 1;
            continue;
        }
        out = file.text[i] + out;
        i--;
    }
    return out.replace(/\s+$/, '');
}

export interface Expression {
    /** As written, whitespace collapsed. */
    text: string;
    /** Offset just past the expression. */
    end: number;
    /** A comment on the expression's last line, after it (`# 1gb`, `// in milliseconds`). */
    comment?: string;
}

const MAX_EXPRESSION_LINES = 20;

/**
 * Reads the expression starting at `start` to its end: a `,` (when `stopAtComma`), a `;`, an
 * unbalanced closing bracket, or the end of the statement's line at bracket depth 0. Strings and
 * comments are skipped with the lexer's regions.
 */
export function readExpression(file: ScannedFile, start: number, stopAtComma: boolean): Expression {
    const { text } = file;
    let i = start;
    while (i < text.length && (text[i] === ' ' || text[i] === '\t')) {
        i++;
    }
    const from = i;
    let depth = 0;
    const firstLine = lineIndexOf(file, from);
    while (i < text.length) {
        const r = regionAt(file, i);
        if (r) {
            if (r.kind === 'comment' && depth === 0) {
                break;
            }
            i = Math.max(r.end, i + 1);
            continue;
        }
        const c = text[i];
        if (c === '(' || c === '[' || c === '{') {
            depth++;
        } else if (c === ')' || c === ']' || c === '}') {
            if (depth === 0) {
                break;
            }
            depth--;
        } else if (depth === 0 && (c === ';' || (stopAtComma && c === ','))) {
            break;
        } else if (c === '\n' && depth === 0) {
            const sofar = text.slice(from, i).replace(/\s+$/, '');
            const next = text.slice(i + 1).match(/^\s*(\S{1,2})/)?.[1] ?? '';
            const continues = /(?:[=+\-*/%&|^?:,(<>!]|\\|\band|\bor|\bnot)$/.test(sofar) || /^(?:\.|\?|:|\|\||&&|\+|-|\*)/.test(next);
            if (!continues || file.language === 'python' && !sofar.endsWith('\\')) {
                break;
            }
        }
        if (lineIndexOf(file, i) - firstLine >= MAX_EXPRESSION_LINES) {
            break;
        }
        i++;
    }
    const end = from + text.slice(from, i).replace(/\s+$/, '').length;
    const lastLine = lineIndexOf(file, Math.max(from, end - 1));
    const lineEnd = lastLine + 1 < file.lineStarts.length ? file.lineStarts[lastLine + 1] : text.length;
    let comment: string | undefined;
    for (const r of file.regions) {
        if (r.kind === 'comment' && r.start >= end && r.start < lineEnd) {
            comment = text.slice(r.start, r.end).replace(/^(?:#|\/\/|\/\*)\s*/, '').replace(/\s*\*\/$/, '').trim();
            break;
        }
        if (r.start >= lineEnd) {
            break;
        }
    }
    return { text: collapseCode(file, from, end), end, ...(comment ? { comment } : {}) };
}

/**
 * The text from `from` to `end` with every whitespace run outside strings and comments collapsed to
 * one space, and the space just inside a bracket removed. Nothing else changes.
 */
export function collapseCode(file: ScannedFile, from: number, end: number): string {
    let out = '';
    let i = from;
    while (i < end) {
        const r = regionAt(file, i);
        if (r && r.kind === 'string') {
            const stop = Math.min(r.end, end);
            out += file.text.slice(i, stop);
            i = stop;
            continue;
        }
        if (r && r.kind === 'comment') {
            // a comment inside a multi-line expression is not part of the value
            i = Math.min(r.end, end);
            if (out.length > 0 && !out.endsWith(' ')) {
                out += ' ';
            }
            continue;
        }
        const c = file.text[i];
        if (/\s/.test(c)) {
            if (out.length > 0 && !out.endsWith(' ') && !/[([{]$/.test(out)) {
                out += ' ';
            }
        } else {
            if (/[)\]}]/.test(c) && out.endsWith(' ')) {
                out = out.slice(0, -1);
            }
            out += c;
        }
        i++;
    }
    return out.trim();
}
