/**
 * Shared call-target policy for the two call graphs: the program graph
 * (`programGraphBuilder.ts`, from logical units and facts) and `call_graph_v1`
 * (`comprehension/callGraph/edgeResolver.ts`, from tree-sitter file structures).
 *
 * Ledger #52/#93/#94: both graphs used to pick a call's target by bare name, ignoring the
 * receiver -- the program graph linked every call to up to 3 same-name definitions, and
 * `call_graph_v1` resolved `this._sender.send()` to the enclosing class's own `send`. The rule
 * now is the #52 principle: when the receiver does not decide the target, the call is
 * UNRESOLVED (or dropped, when it provably reaches no repo definition) -- never guessed.
 *
 * This module only parses callee text and holds the language tables. Each graph applies the
 * policy with the data it has (the program graph also knows field and local-variable types
 * from instantiation facts; `call_graph_v1` does not).
 */

/**
 * How the callee text names its receiver.
 * - `none`        bare name: `foo(...)`
 * - `self`        `self.m` / `this.m` / `cls.m`
 * - `super`       `super().m` (Python), `super.m` (JS); `name` is '' for a JS `super(...)` constructor call
 * - `self_field`  `self.f.m` / `this.f.m` -- the target depends on the type of field `f`
 * - `identifier`  `X.m` -- X is a class, a module binding, a typed variable, or unknown
 * - `expression`  anything longer or computed: `a.b.m`, `table[k].m`, `foo().m`
 */
export type ReceiverKind = 'none' | 'self' | 'super' | 'self_field' | 'identifier' | 'expression';

export interface ParsedCallee {
    kind: ReceiverKind;
    /** The called name: the last segment. */
    name: string;
    /** `identifier` receiver name, or the leading identifier of an `expression` receiver. */
    root?: string;
    /** `self_field` field name. */
    field?: string;
}

const IDENT = '[A-Za-z_$][\\w$]*';
const BARE = new RegExp(`^${IDENT}$`);
const DOTTED = new RegExp(`^${IDENT}(?:\\.${IDENT})+$`);
const PY_SUPER = new RegExp(`^super\\s*\\([^)]*\\)\\.(${IDENT})$`);
const JS_SUPER = new RegExp(`^super\\.(${IDENT})$`);
const TRAILING_NAME = new RegExp(`\\.(${IDENT})$`);
const LEADING_IDENT = new RegExp(`^(${IDENT})`);
const SELF_NAMES = new Set(['self', 'this', 'cls']);

/** Parses callee text as written at the call site. Returns null when no callee name can be read. */
export function parseCallee(calleeText: string): ParsedCallee | null {
    const text = calleeText.trim().replace(/\s+/g, '');
    if (text.length === 0) {
        return null;
    }
    if (BARE.test(text)) {
        return text === 'super' ? { kind: 'super', name: '' } : { kind: 'none', name: text };
    }
    const superCall = PY_SUPER.exec(text) ?? JS_SUPER.exec(text);
    if (superCall) {
        return { kind: 'super', name: superCall[1] };
    }
    if (DOTTED.test(text)) {
        const segments = text.split('.');
        const root = segments[0];
        const name = segments[segments.length - 1];
        if (SELF_NAMES.has(root)) {
            if (segments.length === 2) {
                return { kind: 'self', name };
            }
            if (segments.length === 3) {
                return { kind: 'self_field', name, field: segments[1] };
            }
            return { kind: 'expression', name, root };
        }
        return segments.length === 2
            ? { kind: 'identifier', name, root }
            : { kind: 'expression', name, root };
    }
    const trailing = TRAILING_NAME.exec(text);
    if (!trailing) {
        return null; // `foo()()`, `this[kRun]()`, `(a || b)()`: no name to resolve
    }
    return { kind: 'expression', name: trailing[1], root: LEADING_IDENT.exec(text)?.[1] };
}

export function isSelfName(name: string | undefined): boolean {
    return name !== undefined && SELF_NAMES.has(name);
}

const JS_LIKE = new Set(['javascript', 'typescript', 'javascriptreact', 'typescriptreact']);

