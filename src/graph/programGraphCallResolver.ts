import { LogicalUnit } from '../indexing/logicalUnitTypes';
import { FactRecord } from '../indexing/factTypes';
import { resolveImportToFiles } from './importResolver';
import {
    hasImplicitThis,
    isBuiltinCallable,
    isBuiltinReceiver,
    isCommonBuiltinMethodName,
    isNullishLiteral,
    isRelativeSpecifier,
    isSelfName,
    parseCallee,
    parseClassBases,
    parseImportBindings
} from './callTargetRules';

/** Why a call edge was linked; stored on the edge as `metadata.resolution`. */
export type CallResolutionBasis =
    | 'same_file'
    | 'import'
    | 'unique_name'
    | 'implicit_this'
    | 'self_method'
    | 'super_method'
    | 'field_type'
    | 'class_member'
    | 'module_member'
    | 'variable_type'
    | 'unique_method_name';

export type CallResolution =
    | { kind: 'resolved'; targetId: string; basis: CallResolutionBasis }
    /** Same-name definitions exist but the receiver does not decide between them (or rules them all out). */
    | { kind: 'unresolved'; candidateCount: number }
    /** The call provably reaches no repo definition (a builtin, an external module, no same-name definition). */
    | { kind: 'none' };

interface UnitInfo {
    id: string;
    type: string;
    symbol?: string;
    filePath: string;
    language: string;
    startLine: number;
    className?: string;
}

interface ClassInfo {
    key: string;
    name: string;
    filePath: string;
    bases: string[];
    /** method name -> unit id */
    methods: Map<string, string>;
}

interface Binding {
    files: string[];
    external: boolean;
}

const DEFINITION_TYPES = new Set(['function', 'method', 'class']);
const JS_LIKE = new Set(['javascript', 'typescript', 'javascriptreact', 'typescriptreact']);
const UNKNOWN_TYPE = '?';
const MAX_BASE_DEPTH = 6;
const NONE: CallResolution = { kind: 'none' };

/**
 * Receiver-aware call-target resolution for the program graph (ledger #93). Built once per
 * graph build from the logical units and the facts the builder already loads -- no re-parsing.
 * The policy is shared with `call_graph_v1` through `callTargetRules.ts`; this class adds what
 * only the program graph knows: field and variable types from instantiation/assignment facts.
 */
export class ProgramGraphCallResolver {
    private readonly units = new Map<string, UnitInfo>();
    private readonly fileLanguages = new Map<string, string>();
    private readonly definitionsByName = new Map<string, UnitInfo[]>();
    private readonly classes = new Map<string, ClassInfo>();
    private readonly classesByName = new Map<string, ClassInfo[]>();
    private readonly bindings = new Map<string, Map<string, Binding>>();
    private readonly localTypes = new Map<string, Map<string, string>>();
    private readonly moduleTypes = new Map<string, Map<string, string>>();
    private readonly fieldTypes = new Map<string, Map<string, Set<string>>>();

    constructor(units: LogicalUnit[], facts: FactRecord[], fileExists: (repoRelativePath: string) => boolean) {
        for (const unit of units) {
            const info: UnitInfo = {
                id: unit.id,
                type: unit.type,
                symbol: unit.symbol,
                filePath: unit.filePath,
                language: unit.language,
                startLine: unit.startLine,
                className: unit.metadata?.className
            };
            this.units.set(unit.id, info);
            this.fileLanguages.set(unit.filePath, unit.language);
            if (unit.symbol && DEFINITION_TYPES.has(unit.type)) {
                push(this.definitionsByName, unit.symbol, info);
            }
            if (unit.type === 'class' && unit.symbol) {
                const cls = this.classFor(unit.filePath, unit.symbol);
                cls.bases = parseClassBases(unit.content);
            }
        }
        for (const info of this.units.values()) {
            if (info.type === 'method' && info.symbol && info.className) {
                // Also creates a base-less entry for JS object-literal "classes" (`const EventTarget = { addEventListener() {} }`).
                const cls = this.classFor(info.filePath, info.className);
                if (!cls.methods.has(info.symbol)) {
                    cls.methods.set(info.symbol, info.id);
                }
            }
        }

        for (const fact of facts) {
            if (fact.factType === 'import' && fact.sourceText) {
                this.addBindings(fact.filePath, fact.sourceText, fileExists);
            }
        }
        // CommonJS `require` is not an import statement, so it has no import fact; read it from module-level units.
        for (const unit of units) {
            if (!DEFINITION_TYPES.has(unit.type) && unit.type !== 'branch' && JS_LIKE.has(unit.language) && unit.content.includes('require(')) {
                this.addBindings(unit.filePath, unit.content, fileExists);
            }
        }

        // Types: instantiations first (they also type the locals that later field assignments read).
        for (const fact of facts) {
            if (fact.factType === 'instantiation') {
                this.recordInstantiation(fact);
            }
        }
        for (const fact of facts) {
            if (fact.factType === 'assignment') {
                this.recordFieldAssignment(fact);
            }
        }
    }

