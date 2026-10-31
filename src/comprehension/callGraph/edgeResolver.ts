import * as path from 'path';
import {
    FileStructure,
    FunctionCall,
    FunctionEdge,
    FunctionNode
} from '../types';
import {
    hasImplicitThis,
    isBuiltinCallable,
    isBuiltinReceiver,
    isCommonBuiltinMethodName,
    isRelativeSpecifier,
    isSelfName,
    parseCallee
} from '../../graph/callTargetRules';

/**
 * Resolves `call_graph_v1` edges. Receiver-aware (ledger #94, shared policy in
 * `graph/callTargetRules.ts`): a call resolves only when its receiver decides the target.
 *
 * Replaced (2026-10-31): resolution by the stripped last name through same-file, import and
 * global lookups regardless of the receiver, plus a `self.<obj>.<method>` heuristic that matched
 * `<obj>` against file names. That resolved `this._sender.send()` to the enclosing
 * `WebSocket.send` (a self-loop) and stated it with `isResolved: true`; `'_disk'.split('_')[0]`
 * is '', which every file name "includes". `call_graph_v1` has no field types, so a
 * `this.<field>.<method>()` call is now always unresolved.
 */
export function resolveEdges(
    nodes: Record<string, FunctionNode>,
    fileStructures: FileStructure[]
): { edges: FunctionEdge[]; unresolvedCalls: FunctionCall[] } {
    const index = buildIndex(nodes, fileStructures);
    const edges: FunctionEdge[] = [];
    const unresolvedCalls: FunctionCall[] = [];

    for (const file of fileStructures) {
        const normalizedFilePath = path.normalize(file.filePath);

        for (const fn of file.functions) {
            const caller = nodes[buildNodeId(normalizedFilePath, fn.name)];
            if (!caller) {
                continue;
            }
            resolveEdgesForCaller(caller, fn.calls, file, index, edges, unresolvedCalls);
        }

        for (const cls of file.classes) {
            for (const method of cls.methods) {
                const caller = nodes[buildNodeId(normalizedFilePath, method.name, cls.name)];
                if (!caller) {
                    continue;
                }
                resolveEdgesForCaller(caller, method.calls, file, index, edges, unresolvedCalls);
            }
        }
    }

    return {
        edges,
        unresolvedCalls
    };
}

interface ClassEntry {
    nodeId: string;
    name: string;
    filePath: string;
    extendsName: string | null;
}

interface ImportBinding {
    /** Normalized absolute path of the module, or null for an external (package/stdlib) import. */
    filePath: string | null;
}

interface ResolverIndex {
    /** functionName (exact case) -> nodes: functions, methods and class nodes */
    byName: Map<string, FunctionNode[]>;
    classIds: Set<string>;
    classesByName: Map<string, ClassEntry[]>;
    /** normalized file path -> imported local name -> binding */
    importsByFile: Map<string, Map<string, ImportBinding>>;
    languageByFile: Map<string, string>;
    /** function node id -> line span of the function it is nested in (only for nested functions) */
    enclosingSpan: Map<string, { start: number; end: number }>;
}

function buildIndex(nodes: Record<string, FunctionNode>, fileStructures: FileStructure[]): ResolverIndex {
    const byName = new Map<string, FunctionNode[]>();
    for (const node of Object.values(nodes)) {
        const list = byName.get(node.functionName) ?? [];
        list.push(node);
        byName.set(node.functionName, list);
    }

    const classIds = new Set<string>();
    const classesByName = new Map<string, ClassEntry[]>();
    const importsByFile = new Map<string, Map<string, ImportBinding>>();
    const languageByFile = new Map<string, string>();
    for (const file of fileStructures) {
        const filePath = path.normalize(file.filePath);
        languageByFile.set(filePath, file.language);
        for (const cls of file.classes) {
            const nodeId = buildNodeId(filePath, cls.name);
            classIds.add(nodeId);
            const list = classesByName.get(cls.name) ?? [];
            list.push({ nodeId, name: cls.name, filePath, extendsName: cls.extendsName ?? null });
            classesByName.set(cls.name, list);
        }
        const bindings = new Map<string, ImportBinding>();
        for (const imported of file.imports) {
            const resolvedPath = imported.resolvedPath ? path.normalize(imported.resolvedPath) : null;
            if (!resolvedPath && isRelativeSpecifier(imported.source)) {
                continue; // a relative import that did not resolve: unknown, not external
            }
            for (const name of imported.importedNames) {
                bindings.set(name, { filePath: resolvedPath });
            }
        }
        importsByFile.set(filePath, bindings);
    }
    return { byName, classIds, classesByName, importsByFile, languageByFile, enclosingSpan: buildEnclosingSpans(nodes) };
}

