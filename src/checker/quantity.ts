/**
 * Compares a number that has a unit ("30 seconds") with a number in the code (`TIMEOUT_MS = 30000`).
 * The one implementation for the chat answer gate and `check_claims` (T-031, ledger #175; the rules
 * and their reasons are in `docs/design/UNIT_AWARE_GATE.md`).
 *
 * `equal` needs an exact conversion AND a code name that states its unit. A name that only suggests
 * the kind of quantity (`CLOSE_TIMEOUT`) never gives more than `unit_open`.
 */

type Kind = 'time' | 'size' | 'percent';

/** `factors` are whole multiples of the kind's base unit (ns, byte, 1/100). Two entries: decimal and binary reading. */
export interface Unit { kind: Kind; factors: bigint[]; label: string }

export type QuantityComparison =
    | { verdict: 'equal' }
    /** `explicit`: the code's name states its unit. Otherwise no usual unit makes the two equal. */
    | { verdict: 'different'; explicit: boolean }
    /** Equal only if `condition` holds, and the code does not say so. */
    | { verdict: 'unit_open'; condition: string }
    | { verdict: 'not_compared' };

const time = (ns: bigint, label: string): Unit => ({ kind: 'time', factors: [ns], label });
const exactSize = (bytes: bigint, label: string): Unit => ({ kind: 'size', factors: [bytes], label });
const looseSize = (power: bigint, label: string): Unit => ({ kind: 'size', factors: [1000n ** power, 1024n ** power], label });

const NS = time(1n, 'nanoseconds'), US = time(1000n, 'microseconds'), MS = time(1_000_000n, 'milliseconds'), S = time(1_000_000_000n, 'seconds');
const MIN = time(60n * S.factors[0], 'minutes'), HOUR = time(3600n * S.factors[0], 'hours'), DAY = time(86400n * S.factors[0], 'days');
const BYTE = exactSize(1n, 'bytes'), KB = looseSize(1n, 'KB'), MB = looseSize(2n, 'MB'), GB = looseSize(3n, 'GB'), TB = looseSize(4n, 'TB');
const PERCENT: Unit = { kind: 'percent', factors: [1n], label: 'percent' }, FRACTION: Unit = { kind: 'percent', factors: [100n], label: 'fractions of 1' };

/** Plural or abbreviated unit words that are read the same in prose and as the last word of a name. */
const SHARED: Array<[string, Unit]> = [
    ['nanoseconds', NS], ['nanos', NS], ['nsec', NS], ['microseconds', US], ['micros', US], ['usec', US], ['milliseconds', MS], ['millis', MS], ['msec', MS], ['msecs', MS], ['ms', MS],
    ['seconds', S], ['secs', S], ['sec', S], ['s', S], ['minutes', MIN], ['mins', MIN], ['hours', HOUR], ['hrs', HOUR], ['days', DAY],
    ['bytes', BYTE], ['kb', KB], ['mb', MB], ['gb', GB], ['tb', TB], ['kib', exactSize(1024n, 'KiB')], ['mib', exactSize(1024n ** 2n, 'MiB')], ['gib', exactSize(1024n ** 3n, 'GiB')],
    ['percent', PERCENT]
];
const NAME_UNITS = new Map<string, Unit>([...SHARED, ['pct', PERCENT], ['percentage', PERCENT]]);
/** Prose only: in a name, `second` is often a date part, `min` a minimum, `ns` a namespace, `us` a country. */
const TEXT_UNITS = new Map<string, Unit>([...SHARED, ['%', PERCENT], ['ns', NS], ['nanosecond', NS], ['us', US], ['µs', US], ['μs', US], ['microsecond', US], ['millisecond', MS],
    ['second', S], ['minute', MIN], ['min', MIN], ['hour', HOUR], ['hr', HOUR], ['h', HOUR], ['day', DAY], ['byte', BYTE]]);

/** Words that suggest the kind of quantity a name holds, never its unit. */
const KIND_HINTS: Record<Kind, Set<string>> = {
    time: new Set(['timeout', 'delay', 'interval', 'ttl', 'duration', 'expire', 'expires', 'expiry', 'expiration', 'wait', 'sleep', 'period', 'age', 'backoff', 'latency', 'deadline', 'every', 'lifetime', 'elapsed', 'time']),
    size: new Set(['size', 'payload', 'length', 'buffer', 'memory', 'capacity', 'limit', 'chunk']),
    percent: new Set(['threshold', 'ratio', 'rate', 'fraction', 'confidence', 'probability'])
};
/** What a number under a name without a unit usually counts. */
const USUAL_UNITS: Record<Kind, Unit[]> = { time: [MS, S], size: [BYTE], percent: [FRACTION, PERCENT] };