function isJsLike(language: string): boolean {
    return JS_LIKE.has(language);
}

/** Languages where a bare call inside a method can reach a method of the enclosing class. */
const IMPLICIT_THIS_LANGUAGES = new Set(['cpp', 'c', 'java', 'csharp', 'kotlin', 'swift', 'ruby']);

export function hasImplicitThis(language: string): boolean {
    return IMPLICIT_THIS_LANGUAGES.has(language);
}

const PY_BUILTIN_EXCEPTIONS = [
    'BaseException', 'Exception', 'ArithmeticError', 'AssertionError', 'AttributeError',
    'BlockingIOError', 'BrokenPipeError', 'ConnectionError', 'EOFError', 'FileExistsError',
    'FileNotFoundError', 'ImportError', 'IndexError', 'IOError', 'KeyError', 'KeyboardInterrupt',
    'LookupError', 'MemoryError', 'ModuleNotFoundError', 'NameError', 'NotImplementedError',
    'OSError', 'OverflowError', 'PermissionError', 'RecursionError', 'RuntimeError',
    'StopAsyncIteration', 'StopIteration', 'SyntaxError', 'SystemExit', 'TimeoutError',
    'TypeError', 'UnicodeDecodeError', 'UnicodeEncodeError', 'ValueError', 'ZeroDivisionError',
    'Warning', 'UserWarning', 'DeprecationWarning', 'RuntimeWarning', 'FutureWarning'
];

const PY_BUILTIN_CALLABLES = new Set([
    'abs', 'all', 'any', 'ascii', 'bin', 'bool', 'breakpoint', 'bytearray', 'bytes', 'callable',
    'chr', 'classmethod', 'compile', 'complex', 'delattr', 'dict', 'dir', 'divmod', 'enumerate',
    'eval', 'exec', 'filter', 'float', 'format', 'frozenset', 'getattr', 'globals', 'hasattr',
    'hash', 'help', 'hex', 'id', 'input', 'int', 'isinstance', 'issubclass', 'iter', 'len',
    'list', 'locals', 'map', 'max', 'memoryview', 'min', 'next', 'object', 'oct', 'open', 'ord',
    'pow', 'print', 'property', 'range', 'repr', 'reversed', 'round', 'set', 'setattr', 'slice',
    'sorted', 'staticmethod', 'str', 'sum', 'super', 'tuple', 'type', 'vars', 'zip',
    ...PY_BUILTIN_EXCEPTIONS
]);

const JS_BUILTIN_CALLABLES = new Set([
    'AbortController', 'AggregateError', 'Array', 'ArrayBuffer', 'BigInt', 'BigInt64Array',
    'BigUint64Array', 'Blob', 'Boolean', 'Buffer', 'DataView', 'Date', 'Error', 'EvalError',
    'Float32Array', 'Float64Array', 'FormData', 'Function', 'Headers', 'Int16Array', 'Int32Array',
    'Int8Array', 'Map', 'Number', 'Object', 'Promise', 'Proxy', 'RangeError', 'ReferenceError',
    'RegExp', 'Request', 'Response', 'Set', 'SharedArrayBuffer', 'String', 'Symbol', 'SyntaxError',
    'TextDecoder', 'TextEncoder', 'TypeError', 'URIError', 'URL', 'URLSearchParams', 'Uint16Array',
    'Uint32Array', 'Uint8Array', 'Uint8ClampedArray', 'WeakMap', 'WeakRef', 'WeakSet',
    'atob', 'btoa', 'clearImmediate', 'clearInterval', 'clearTimeout', 'decodeURI',
    'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'fetch', 'isFinite', 'isNaN',
    'parseFloat', 'parseInt', 'queueMicrotask', 'require', 'setImmediate', 'setInterval',
    'setTimeout', 'structuredClone'
]);

/**
 * A bare call to a language builtin (`len`, `print`, `new Error`, `new Set`). Such a call never
 * targets a repo definition unless one of that exact name is in scope (same file or imported),
 * which the resolvers check first.
 */