function resolveEdgesForCaller(
    caller: FunctionNode,
    calls: FunctionCall[],
    file: FileStructure,
    index: ResolverIndex,
    edges: FunctionEdge[],
    unresolvedCalls: FunctionCall[]
): void {
    for (const call of calls) {
        const target = resolveCall(call, caller, file, index);
        if (!target) {
            unresolvedCalls.push(call);
            continue;
        }
        edges.push({
            from: caller.id,
            to: target,
            callLine: call.line,
            callExpression: call.callee,
            isResolved: true
        });
    }
}

/** The target node id, or null when the call is unresolved or reaches no repo definition. */
function resolveCall(call: FunctionCall, caller: FunctionNode, file: FileStructure, index: ResolverIndex): string | null {
    const parsed = parseCallee(call.fullExpression ?? call.callee);
    if (!parsed || parsed.name.length === 0) {
        return null;
    }
    const candidates = index.byName.get(parsed.name) ?? [];
    if (candidates.length === 0) {
        return null;
    }
    const filePath = path.normalize(file.filePath);
    const language = file.language;

    switch (parsed.kind) {
        case 'none':
            return resolveBareName(parsed.name, candidates, caller, filePath, call.line, language, call.isConstructor === true, index);
        case 'self':
            return caller.className ? findMethod(caller.className, caller.filePath, parsed.name, index, 0) : null;
        case 'super': {
            const own = caller.className ? findClass(caller.className, caller.filePath, index) : null;
            const base = own?.extendsName ? findClass(own.extendsName, own.filePath, index) : null;
            return base && parsed.name ? findMethod(base.name, base.filePath, parsed.name, index, 0) : null;
        }
        case 'self_field':
            return null; // no field-type information in this graph
        case 'identifier': {
            const receiver = parsed.root!;
            const binding = index.importsByFile.get(filePath)?.get(receiver);
            if (binding) {
                if (!binding.filePath) {
                    return null; // an external module or package
                }
                const importedClass = (index.classesByName.get(receiver) ?? []).find(c => c.filePath === binding.filePath);
                if (importedClass) {
                    return findMethod(importedClass.name, importedClass.filePath, parsed.name, index, 0);
                }
                const members = candidates.filter(n => !n.className && path.normalize(n.filePath) === binding.filePath);
                return members.length === 1 ? members[0].id : null;
            }
            const cls = findClass(receiver, filePath, index);
            if (cls) {
                return findMethod(cls.name, cls.filePath, parsed.name, index, 0);
            }
            if (isBuiltinReceiver(language, receiver)) {
                return null;
            }
            return resolveUnknownReceiver(parsed.name, candidates, language);
        }
        case 'expression': {
            const root = parsed.root;
            if (root && (isSelfName(root) || isBuiltinReceiver(language, root)
                || index.importsByFile.get(filePath)?.get(root)?.filePath === null)) {
                return null;
            }
            return resolveUnknownReceiver(parsed.name, candidates, language);
        }
    }
}