    /**
     * True when a JS/TS method unit's own signature line was read as a call to its own name:
     * a method unit is parsed outside its class, so `close(cb) {` parses as a call `close(cb)`.
     */
    isOwnSignatureMisparse(unitId: string, line: number, calleeText: string): boolean {
        const unit = this.units.get(unitId);
        if (!unit || unit.type !== 'method' || !JS_LIKE.has(unit.language) || line !== unit.startLine) {
            return false;
        }
        const name = calleeText.split('.').pop()?.trim();
        return name === unit.symbol;
    }

    resolve(sourceUnitId: string, calleeText: string, isConstructor: boolean): CallResolution {
        const source = this.units.get(sourceUnitId);
        const parsed = parseCallee(calleeText);
        if (!source || !parsed || parsed.name.length === 0) {
            return NONE;
        }
        const all = this.definitionsByName.get(parsed.name) ?? [];
        if (all.length === 0) {
            return NONE;
        }
        const unresolved: CallResolution = { kind: 'unresolved', candidateCount: all.length };

        switch (parsed.kind) {
            case 'none':
                return this.resolveBareName(source, parsed.name, all, isConstructor);
            case 'self': {
                const cls = this.enclosingClass(source);
                const target = cls ? this.findMethod(cls, parsed.name, 0) : null;
                return target ? resolved(target, 'self_method') : unresolved;
            }
            case 'super':
                return this.resolveSuper(source, parsed.name, unresolved);
            case 'self_field': {
                const cls = this.enclosingClass(source);
                const fieldClass = cls && parsed.field ? this.fieldClass(cls, parsed.field, 0) : null;
                const target = fieldClass ? this.findMethod(fieldClass, parsed.name, 0) : null;
                return target ? resolved(target, 'field_type') : unresolved;
            }
            case 'identifier':
                return this.resolveIdentifierReceiver(source, parsed.root!, parsed.name, all, unresolved);
            case 'expression': {
                const root = parsed.root;
                if (root && isSelfName(root)) {
                    return unresolved; // this.a.b.m(): a nested field chain, type unknown
                }
                if (root && (this.binding(source.filePath, root)?.external || isBuiltinReceiver(source.language, root))) {
                    return NONE;
                }
                return this.resolveUnknownReceiver(source, parsed.name, all, unresolved);
            }
        }
    }

    private resolveBareName(source: UnitInfo, name: string, all: UnitInfo[], isConstructor: boolean): CallResolution {
        const unresolved: CallResolution = { kind: 'unresolved', candidateCount: all.length };
        if (!isConstructor && hasImplicitThis(source.language)) {
            const cls = this.enclosingClass(source);
            const method = cls ? this.findMethod(cls, name, 0) : null;
            if (method) {
                return resolved(method, 'implicit_this');
            }
        }
        // In Python and JS a bare name is a lexical binding: never a method.
        const pool = all.filter(u => u.type !== 'method');
        if (pool.length === 0) {
            return NONE;
        }
        const sameFile = pool.filter(u => u.filePath === source.filePath);
        if (sameFile.length === 1) {
            return resolved(sameFile[0].id, 'same_file');
        }
        if (sameFile.length > 1) {
            return unresolved;
        }
        const binding = this.binding(source.filePath, name);
        if (binding) {
            if (binding.external) {
                return NONE;
            }
            const imported = pool.filter(u => binding.files.includes(u.filePath));
            if (imported.length === 1) {
                return resolved(imported[0].id, 'import');
            }
            if (imported.length > 1) {
                return unresolved;
            }
        }
        if (isBuiltinCallable(source.language, name)) {
            return NONE;
        }
        return pool.length === 1 ? resolved(pool[0].id, 'unique_name') : unresolved;
    }

    private resolveSuper(source: UnitInfo, name: string, unresolved: CallResolution): CallResolution {
        const cls = this.enclosingClass(source);
        if (!cls || name.length === 0) {
            return cls ? NONE : unresolved; // JS `super(...)`: the base constructor
        }
        if (cls.bases.length === 0) {
            return NONE; // implicit `object` base
        }
        for (const base of cls.bases) {
            const baseClass = this.resolveClass(base, cls.filePath);
            if (baseClass) {
                const target = this.findMethod(baseClass, name, 0);
                return target ? resolved(target, 'super_method') : unresolved;
            }
            if (!this.isExternalName(base, cls.filePath)) {
                return unresolved;
            }
        }
        return NONE; // every base is external (dict, EventEmitter, BaseCache, ...)
    }