export function isBuiltinCallable(language: string, name: string): boolean {
    if (language === 'python') {
        return PY_BUILTIN_CALLABLES.has(name);
    }
    if (isJsLike(language)) {
        return JS_BUILTIN_CALLABLES.has(name);
    }
    return false;
}

const JS_GLOBAL_RECEIVERS = new Set([
    'Array', 'Atomics', 'BigInt', 'Buffer', 'Date', 'Intl', 'JSON', 'Math', 'Number', 'Object',
    'Promise', 'Reflect', 'String', 'Symbol', 'console', 'crypto', 'document', 'globalThis',
    'module', 'exports', 'navigator', 'performance', 'process', 'window'
]);
const PY_GLOBAL_RECEIVERS = new Set(['bytes', 'dict', 'float', 'int', 'list', 'object', 'set', 'str', 'tuple', 'type']);

/** A receiver root that is a language global (`Buffer.concat`, `JSON.parse`, `str.join`). */
export function isBuiltinReceiver(language: string, root: string): boolean {
    if (language === 'python') {
        return PY_GLOBAL_RECEIVERS.has(root);
    }
    if (isJsLike(language)) {
        return JS_GLOBAL_RECEIVERS.has(root);
    }
    return false;
}

const PY_COMMON_METHODS = new Set([
    'acquire', 'add', 'append', 'clear', 'close', 'commit', 'connect', 'copy', 'count', 'cursor',
    'decode', 'difference', 'discard', 'encode', 'endswith', 'execute', 'executemany', 'exists',
    'extend', 'fetchall', 'fetchmany', 'fetchone', 'fileno', 'find', 'flush', 'format', 'get',
    'get_nowait', 'group', 'index', 'insert', 'intersection', 'isoformat', 'items', 'join', 'keys',
    'lower', 'lstrip', 'match', 'mkdir', 'notify', 'notify_all', 'open', 'pop', 'popitem', 'put',
    'put_nowait', 'read', 'readline', 'readlines', 'recv', 'release', 'remove', 'rename', 'replace',
    'reverse', 'rollback', 'rsplit', 'rstrip', 'run', 'search', 'seek', 'send', 'setdefault', 'sort',
    'split', 'start', 'startswith', 'strip', 'sub', 'tell', 'timestamp', 'total_seconds', 'union',
    'unlink', 'update', 'upper', 'values', 'wait', 'write', 'writelines'
]);

const JS_COMMON_METHODS = new Set([
    'add', 'addListener', 'address', 'apply', 'bind', 'call', 'catch', 'charCodeAt', 'clear',
    'close', 'concat', 'cork', 'delete', 'destroy', 'digest', 'emit', 'end', 'endsWith', 'entries',
    'every', 'exec', 'fill', 'filter', 'finally', 'find', 'findIndex', 'forEach', 'get', 'has',
    'includes', 'indexOf', 'join', 'keys', 'listen', 'listenerCount', 'listeners', 'map', 'match',
    'off', 'on', 'once', 'padEnd', 'padStart', 'pause', 'pipe', 'pop', 'push', 'read', 'reduce',
    'ref', 'removeAllListeners', 'removeListener', 'replace', 'resume', 'reverse', 'send', 'set',
    'setKeepAlive', 'setNoDelay', 'setTimeout', 'shift', 'slice', 'some', 'sort', 'splice', 'split',
    'startsWith', 'subarray', 'test', 'then', 'toLowerCase', 'toString', 'toUpperCase', 'trim',
    'uncork', 'unpipe', 'unref', 'unshift', 'update', 'valueOf', 'values', 'write'
]);

/**
 * A method name that builtin/stdlib types also have (`dict.get`, `list.append`, `socket.end`,
 * `server.close`). On an untyped receiver such a call is not attributed to the one repo method of
 * that name -- the receiver is at least as likely to be a builtin object.
 */
export function isCommonBuiltinMethodName(language: string, name: string): boolean {
    if (language === 'python') {
        return PY_COMMON_METHODS.has(name);
    }
    if (isJsLike(language)) {
        return JS_COMMON_METHODS.has(name);
    }
    return false;
}

