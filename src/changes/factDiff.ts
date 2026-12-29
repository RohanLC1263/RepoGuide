import { BriefingUnit, ConditionItem, ValueItem } from './unitModel';

/**
 * Fact diff for one changed unit (ADR-009 section 2 step 4, T-020): values, conditions and
 * outgoing calls of the old and new version compared. Tier-1 languages only.
 */

export interface UnitFactChange {
    kind: 'value_changed' | 'condition_changed' | 'condition_added' | 'condition_removed' | 'call_added' | 'call_removed';
    symbol: string;
    before?: string;
    after?: string;
    line?: number;
    oldLine?: number;
}

function norm(s: string): string {
    return s.replace(/\s+/g, '');
}

/** Values assigned in both versions whose text differs. */
export function diffValues(oldItems: ValueItem[], newItems: ValueItem[]): UnitFactChange[] {
    const group = (items: ValueItem[]) => {
        const m = new Map<string, ValueItem[]>();
        for (const it of items) {
            m.set(it.name, [...(m.get(it.name) ?? []), it]);
        }
        return m;
    };
    const o = group(oldItems);
    const n = group(newItems);
    const out: UnitFactChange[] = [];
    for (const [name, olds] of o) {
        const news = n.get(name);
        // Paired by occurrence only when both versions assign the name equally often; otherwise
        // the pairing would be a guess and the body change says enough.
        if (!news || news.length !== olds.length) {
            continue;
        }
        for (let i = 0; i < olds.length; i++) {
            if (norm(olds[i].value) !== norm(news[i].value)) {
                out.push({ kind: 'value_changed', symbol: name, before: olds[i].value, after: news[i].value, oldLine: olds[i].line, line: news[i].line });
            }
        }
    }
    return out;
}

function identifiers(s: string): Set<string> {
    return new Set(s.match(/[A-Za-z_$][\w$]*/g) ?? []);
}

function jaccard(a: Set<string>, b: Set<string>): number {
    let inter = 0;
    for (const x of a) {
        if (b.has(x)) {
            inter++;
        }
    }
    const union = a.size + b.size - inter;
    return union === 0 ? 0 : inter / union;
}

/** Longest common subsequence of condition texts: the unchanged conditions. */
function lcsPairs(a: ConditionItem[], b: ConditionItem[]): Array<[number, number]> {
    const n = a.length;
    const m = b.length;
    const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
            dp[i][j] = norm(a[i].text) === norm(b[j].text) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
    }
    const pairs: Array<[number, number]> = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
        if (norm(a[i].text) === norm(b[j].text)) {
            pairs.push([i, j]);
            i++;
            j++;
        } else if (dp[i + 1][j] >= dp[i][j + 1]) {
            i++;
        } else {
            j++;
        }
    }
    return pairs;
}

function diffConditions(unit: string, oldItems: ConditionItem[], newItems: ConditionItem[]): UnitFactChange[] {
    if (oldItems.length * newItems.length > 250_000) {
        return [];
    }
    const out: UnitFactChange[] = [];
    const anchors = [...lcsPairs(oldItems, newItems), [oldItems.length, newItems.length] as [number, number]];
    let pi = 0;
    let pj = 0;
    for (const [ai, aj] of anchors) {
        const gapOld = oldItems.slice(pi, ai);
        const gapNew = newItems.slice(pj, aj);
        const usedNew = new Set<number>();
        const usedOld = new Set<number>();
        if (gapOld.length === gapNew.length) {
            // same number of conditions between two unchanged ones: each changed in place, unless
            // the two share no identifier at all (then one was removed and another added)
            gapOld.forEach((o, k) => {
                if (jaccard(identifiers(o.text), identifiers(gapNew[k].text)) < 0.2) {
                    return;
                }
                usedOld.add(k);
                usedNew.add(k);
                out.push({ kind: 'condition_changed', symbol: unit, before: o.text, after: gapNew[k].text, oldLine: o.line, line: gapNew[k].line });
            });
        }
        if (usedOld.size < gapOld.length && usedNew.size < gapNew.length) {
            // otherwise pair only conditions that share most of their identifiers
            const scored: Array<[number, number, number]> = [];
            gapOld.forEach((o, x) => gapNew.forEach((nn, y) => {
                const s = jaccard(identifiers(o.text), identifiers(nn.text));
                if (s >= 0.5) {
                    scored.push([s, x, y]);
                }
            }));
            scored.sort((p, q) => q[0] - p[0] || p[1] - q[1] || p[2] - q[2]);
            for (const [, x, y] of scored) {
                if (usedOld.has(x) || usedNew.has(y)) {
                    continue;
                }
                usedOld.add(x);
                usedNew.add(y);
                out.push({ kind: 'condition_changed', symbol: unit, before: gapOld[x].text, after: gapNew[y].text, oldLine: gapOld[x].line, line: gapNew[y].line });
            }
        }
        gapOld.forEach((o, x) => {
            if (!usedOld.has(x)) {
                out.push({ kind: 'condition_removed', symbol: unit, before: o.text, oldLine: o.line });
            }
        });
        gapNew.forEach((nn, y) => {
            if (!usedNew.has(y)) {
                out.push({ kind: 'condition_added', symbol: unit, after: nn.text, line: nn.line });
            }
        });
        pi = ai + 1;
        pj = aj + 1;
    }
    return out;
}

function diffCalls(unit: string, oldU: BriefingUnit, newU: BriefingUnit): UnitFactChange[] {
    const first = (items: BriefingUnit['calls']) => {
        const m = new Map<string, number>();
        for (const c of items) {
            if (!m.has(c.callee)) {
                m.set(c.callee, c.line);
            }
        }
        return m;
    };
    const o = first(oldU.calls);
    const n = first(newU.calls);
    const out: UnitFactChange[] = [];
    for (const [callee, line] of n) {
        if (!o.has(callee)) {
            out.push({ kind: 'call_added', symbol: unit, after: callee, line });
        }
    }
    for (const [callee, line] of o) {
        if (!n.has(callee)) {
            out.push({ kind: 'call_removed', symbol: unit, before: callee, oldLine: line });
        }
    }
    return out;
}

/** Values, conditions and calls that differ between two versions of one unit (own lines only). */
export function diffUnitFacts(oldU: BriefingUnit, newU: BriefingUnit): UnitFactChange[] {
    return [
        ...diffValues(oldU.values, newU.values),
        ...diffConditions(newU.name, oldU.conditions, newU.conditions),
        ...diffCalls(newU.name, oldU, newU)
    ];
}