    private resolveIdentifierReceiver(
        source: UnitInfo,
        receiver: string,
        name: string,
        all: UnitInfo[],
        unresolved: CallResolution
    ): CallResolution {
        const binding = this.binding(source.filePath, receiver);
        if (binding) {
            if (binding.external) {
                return NONE;
            }
            const importedClass = (this.classesByName.get(receiver) ?? []).find(c => binding.files.includes(c.filePath));
            if (importedClass) {
                const target = this.findMethod(importedClass, name, 0);
                return target ? resolved(target, 'class_member') : unresolved;
            }
            const members = all.filter(u => u.type !== 'method' && binding.files.includes(u.filePath));
            return members.length === 1 ? resolved(members[0].id, 'module_member') : unresolved;
        }
        const cls = this.resolveClass(receiver, source.filePath);
        if (cls) {
            const target = this.findMethod(cls, name, 0);
            return target ? resolved(target, 'class_member') : unresolved;
        }
        const varType = this.localTypes.get(source.id)?.get(receiver) ?? this.moduleTypes.get(source.filePath)?.get(receiver);
        if (varType !== undefined) {
            const typeClass = varType === UNKNOWN_TYPE ? null : this.resolveClass(varType, source.filePath);
            const target = typeClass ? this.findMethod(typeClass, name, 0) : null;
            return target ? resolved(target, 'variable_type') : unresolved;
        }
        if (isBuiltinReceiver(source.language, receiver)) {
            return NONE;
        }
        return this.resolveUnknownReceiver(source, name, all, unresolved);
    }

    /** `obj.m()` with no known type for `obj`: only a uniquely named, non-builtin-looking method resolves. */
    private resolveUnknownReceiver(source: UnitInfo, name: string, all: UnitInfo[], unresolved: CallResolution): CallResolution {
        const methods = all.filter(u => u.type === 'method');
        if (methods.length === 1 && all.length === 1 && !isCommonBuiltinMethodName(source.language, name)) {
            return resolved(methods[0].id, 'unique_method_name');
        }
        return unresolved;
    }

    private enclosingClass(unit: UnitInfo): ClassInfo | null {
        if (unit.type === 'class' && unit.symbol) {
            return this.classes.get(classKey(unit.filePath, unit.symbol)) ?? null;
        }
        if (unit.className) {
            return this.classes.get(classKey(unit.filePath, unit.className)) ?? null;
        }
        return null;
    }

    /** The method on `cls` or, failing that, on its repo base classes (MRO order, first base first). */
    private findMethod(cls: ClassInfo, name: string, depth: number): string | null {
        const own = cls.methods.get(name);
        if (own) {
            return own;
        }
        if (depth >= MAX_BASE_DEPTH) {
            return null;
        }
        for (const base of cls.bases) {
            const baseClass = this.resolveClass(base, cls.filePath);
            if (baseClass && baseClass !== cls) {
                const inherited = this.findMethod(baseClass, name, depth + 1);
                if (inherited) {
                    return inherited;
                }
            }
        }
        return null;
    }

    /** The single repo class a field is assigned, looking up the base classes; null if unknown or mixed. */
    private fieldClass(cls: ClassInfo, field: string, depth: number): ClassInfo | null {
        const types = this.fieldTypes.get(cls.key)?.get(field);
        if (types) {
            if (types.size !== 1 || types.has(UNKNOWN_TYPE)) {
                return null;
            }
            return this.resolveClass([...types][0], cls.filePath);
        }
        if (depth >= MAX_BASE_DEPTH) {
            return null;
        }
        for (const base of cls.bases) {
            const baseClass = this.resolveClass(base, cls.filePath);
            if (baseClass && baseClass !== cls) {
                return this.fieldClass(baseClass, field, depth + 1);
            }
        }
        return null;
    }

    /** A class named `name` as seen from `fromFile`: same file, then imported, then unique in the repo. */
    private resolveClass(name: string, fromFile: string): ClassInfo | null {
        let simple = name;
        if (name.includes('.')) {
            const root = name.split('.')[0];
            if (this.isExternalName(root, fromFile)) {
                return null;
            }
            simple = name.split('.').pop()!;
        }
        const candidates = this.classesByName.get(simple) ?? [];
        if (candidates.length === 0) {
            return null;
        }
        const sameFile = candidates.filter(c => c.filePath === fromFile);
        if (sameFile.length > 0) {
            return sameFile.length === 1 ? sameFile[0] : null;
        }
        const binding = this.binding(fromFile, simple);
        if (binding) {
            if (binding.external) {
                return null;
            }
            const imported = candidates.filter(c => binding.files.includes(c.filePath));
            if (imported.length === 1) {
                return imported[0];
            }
        }
        return candidates.length === 1 ? candidates[0] : null;
    }

    private isExternalName(name: string, fromFile: string): boolean {
        const root = name.split('.')[0];
        const language = this.fileLanguages.get(fromFile) ?? '';
        return this.binding(fromFile, root)?.external === true
            || isBuiltinCallable(language, root)
            || isBuiltinReceiver(language, root);
    }

