import * as path from 'path';

/**
 * Fixed word rules shared by the `locate` and `existence` answerers (T-022; pre-registered in
 * `eval_data/benchmark_fr/locate_existence_T022_prereg.md` section 1). Deterministic and model-free:
 * the same question always gives the same words, stems and terms.
 */

/** Question scaffolding and words too generic to search for. */
export const QUESTION_STOPWORDS = new Set([
    'a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'from', 'with', 'into', 'onto', 'as', 'via',
    'what', 'which', 'who', 'whom', 'where', 'when', 'why', 'how', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
    'do', 'does', 'did', 'doing', 'done', 'it', 'its', 'that', 'this', 'these', 'those', 'there', 'then', 'than',
    'any', 'anything', 'anywhere', 'something', 'nothing', 'some', 'ever', 'never', 'at', 'all', 'also', 'only',
    'each', 'every', 'way', 'ways', 'can', 'could', 'should', 'would', 'will', 'shall', 'may', 'might', 'must',
    'not', 'no', 'yes', 'we', 'our', 'us', 'you', 'your', 'i', 'me', 'my', 'he', 'she', 'they', 'them', 'their',
    'if', 'else', 'about', 'such', 'like', 'other', 'another', 'whether', 'here', 'please', 'tell', 'show', 'find',
    // generic verbs (pre-registration 1.3 rule 4)
    'use', 'uses', 'used', 'using', 'support', 'supports', 'supported', 'supporting', 'have', 'has', 'had', 'having',
    'handle', 'handles', 'handled', 'handling', 'implement', 'implements', 'implemented', 'implementing',
    'implementation', 'contain', 'contains', 'contained', 'provide', 'provides', 'provided', 'exist', 'exists',
    'existing', 'make', 'makes', 'made', 'work', 'works', 'need', 'needs', 'allow', 'allows', 'include', 'includes',
    'get', 'gets', 'got', 'call', 'calls', 'called', 'reference', 'referenced', 'references', 'mention', 'mentioned',
    'define', 'defines', 'defined', 'declare', 'declares', 'declared', 'declaration', 'definition', 'located',
    'location', 'live', 'lives', 'happen', 'happens',
    // nouns that name the code itself, not a thing in it
    'code', 'codebase', 'project', 'repo', 'repository', 'app', 'application', 'library', 'module', 'modules',
    'package', 'packages', 'dependency', 'dependencies', 'function', 'functions', 'method', 'methods', 'class',
    'classes', 'file', 'files', 'feature', 'features', 'logic', 'thing', 'things', 'part', 'parts', 'place', 'places',
    'setting', 'settings', 'option', 'options', 'constant', 'constants', 'variable', 'variables', 'decorator', 'type',
    'interface', 'anyone', 'everything'
]);

/** Suffixes stripped, longest first; the stem keeps at least 4 characters (pre-registration 1.2 step 4). */
const SUFFIXES: Array<[string, string]> = [
    ['ically', 'ic'], ['ations', ''], ['ation', ''], ['ating', ''], ['ates', ''], ['ated', ''], ['ally', ''],
    ['ings', ''], ['ing', ''], ['ions', ''], ['ion', ''], ['ies', ''], ['ied', ''], ['ers', ''], ['er', ''],
    ['ed', ''], ['es', ''], ['ly', ''], ['s', '']
];

export function stem(word: string): string {
    const w = word.toLowerCase();
    for (const [suffix, replacement] of SUFFIXES) {
        if (w.endsWith(suffix)) {
            const s = w.slice(0, w.length - suffix.length) + replacement;
            if (s.length >= 4) {
                return s;
            }
        }
    }
    return w;
}

/** Words of the workspace folder name ("python-diskcache" -> python, diskcache), lower-case. */
export function workspaceNameWords(workspaceRoot: string | undefined): Set<string> {
    if (!workspaceRoot) {
        return new Set();
    }
    const base = path.basename(path.resolve(workspaceRoot));
    return new Set(base.toLowerCase().split(/[-_.\s]+/).filter(w => w.length > 0));
}

/** `LRUCache` -> lru, cache; `isValidUTF8` -> is, valid, utf8; `EVICTION_POLICY` -> eviction, policy. */
export function identifierParts(name: string): string[] {
    return name
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
        .split(/[^A-Za-z0-9]+/)
        .filter(p => p.length > 0)
        .map(p => p.toLowerCase());
}

function isAlnum(c: string | undefined): boolean {
    return c !== undefined && /[A-Za-z0-9]/.test(c);
}

/**
 * True when position `i` of `text` begins a word or an identifier part: after a non-alphanumeric
 * character, at a lower-to-upper case change, at the last capital of an acronym followed by a lower-case
 * letter (`LRU|Cache`), or after a digit.
 */
export function isPartStart(text: string, i: number): boolean {
    if (i === 0) {
        return true;
    }
    const prev = text[i - 1];
    const cur = text[i];
    if (!isAlnum(prev)) {
        return true;
    }
    if (/[a-z]/.test(prev) && /[A-Z]/.test(cur)) {
        return true;
    }
    if (/[A-Z]/.test(prev) && /[A-Z]/.test(cur) && /[a-z]/.test(text[i + 1] ?? '')) {
        return true;
    }
    return /[0-9]/.test(prev) && /[A-Za-z]/.test(cur);
}

/** Removes control characters (NUL, newlines, escapes) and caps the length: a term reaches git only as text. */
export function sanitizeTerm(text: string, max = 200): string {
    return text.replace(/[\u0000-\u001f\u007f]+/g, '').trim().slice(0, max);
}

/** An identifier that can only be code: dotted, snake_case, camelCase or written with `()`. */
export function isStronglyCodeShaped(token: string): boolean {
    return token.includes('.') || token.endsWith('()') || /_/.test(token) || /[a-z][A-Z]/.test(token);
}

/** Two or more capitalised humps (`FanoutCache`, `FlaskyStyle`). */
export function isMultiHump(token: string): boolean {
    return /^[A-Z][a-z0-9]+[A-Z]/.test(token);
}

export const UPPER_SNAKE = /^[A-Z][A-Z0-9]*_[A-Z0-9_]+$/;
