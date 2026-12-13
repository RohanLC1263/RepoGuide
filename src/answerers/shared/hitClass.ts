/**
 * Where a text hit sits (T-022; pre-registration 1.3): product code, or one of the areas that are
 * searched but never counted as "found in the code" (tests, examples and benchmarks, docs, other
 * file types, vendored or generated files, comments and docstrings, git-ignored files).
 */

export type HitClass = 'code' | 'comment' | 'test' | 'examples' | 'docs' | 'config' | 'vendored' | 'ignored';

export const HIT_CLASS_LABELS: Record<HitClass, string> = {
    code: 'code',
    comment: 'comment or docstring',
    test: 'test',
    examples: 'example or benchmark',
    docs: 'documentation',
    config: 'other file type',
    vendored: 'vendored or generated',
    ignored: 'git-ignored'
};

const SOURCE_EXTENSIONS = new Set([
    'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts', 'py', 'pyi', 'java', 'go', 'rs', 'c', 'h', 'cc', 'cpp', 'cxx',
    'hpp', 'hh', 'cs', 'rb', 'php', 'swift', 'kt', 'kts', 'scala'
]);
const DOC_EXTENSIONS = new Set(['md', 'markdown', 'rst', 'txt', 'adoc']);

function extOf(file: string): string {
    const base = file.split('/').pop() ?? file;
    const i = base.lastIndexOf('.');
    return i > 0 ? base.slice(i + 1).toLowerCase() : '';
}

export function isSourceFile(file: string): boolean {
    return SOURCE_EXTENSIONS.has(extOf(file));
}

/** The class of a repo-relative path (forward slashes). Line-level comment detection is separate. */
export function classifyPath(file: string): Exclude<HitClass, 'comment' | 'ignored'> {
    const p = file.replace(/\\/g, '/');
    const segments = p.toLowerCase().split('/');
    const dirs = segments.slice(0, -1);
    const base = segments[segments.length - 1];
    if (dirs.some(d => d === 'node_modules' || d === 'vendor' || d === 'vendors' || d === 'third_party' || d === 'third-party' || d === 'dist' || d === 'build')
        || base.endsWith('.min.js')) {
        return 'vendored';
    }
    if (dirs.some(d => d === 'test' || d === 'tests' || d === '__tests__' || d === 'spec' || d === 'specs')
        || /^test_.*\.py$/.test(base) || /_test\.[a-z]+$/.test(base) || /\.(test|spec)\.[a-z]+$/.test(base) || base === 'conftest.py') {
        return 'test';
    }
    if (dirs.some(d => d === 'example' || d === 'examples' || d === 'bench' || d === 'benchmark' || d === 'benchmarks')) {
        return 'examples';
    }
    if (dirs.some(d => d === 'doc' || d === 'docs' || d === 'documentation') || DOC_EXTENSIONS.has(extOf(p))) {
        return 'docs';
    }
    return isSourceFile(p) ? 'code' : 'config';
}

type Region = [number, number];

const HASH_COMMENT = new Set(['py', 'pyi', 'rb']);

/**
 * Offsets of comments and docstrings in a source file. A small lexer: strings are skipped so a
 * `#` or `//` inside a string is not a comment; Python triple-quoted strings that open as a
 * statement on their own line are docstrings. Approximate for JS regex literals, which it reads as
 * code.
 */
export function commentRegions(content: string, file: string): Region[] {
    const ext = extOf(file);
    const hash = HASH_COMMENT.has(ext);
    const python = ext === 'py' || ext === 'pyi';
    const regions: Region[] = [];
    let i = 0;
    const n = content.length;
    while (i < n) {
        const c = content[i];
        if (hash && c === '#') {
            const end = content.indexOf('\n', i);
            regions.push([i, end < 0 ? n : end]);
            i = end < 0 ? n : end;
            continue;
        }
        if (!hash && c === '/' && content[i + 1] === '/') {
            const end = content.indexOf('\n', i);
            regions.push([i, end < 0 ? n : end]);
            i = end < 0 ? n : end;
            continue;
        }
        if (!hash && c === '/' && content[i + 1] === '*') {
            const end = content.indexOf('*/', i + 2);
            const stop = end < 0 ? n : end + 2;
            regions.push([i, stop]);
            i = stop;
            continue;
        }
        if (python && (content.startsWith('"""', i) || content.startsWith("'''", i))) {
            const q = content.slice(i, i + 3);
            const end = content.indexOf(q, i + 3);
            const stop = end < 0 ? n : end + 3;
            const lineStart = content.lastIndexOf('\n', i - 1) + 1;
            if (/^\s*[rRbBuUfF]{0,2}$/.test(content.slice(lineStart, i))) {
                regions.push([i, stop]);
            }
            i = stop;
            continue;
        }
        if (c === '"' || c === "'" || (!hash && c === '`')) {
            let j = i + 1;
            while (j < n && content[j] !== c) {
                if (content[j] === '\\') {
                    j++;
                } else if (content[j] === '\n' && c !== '`') {
                    break;
                }
                j++;
            }
            i = j + 1;
            continue;
        }
        i++;
    }
    return regions;
}

/** Line start offsets (index 0 is line 1). */
export function lineStarts(content: string): number[] {
    const starts = [0];
    for (let i = 0; i < content.length; i++) {
        if (content[i] === '\n') {
            starts.push(i + 1);
        }
    }
    return starts;
}

export function inRegions(regions: Region[], offset: number): boolean {
    let lo = 0;
    let hi = regions.length - 1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const [s, e] = regions[mid];
        if (offset < s) {
            hi = mid - 1;
        } else if (offset >= e) {
            lo = mid + 1;
        } else {
            return true;
        }
    }
    return false;
}