function resolveBareName(
    name: string,
    candidates: FunctionNode[],
    caller: FunctionNode,
    filePath: string,
    line: number,
    language: string,
    isConstructor: boolean,
    index: ResolverIndex
): string | null {
    if (!isConstructor && hasImplicitThis(language) && caller.className) {
        const method = findMethod(caller.className, caller.filePath, name, index, 0);
        if (method) {
            return method;
        }
    }
    // In Python and JS a bare name is a lexical binding: never a class member, and a function
    // nested in another function only from inside that function.
    const pool = candidates.filter(n => {
        if (n.className) {
            return false;
        }
        const span = index.enclosingSpan.get(n.id);
        return !span || (path.normalize(n.filePath) === filePath && line >= span.start && line <= span.end);
    });
    if (pool.length === 0) {
        return null;
    }
    const sameFile = pool.filter(n => path.normalize(n.filePath) === filePath);
    if (sameFile.length > 0) {
        return sameFile.length === 1 ? sameFile[0].id : null;
    }
    const binding = index.importsByFile.get(filePath)?.get(name);
    if (binding) {
        if (!binding.filePath) {
            return null;
        }
        const imported = pool.filter(n => path.normalize(n.filePath) === binding.filePath);
        if (imported.length > 0) {
            return imported.length === 1 ? imported[0].id : null;
        }
    }
    if (isBuiltinCallable(language, name)) {
        return null;
    }
    return pool.length === 1 ? pool[0].id : null;
}

/** `obj.m()` with an unknown receiver: only a uniquely named method that builtins do not also have. */
function resolveUnknownReceiver(name: string, candidates: FunctionNode[], language: string): string | null {
    if (candidates.length === 1 && candidates[0].className && !isCommonBuiltinMethodName(language, name)) {
        return candidates[0].id;
    }
    return null;
}

/** A class as seen from `fromFile`: same file, then unique in the repo. */
function findClass(name: string, fromFile: string, index: ResolverIndex): ClassEntry | null {
    const simple = name.split('.').pop() ?? name;
    const candidates = index.classesByName.get(simple) ?? [];
    const sameFile = candidates.filter(c => c.filePath === path.normalize(fromFile));
    if (sameFile.length > 0) {
        return sameFile.length === 1 ? sameFile[0] : null;
    }
    const binding = index.importsByFile.get(path.normalize(fromFile))?.get(simple);
    if (binding?.filePath) {
        const imported = candidates.filter(c => c.filePath === binding.filePath);
        if (imported.length === 1) {
            return imported[0];
        }
    }
    return candidates.length === 1 ? candidates[0] : null;
}

/** Method `name` on class `className` (in `filePath`) or on its repo base classes. */
function findMethod(className: string, filePath: string, name: string, index: ResolverIndex, depth: number): string | null {
    const cls = findClass(className, filePath, index);
    if (!cls) {
        return null;
    }
    const own = (index.byName.get(name) ?? []).find(n =>
        n.className === cls.name && path.normalize(n.filePath) === cls.filePath);
    if (own) {
        return own.id;
    }
    if (!cls.extendsName || depth >= 6) {
        return null;
    }
    const base = findClass(cls.extendsName, cls.filePath, index);
    return base && base.nodeId !== cls.nodeId ? findMethod(base.name, base.filePath, name, index, depth + 1) : null;
}

/** For each function nested inside another function (same file), the innermost enclosing span. */
function buildEnclosingSpans(nodes: Record<string, FunctionNode>): Map<string, { start: number; end: number }> {
    const functionsByFile = new Map<string, FunctionNode[]>();
    for (const node of Object.values(nodes)) {
        if (node.className) {
            continue;
        }
        const filePath = path.normalize(node.filePath);
        const list = functionsByFile.get(filePath) ?? [];
        list.push(node);
        functionsByFile.set(filePath, list);
    }
    const spans = new Map<string, { start: number; end: number }>();
    for (const list of functionsByFile.values()) {
        for (const inner of list) {
            let best: FunctionNode | null = null;
            for (const outer of list) {
                const contains = outer !== inner
                    && outer.startLine <= inner.startLine && outer.endLine >= inner.endLine
                    && (outer.startLine < inner.startLine || outer.endLine > inner.endLine);
                if (contains && (!best || outer.endLine - outer.startLine < best.endLine - best.startLine)) {
                    best = outer;
                }
            }
            if (best) {
                spans.set(inner.id, { start: best.startLine, end: best.endLine });
            }
        }
    }
    return spans;
}

function buildNodeId(filePath: string, functionName: string, className?: string): string {
    const normalizedFilePath = path.normalize(filePath);
    return className
        ? `${normalizedFilePath}::${className}.${functionName}`
        : `${normalizedFilePath}::${functionName}`;
}
