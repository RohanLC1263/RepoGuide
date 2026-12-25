import { isLiteral } from '../answerers/value/valueSites';

/**
 * Compares a claimed value with a value written in the code (T-026). Equal means: the same text once
 * whitespace and quote style are removed, or number literals and literal arithmetic with the same
 * result (`2**30` and `1073741824`). Two values are only called different when both are literals of a
 * comparable kind; a value in words or units ("1 GB") is never compared.
 */

export type ValueComparison = 'equal' | 'different' | 'not_comparable';

const QUOTED = /^([rRbBuU]{0,2})('''|"""|'|"|`)([\s\S]*)\2$/;
const KEYWORD_KINDS: Record<string, string> = { True: 'true', true: 'true', False: 'false', false: 'false', None: 'null', null: 'null', undefined: 'undefined' };

function withoutSpace(s: string): string {
    return s.replace(/\s+/g, '');
}

/** Evaluates number literals and arithmetic on them; undefined for anything else. No `eval`. */
export function evaluateArithmetic(text: string): number | undefined {
    if (/[\w.]\s+[\w.]/.test(text)) {
        return undefined; // two numbers side by side are not one number
    }
    const tokens = text.replace(/\s+/g, '').match(/0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][-+]?\d+)?n?|\*\*|<<|>>|\/\/|[-+*/%()]/g);
    if (!tokens || tokens.join('') !== text.replace(/\s+/g, '')) {
        return undefined;
    }
    let i = 0;
    const primary = (): number => {
        const t = tokens[i++];
        if (t === '(') {
            const v = shift();
            return tokens[i++] === ')' ? v : NaN;
        }
        if (t === '-') { return -power(); }
        if (t === '+') { return power(); }
        return t !== undefined && /^[.\d]/.test(t) ? Number(t.replace(/_/g, '').replace(/n$/, '')) : NaN;
    };
    const power = (): number => {
        const base = primary();
        if (tokens[i] === '**') {
            i++;
            return base ** power();
        }
        return base;
    };
    const chain = (next: () => number, ops: Record<string, (a: number, b: number) => number>) => (): number => {
        let v = next();
        while (tokens[i] !== undefined && Object.prototype.hasOwnProperty.call(ops, tokens[i])) {
            v = ops[tokens[i++]](v, next());
        }
        return v;
    };
    const product = chain(power, { '*': (a, b) => a * b, '/': (a, b) => a / b, '//': (a, b) => Math.floor(a / b), '%': (a, b) => a % b });
    const sum = chain(product, { '+': (a, b) => a + b, '-': (a, b) => a - b });
    const shift = chain(sum, { '<<': (a, b) => a * 2 ** b, '>>': (a, b) => Math.floor(a / 2 ** b) });
    const v = shift();
    return i === tokens.length && Number.isFinite(v) ? v : undefined;
}

type Shape = { kind: 'string'; text: string } | { kind: 'number'; value: number } | { kind: 'keyword'; word: string } | { kind: 'other_literal' } | undefined;

function shapeOf(text: string): Shape {
    const t = text.trim();
    const q = QUOTED.exec(t);
    if (q && (isLiteral(t, 'js') || isLiteral(t, 'python'))) {
        return { kind: 'string', text: `${/b/i.test(q[1]) ? 'b' : ''}:${q[3]}` };
    }
    if (Object.prototype.hasOwnProperty.call(KEYWORD_KINDS, t)) {
        return { kind: 'keyword', word: t };
    }
    const n = evaluateArithmetic(t);
    if (n !== undefined) {
        return { kind: 'number', value: n };
    }
    return isLiteral(t, 'js') || isLiteral(t, 'python') ? { kind: 'other_literal' } : undefined;
}

export function compareValues(claimed: string, written: string): ValueComparison {
    if (!claimed.trim()) {
        return 'not_comparable';
    }
    const a = shapeOf(claimed);
    const b = shapeOf(written);
    if (a?.kind === 'string' && b?.kind === 'string') {
        return a.text === b.text ? 'equal' : 'different';
    }
    if (a?.kind === 'number' && b?.kind === 'number') {
        return a.value === b.value ? 'equal' : 'different';
    }
    if (withoutSpace(claimed).replace(/["`]/g, "'") === withoutSpace(written).replace(/["`]/g, "'")) {
        return 'equal';
    }
    if (a?.kind === 'keyword' && b?.kind === 'keyword') {
        // `true` for Python's `True` is the same value in the other language's spelling, not a wrong one.
        return KEYWORD_KINDS[a.word] === KEYWORD_KINDS[b.word] ? 'not_comparable' : 'different';
    }
    if (!a || !b || a.kind === 'other_literal' || b.kind === 'other_literal') {
        return 'not_comparable';
    }
    return 'different';
}