/** Values whose assignment says nothing about a field's type (`this._sender = null`). */
export function isNullishLiteral(text: string): boolean {
    return /^(null|undefined|None|void 0)$/.test(text.trim());
}

/**
 * Local names bound by one import statement, with the module specifier they come from.
 * Python `import a.b as c` / `from m import x, y as z`; ES `import X, { a, b as c } from 'm'`,
 * `import * as X from 'm'`; CommonJS `const X = require('m')`, `const { a, b: c } = require('m')`.
 */
export function parseImportBindings(text: string): { specifier: string; names: string[]; statement: string }[] {
    const out: { specifier: string; names: string[]; statement: string }[] = [];
    const pyFrom = /^\s*from\s+(\.*[\w.]*)\s+import\s+\(?([^)\n#]+)\)?/m.exec(text);
    if (pyFrom) {
        const names = pyFrom[2].split(',')
            .map(n => n.trim())
            .filter(n => n.length > 0 && n !== '*')
            .map(n => n.split(/\s+as\s+/).pop()!.trim());
        out.push({ specifier: pyFrom[1], names, statement: pyFrom[0] });
        return out;
    }
    const pyImport = /^\s*import\s+([\w.]+(?:\s+as\s+\w+)?(?:\s*,\s*[\w.]+(?:\s+as\s+\w+)?)*)\s*$/m.exec(text);
    if (pyImport && !/['"]/.test(pyImport[0])) {
        for (const part of pyImport[1].split(',')) {
            const [mod, alias] = part.trim().split(/\s+as\s+/);
            out.push({ specifier: mod.trim(), names: [alias ? alias.trim() : mod.trim().split('.')[0]], statement: `import ${mod.trim()}` });
        }
        return out;
    }
    const esImport = /^\s*import\s+([\s\S]+?)\s+from\s+['"]([^'"]+)['"]/m.exec(text);
    if (esImport) {
        out.push({ specifier: esImport[2], names: bindingNames(esImport[1]), statement: `import x from '${esImport[2]}'` });
        return out;
    }
    const requireRe = /(?:const|let|var)\s+([\s\S]+?)\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g;
    let match: RegExpExecArray | null;
    while ((match = requireRe.exec(text)) !== null) {
        out.push({ specifier: match[2], names: bindingNames(match[1]), statement: `require('${match[2]}')` });
    }
    return out;
}

/** Names bound by an import clause or a destructuring pattern; `{ a, b: c, D: { e } }` binds a, c, e. */
function bindingNames(pattern: string): string[] {
    const cleaned = pattern.replace(/\*\s+as\s+/g, '');
    const names: string[] = [];
    const token = new RegExp(`(${IDENT})\\s*(:|\\bas\\b)?`, 'g');
    let match: RegExpExecArray | null;
    while ((match = token.exec(cleaned)) !== null) {
        if (match[2] === undefined && match[1] !== 'as' && match[1] !== 'type') {
            names.push(match[1]);
        }
    }
    return names;
}

/** True for a relative module specifier (`./x`, `../x`, `.core`), which can only be a repo file. */
export function isRelativeSpecifier(specifier: string): boolean {
    return specifier.startsWith('.');
}

/** Base class names from a class header: Python `class X(A, mod.B, Generic[T]):`, JS `class X extends A`. */
export function parseClassBases(classSource: string): string[] {
    const py = /^\s*class\s+[A-Za-z_]\w*\s*(?:\(([^)]*)\))?\s*:/m.exec(classSource);
    if (py) {
        return (py[1] ?? '')
            .replace(/\[[^\]]*\]/g, '')
            .split(',')
            .map(b => b.trim())
            .filter(b => /^[A-Za-z_][\w.]*$/.test(b) && b !== 'object');
    }
    const js = /\bclass\s+[A-Za-z_$][\w$]*\s+extends\s+([A-Za-z_$][\w$.]*)/.exec(classSource);
    return js ? [js[1]] : [];
}