    private binding(filePath: string, name: string): Binding | undefined {
        return this.bindings.get(filePath)?.get(name);
    }

    private addBindings(filePath: string, text: string, fileExists: (p: string) => boolean): void {
        for (const parsed of parseImportBindings(text)) {
            const files = resolveImportToFiles(parsed.statement, filePath, fileExists);
            const external = files.length === 0 && !isRelativeSpecifier(parsed.specifier);
            if (files.length === 0 && !external) {
                continue; // a relative import we could not map: unknown, not external
            }
            let byName = this.bindings.get(filePath);
            if (!byName) {
                byName = new Map();
                this.bindings.set(filePath, byName);
            }
            for (const name of parsed.names) {
                byName.set(name, { files, external });
            }
        }
    }

    private recordInstantiation(fact: FactRecord): void {
        const unit = this.units.get(fact.unitId);
        const value = fact.value as { instantiatedClass?: unknown } | null;
        const classText = value && typeof value === 'object' ? value.instantiatedClass : undefined;
        // Only parsed code types a variable. The fact extractor's regex fallback (confidence
        // 'medium') also matches doctest lines such as `>>> cache = Cache()` inside docstrings.
        if (!unit || typeof classText !== 'string' || !fact.symbol || fact.confidence !== 'high') {
            return;
        }
        // `new Foo(...)` / `Foo(...)` / `mod.Foo(...)` only -- not `new this.options.WebSocket(...)`.
        if (!/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)?$/.test(classText) || isSelfName(classText.split('.')[0])) {
            return;
        }
        const field = /^(?:this|self)\.([A-Za-z_$][\w$]*)$/.exec(fact.symbol);
        if (field) {
            const cls = this.enclosingClass(unit);
            if (cls) {
                this.addFieldType(cls.key, field[1], classText);
            }
            return;
        }
        if (!/^[A-Za-z_$][\w$]*$/.test(fact.symbol)) {
            return;
        }
        const scope = DEFINITION_TYPES.has(unit.type) || unit.type === 'branch'
            ? mapFor(this.localTypes, unit.id)
            : mapFor(this.moduleTypes, unit.filePath);
        const existing = scope.get(fact.symbol);
        scope.set(fact.symbol, existing === undefined || existing === classText ? classText : UNKNOWN_TYPE);
    }

    /** `this.f = v` / `self.f = v`: types `f` from a typed local `v`; anything else makes `f` unknown. */
    private recordFieldAssignment(fact: FactRecord): void {
        const field = fact.symbol ? /^(?:this|self)\.([A-Za-z_$][\w$]*)$/.exec(fact.symbol) : null;
        const unit = this.units.get(fact.unitId);
        if (!field || !unit) {
            return;
        }
        const cls = this.enclosingClass(unit);
        const valueText = typeof fact.value === 'string' ? fact.value : (fact.sourceText ?? '');
        if (!cls || isNullishLiteral(valueText)) {
            return;
        }
        const value = valueText.trim();
        const call = /^(?:new\s+)?([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/.exec(value);
        if (call && (value.startsWith('new ') || /^[A-Z]/.test(call[1].split('.').pop()!))) {
            return; // a constructor call: its instantiation fact already typed the field
        }
        const local = /^[A-Za-z_$][\w$]*$/.test(value) ? this.localTypes.get(unit.id)?.get(value) : undefined;
        this.addFieldType(cls.key, field[1], local ?? UNKNOWN_TYPE);
    }

    private addFieldType(key: string, field: string, type: string): void {
        let fields = this.fieldTypes.get(key);
        if (!fields) {
            fields = new Map();
            this.fieldTypes.set(key, fields);
        }
        let types = fields.get(field);
        if (!types) {
            types = new Set();
            fields.set(field, types);
        }
        types.add(type);
    }

    private classFor(filePath: string, name: string): ClassInfo {
        const key = classKey(filePath, name);
        let cls = this.classes.get(key);
        if (!cls) {
            cls = { key, name, filePath, bases: [], methods: new Map() };
            this.classes.set(key, cls);
            push(this.classesByName, name, cls);
        }
        return cls;
    }
}

function resolved(targetId: string, basis: CallResolutionBasis): CallResolution {
    return { kind: 'resolved', targetId, basis };
}

function classKey(filePath: string, name: string): string {
    return `${filePath}::${name}`;
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
    const list = map.get(key);
    if (list) {
        list.push(value);
    } else {
        map.set(key, [value]);
    }
}

function mapFor<V>(outer: Map<string, Map<string, V>>, key: string): Map<string, V> {
    let inner = outer.get(key);
    if (!inner) {
        inner = new Map();
        outer.set(key, inner);
    }
    return inner;
}