/** The unit a word means in prose; undefined for anything else, `Kb` and `Mb` (bits) included. */
export function unitFromWord(word: string): Unit | undefined {
    return /^[KMGT]b$/.test(word) ? undefined : TEXT_UNITS.get(word.toLowerCase());
}

/** The unit directly after a number: `text` starts where the number ends ("30 seconds", "`30` ms", "30-second", "30%"). */
export function unitAfterNumber(text: string): Unit | undefined {
    const m = /^`?[ \t-]?(%|[A-Za-zµμ]+(?![\w]))/.exec(text);
    return m ? unitFromWord(m[1]) : undefined;
}

function nameWords(name: string): string[] {
    const last = name.split('.').pop() ?? name;
    return last.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).filter(Boolean).map(w => w.toLowerCase());
}

/** The unit a name states: its last word, and the only unit word in it. `MS_PER_DAY` is a rate. */
export function unitFromName(name: string): Unit | undefined {
    const words = nameWords(name);
    const unit = NAME_UNITS.get(words[words.length - 1] ?? '');
    return unit && !words.includes('per') && words.filter(w => NAME_UNITS.has(w)).length === 1 ? unit : undefined;
}

/** `text` as digits times a power of ten, so that nothing is rounded. */
function decimal(text: string): { digits: bigint; exponent: number } | undefined {
    const m = /^([-+]?)(\d+)(?:\.(\d+))?(?:[eE]([-+]?\d{1,3}))?$/.exec(text.trim());
    if (!m) {
        return undefined;
    }
    const fraction = m[3] ?? '';
    return { digits: BigInt(`${m[2]}${fraction}`) * (m[1] === '-' ? -1n : 1n), exponent: Number(m[4] ?? 0) - fraction.length };
}

function sameAmount(a: string, fa: bigint, b: string, fb: bigint): boolean {
    const x = decimal(a), y = decimal(b);
    if (!x || !y) {
        return false;
    }
    const low = Math.min(x.exponent, y.exponent);
    return x.digits * fa * 10n ** BigInt(x.exponent - low) === y.digits * fb * 10n ** BigInt(y.exponent - low);
}

/** Which readings (decimal, binary) make the two equal. One entry when neither unit is ambiguous. */
function readings(claimed: string, claimUnit: Unit, written: string, codeUnit: Unit): boolean[] {
    const n = Math.max(claimUnit.factors.length, codeUnit.factors.length);
    return Array.from({ length: n }, (_, i) => sameAmount(claimed, claimUnit.factors[i] ?? claimUnit.factors[0], written, codeUnit.factors[i] ?? codeUnit.factors[0]));
}

function prefixCondition(claimUnit: Unit, codeUnit: Unit, equal: boolean[]): string[] {
    const loose = claimUnit.factors.length > 1 ? claimUnit : codeUnit;
    return equal.every(Boolean) ? [] : [`${loose.label} means ${loose.factors[equal.indexOf(true)]} bytes`];
}

/** `claimed` and `written` are plain decimal numbers; `name` is the constant, property or variable the code sets. */
export function compareQuantity(claimed: string, claimUnit: Unit, written: string, name: string): QuantityComparison {
    if (!decimal(claimed) || !decimal(written)) {
        return { verdict: 'not_compared' };
    }
    const stated = unitFromName(name);
    if (stated) {
        if (stated.kind !== claimUnit.kind) {
            return { verdict: 'not_compared' };
        }
        const equal = readings(claimed, claimUnit, written, stated);
        if (equal.every(Boolean)) {
            return { verdict: 'equal' };
        }
        return equal.some(Boolean) ? { verdict: 'unit_open', condition: prefixCondition(claimUnit, stated, equal).join('') } : { verdict: 'different', explicit: true };
    }
    if (!nameWords(name).some(w => KIND_HINTS[claimUnit.kind].has(w))) {
        return { verdict: 'not_compared' };
    }
    for (const unit of USUAL_UNITS[claimUnit.kind]) {
        const equal = readings(claimed, claimUnit, written, unit);
        if (equal.some(Boolean)) {
            return { verdict: 'unit_open', condition: [`the code counts in ${unit.label}`, ...prefixCondition(claimUnit, unit, equal)].join(' and ') };
        }
    }
    return { verdict: 'different', explicit: false };
}
