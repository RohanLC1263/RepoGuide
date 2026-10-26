import * as fs from 'fs';
import * as path from 'path';
import { FileUnderstanding, LexicalMap, LexicalSymbol } from './types';
import { DecoratorMap, InheritanceMap } from './typeDecoratorInheritanceBuilders';
import { isTestFile } from '../indexing/fileRoleClassifier';

/**
 * A JS/TS event subscription that is a real ENTRY POINT: the host environment delivers the event
 * from outside the program -- `window`/`document`/`self`/`globalThis` in a browser or worker,
 * `process` in Node (signals, `uncaughtException`), or a bare `addEventListener('fetch', ...)` in
 * service-worker global scope -- with a literal event name, so it is a call and not a method
 * definition.
 *
 * Deliberately NOT matched: `.on(` / `.addEventListener(` on any other receiver. Ledger #54
 * measured the old `/\b(addEventListener|on)\s*\(/` against all 144 axios hits: every one was a
 * subscription made by code that is already running -- `req.on('data')` inside a request
 * handler, `socket.on('error')`, `signal.addEventListener('abort')` on an in-flight request -- or
 * a test-mock method definition (`addEventListener() {}`, 26 of them). Control does not enter the
 * program there; it is already inside it.
 */
const HOST_EVENT_SUBSCRIPTION =
    /(?:^|[^\w$.])(?:(?:window|document|self|globalThis|process)\s*\.\s*(?:addEventListener|on)|addEventListener)\s*\(\s*['"`]/;

export type EntryPointType =
    | 'http_route'
    | 'cli'
    | 'background_task'
    | 'event_handler'
    | 'service_method'
    | 'test'
    // Issue #3 sub-capability 2 (bare-identifier case only -- see
    // ISSUES_3_FASTAPI_REGISTRATION_PATTERNS_RESEARCH_2026-09-07.md): a function registered via
    // `FastAPI(lifespan=<identifier>)` / `APIRouter(lifespan=<identifier>)`, not a decorator.
    | 'framework_lifespan';

export interface EntryPoint {
    id: string;
    type: EntryPointType;
    relativePath: string;
    symbol: string;
    startLine: number;
    httpMethod: string | null;
    routePath: string | null;
    detectionSource: 'decorator' | 'pattern' | 'naming' | 'file_understanding' | 'keyword_argument';
    confidence: number;
}

export interface EntryPointsIndex {
    schemaVersion: '1.0';
    detectedAt: string;
    entryPoints: EntryPoint[];
    stats: {
        total: number;
        byType: Record<string, number>;
    };
}

export class EntryPointDetector {
    private entryPoints: EntryPoint[] = [];

    constructor(
        private projectRoot: string,
        private lexicalMap: LexicalMap,
        private decoratorMap: DecoratorMap | null,
        private inheritanceMap: InheritanceMap | null,
        private fileUnderstandings: Map<string, FileUnderstanding>,
        private outputChannel?: { appendLine(msg: string): void }
    ) {}

    public detect(): EntryPointsIndex {
        // Run all 8 strategies
        this.detectDecoratorRoutesAndTasks();
        this.detectPatternBasedRoutes();
        this.detectCliEntryPoints();
        this.detectInheritanceBackgroundTasks();
        this.detectEventHandlers();
        this.detectServiceOrchestrators();
        this.detectTests();
        this.detectLifespanRegistrations();

        const byType: Record<string, number> = {};
        for (const ep of this.entryPoints) {
            byType[ep.type] = (byType[ep.type] || 0) + 1;
        }

        if (this.outputChannel) {
            const parts = Object.entries(byType)
                .map(([type, count]) => `${count} ${type}s`)
                .join(', ');
            this.outputChannel.appendLine(`[Info] Entry points: ${this.entryPoints.length} detected (${parts})`);
        }

        return {
            schemaVersion: '1.0',
            detectedAt: new Date().toISOString(),
            entryPoints: this.entryPoints,
            stats: {
                total: this.entryPoints.length,
                byType
            }
        };
    }

    private add(ep: Omit<EntryPoint, 'id'>) {
        const id = `${ep.relativePath}:${ep.symbol}:${ep.startLine}:${ep.type}`;
        if (!this.entryPoints.some(existing => existing.id === id)) {
            this.entryPoints.push({ id, ...ep });
        }
    }

    // 1. FastAPI Routes & 4. Scheduled tasks (decorators)
    private detectDecoratorRoutesAndTasks() {
        if (!this.decoratorMap) return;
        for (const [relPath, fileMap] of Object.entries(this.decoratorMap.files)) {
            for (const [symbolName, info] of Object.entries(fileMap)) {
                for (const dec of info.decorators) {
                    const lexSymbol = this.findSymbol(relPath, symbolName);
                    if (!lexSymbol) continue;

                    if (dec.inferredRole === 'route') {
                        // Extract method and path
                        const match = dec.decoratorName.match(/\.(get|post|put|delete|patch|options|head)$/i);
                        const method = match ? match[1].toUpperCase() : null;
                        const routePath = dec.decoratorArgs[0]?.replace(/['"]/g, '') || null;

                        this.add({
                            type: 'http_route',
                            relativePath: relPath,
                            symbol: symbolName,
                            startLine: lexSymbol.startLine,
                            httpMethod: method,
                            routePath: routePath,
                            detectionSource: 'decorator',
                            confidence: 0.95
                        });
                    } else if (dec.inferredRole === 'task' || dec.decoratorName.includes('task')) {
                        this.add({
                            type: 'background_task',
                            relativePath: relPath,
                            symbol: symbolName,
                            startLine: lexSymbol.startLine,
                            httpMethod: null,
                            routePath: null,
                            detectionSource: 'decorator',
                            confidence: 0.95
                        });
                    }
                }
            }
        }
    }

    // 2. Express/Fastify routes (pattern)
    private detectPatternBasedRoutes() {
        for (const [fileKey, entry] of Object.entries(this.lexicalMap.files)) {
            const relPath = this.toRel(fileKey);
            const lines = this.readLines(relPath);

            if (entry.language === 'python') {
                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i].trim();
                    const match = line.match(/^@(app|router)\.(get|post|put|delete|patch|options|head)\s*\(\s*(['"])([^'"]+)\3/);
                    if (!match) {
                        continue;
                    }
                    const symbol = this.findNextFunctionSymbol(entry.symbols, i + 1);
                    this.add({
                        type: 'http_route',
                        relativePath: relPath,
                        symbol: symbol?.name ?? '<decorated_route>',
                        startLine: symbol?.startLine ?? i + 1,
                        httpMethod: match[2].toUpperCase(),
                        routePath: match[4],
                        detectionSource: 'pattern',
                        confidence: 0.90
                    });
                }
                continue;
            }

            if (!['javascript', 'typescript'].includes(entry.language)) continue;
            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                if (line.includes('createRoot(') || line.match(/\bReactDOM\.render\s*\(/)) {
                    this.add({
                        type: 'event_handler',
                        relativePath: relPath,
                        symbol: 'react_render',
                        startLine: i + 1,
                        httpMethod: null,
                        routePath: null,
                        detectionSource: 'pattern',
                        confidence: 0.85
                    });
                }
                const match = line.match(/\b(app|router)\.(get|post|put|delete|patch)\s*\(\s*(['"`])([^'"`]+)\3/);
                if (match) {
                    this.add({
                        type: 'http_route',
                        relativePath: relPath,
                        symbol: '<anonymous_route>',
                        startLine: i + 1,
                        httpMethod: match[2].toUpperCase(),
                        routePath: match[4],
                        detectionSource: 'pattern',
                        confidence: 0.90
                    });
                }
            }
        }
    }

    private findNextFunctionSymbol(symbols: LexicalSymbol[], decoratorLine: number): LexicalSymbol | null {
        return symbols
            .filter(symbol =>
                (symbol.kind === 'function' || symbol.kind === 'method') &&
                symbol.startLine > decoratorLine
            )
            .sort((a, b) => a.startLine - b.startLine)[0] ?? null;
    }

    // 3. CLI Entry Points
    private detectCliEntryPoints() {
        for (const [fileKey, entry] of Object.entries(this.lexicalMap.files)) {
            const relPath = this.toRel(fileKey);
            const lines = this.readLines(relPath);

            if (entry.language === 'python') {
                for (let i = 0; i < lines.length; i++) {
                    if (lines[i].includes('if __name__ == "__main__":') || lines[i].includes("if __name__ == '__main__':")) {
                        this.add({
                            type: 'cli',
                            relativePath: relPath,
                            symbol: '__main__',
                            startLine: i + 1,
                            httpMethod: null,
                            routePath: null,
                            detectionSource: 'pattern',
                            confidence: 0.90
                        });
                        break;
                    }
                }
            } else if (['javascript', 'typescript'].includes(entry.language)) {
                for (let i = 0; i < lines.length; i++) {
                    if (lines[i].includes('process.argv') || lines[i].includes('commander') || lines[i].includes('yargs')) {
                        this.add({
                            type: 'cli',
                            relativePath: relPath,
                            symbol: 'cli_entry',
                            startLine: i + 1,
                            httpMethod: null,
                            routePath: null,
                            detectionSource: 'pattern',
                            confidence: 0.90
                        });
                        break;
                    }
                }
            }

            // Click/Typer decorators
            if (this.decoratorMap && this.decoratorMap.files[relPath]) {
                for (const [symbolName, info] of Object.entries(this.decoratorMap.files[relPath])) {
                    for (const dec of info.decorators) {
                        if (dec.decoratorName === 'click.command' || dec.decoratorName === 'typer.command' || dec.decoratorName.endsWith('.command')) {
                            const lexSymbol = this.findSymbol(relPath, symbolName);
                            if (lexSymbol) {
                                this.add({
                                    type: 'cli',
                                    relativePath: relPath,
                                    symbol: symbolName,
                                    startLine: lexSymbol.startLine,
                                    httpMethod: null,
                                    routePath: null,
                                    detectionSource: 'decorator',
                                    confidence: 0.95
                                });
                            }
                        }
                    }
                }
            }
        }
    }

    // 4. Scheduled tasks (inheritance)
    private detectInheritanceBackgroundTasks() {
        if (!this.inheritanceMap) return;
        const taskBases = ['Worker', 'BaseTask', 'Task', 'CeleryTask'];

        for (const [fileKey, entry] of Object.entries(this.lexicalMap.files)) {
            const relPath = this.toRel(fileKey);
            for (const sym of entry.symbols) {
                if (sym.kind === 'class') {
                    const classInfo = this.inheritanceMap.classes[`${relPath}:${sym.name}`];
                    if (classInfo && classInfo.parents.some(p => taskBases.includes(p))) {
                        const methods = entry.symbols.filter(s => s.containerName === sym.name && ['run', 'execute', 'process'].includes(s.name));
                        for (const m of methods) {
                            this.add({
                                type: 'background_task',
                                relativePath: relPath,
                                symbol: `${sym.name}.${m.name}`,
                                startLine: m.startLine,
                                httpMethod: null,
                                routePath: null,
                                detectionSource: 'pattern',
                                confidence: 0.90
                            });
                        }
                    }
                }
            }
        }
    }

    // 5. Event handlers
    private detectEventHandlers() {
        if (this.decoratorMap) {
            for (const [relPath, fileMap] of Object.entries(this.decoratorMap.files)) {
                for (const [symbolName, info] of Object.entries(fileMap)) {
                    for (const dec of info.decorators) {
                        if (dec.inferredRole === 'event_handler' || dec.decoratorName.includes('on_event') || dec.decoratorName.endsWith('.on')) {
                            const lexSymbol = this.findSymbol(relPath, symbolName);
                            if (lexSymbol) {
                                this.add({
                                    type: 'event_handler',
                                    relativePath: relPath,
                                    symbol: symbolName,
                                    startLine: lexSymbol.startLine,
                                    httpMethod: null,
                                    routePath: null,
                                    detectionSource: 'decorator',
                                    confidence: 0.95
                                });
                            }
                        }
                    }
                }
            }
        }

        for (const [fileKey, entry] of Object.entries(this.lexicalMap.files)) {
            if (!['javascript', 'typescript'].includes(entry.language)) continue;
            const relPath = this.toRel(fileKey);
            // A subscription in a test file is test scaffolding, never a way into the product.
            if (isTestFile(relPath)) continue;
            const lines = this.readLines(relPath);
            for (let i = 0; i < lines.length; i++) {
                if (HOST_EVENT_SUBSCRIPTION.test(lines[i])) {
                    this.add({
                        type: 'event_handler',
                        relativePath: relPath,
                        symbol: '<anonymous_event_handler>',
                        startLine: i + 1,
                        httpMethod: null,
                        routePath: null,
                        detectionSource: 'pattern',
                        confidence: 0.90
                    });
                }
            }
        }
    }

    // 6. Service orchestrator entry points
    private detectServiceOrchestrators() {
        for (const [relPath, fu] of this.fileUnderstandings.entries()) {
            if (fu.domainRole === 'orchestrator' || fu.domainRole === 'service') {
                const lexFile = this.lexicalMap.files[relPath] 
                    ?? Object.entries(this.lexicalMap.files).find(([k]) => k.replace(/\\/g, '/') === relPath)?.[1];
                if (!lexFile) continue;

                for (const sym of lexFile.symbols) {
                    if (sym.kind === 'method' || sym.kind === 'function') {
                        const name = sym.name;
                        if (name.startsWith('run') || name.startsWith('execute') || name.startsWith('process') || name.startsWith('start')) {
                            this.add({
                                type: 'service_method',
                                relativePath: relPath,
                                symbol: sym.containerName ? `${sym.containerName}.${name}` : name,
                                startLine: sym.startLine,
                                httpMethod: null,
                                routePath: null,
                                detectionSource: 'file_understanding',
                                confidence: 0.75
                            });
                        }
                    }
                }
            }
        }
    }

    // 7. Test entry points
    private detectTests() {
        for (const [fileKey, entry] of Object.entries(this.lexicalMap.files)) {
            const relPath = this.toRel(fileKey);
            for (const sym of entry.symbols) {
                if (sym.kind === 'function' && sym.name.startsWith('test_')) {
                    this.add({
                        type: 'test',
                        relativePath: relPath,
                        symbol: sym.name,
                        startLine: sym.startLine,
                        httpMethod: null,
                        routePath: null,
                        detectionSource: 'naming',
                        confidence: 0.70
                    });
                } else if (sym.kind === 'class' && sym.name.startsWith('Test')) {
                    this.add({
                        type: 'test',
                        relativePath: relPath,
                        symbol: sym.name,
                        startLine: sym.startLine,
                        httpMethod: null,
                        routePath: null,
                        detectionSource: 'naming',
                        confidence: 0.70
                    });
                }
            }
        }
    }

    /**
     * 8. Framework-lifespan registration (issue #3 sub-capability 2, bare-identifier shape
     * only -- see ISSUES_3_FASTAPI_REGISTRATION_PATTERNS_RESEARCH_2026-09-07.md).
     *
     * Modeled on `detectPatternBasedRoutes()`, not `detectDecoratorRoutesAndTasks()`: this is a
     * call/instantiation-site keyword argument, not a decorator, so it needs the same
     * line-based regex scanning over `readLines(relPath)` this class already uses for its other
     * non-decorator strategy, not the DecoratorMap-driven approach.
     *
     * SCOPE, DELIBERATE: only `lifespan=<bare identifier>` on a `FastAPI(...)`/`APIRouter(...)`
     * call. The research report catalogued three other real shapes and explicitly deferred all
     * of them -- none are attempted here:
     *   - `lifespan=partial(fn, ...)` / any other call expression as the value (excluded by the
     *     capture requiring the character after the identifier to not be `(`).
     *   - `lifespan=<lambda>` (excluded explicitly: `lambda` itself would otherwise match the
     *     bare-identifier pattern).
     *   - `lifespan=<instance variable>` (the fastapi-lifespan-manager pattern) -- not
     *     explicitly excluded by this method; it's excluded for free by `findSymbol()`/
     *     `countSymbolDefinitions()` only ever matching function/class-kind LexicalSymbols, so
     *     an identifier that resolves to a plain variable assignment (not a `def`/`class`)
     *     simply matches nothing and produces no entry point -- the correct "no edge" outcome
     *     for a shape this pass doesn't attempt to resolve, achieved without special-casing it.
     *   - `on_startup=[...]` / `on_shutdown=[...]` (a different keyword entirely, not scanned
     *     for at all -- the list-of-callables shape is a separate, larger scope per the
     *     research report, not built here).
     *
     * CONDITIONAL-REASSIGNMENT RISK, HANDLED EXPLICITLY (not skipped): the research report named
     * a real risk -- `lifespan` (or whatever identifier) reassigned across an if/else before the
     * `FastAPI(...)` call, e.g. `lifespan = debug_lifespan if DEBUG else prod_lifespan`. Because
     * `findSymbol()` only ever matches actual `def`/`class` symbols (never plain variable
     * assignments), that specific shape already can't produce a wrong edge: `lifespan` itself
     * isn't a `def` in that pattern, so lookup finds nothing and correctly produces no entry.
     * The residual, narrower risk this method DOES guard against explicitly: a file that
     * conditionally DEFINES two functions with the literal same name (valid but unusual Python --
     * `if X: def lifespan(): ... else: def lifespan(): ...` at module scope), where naively
     * taking the first match would silently pick an arbitrary one. `countSymbolDefinitions()`
     * checks for this and skips (no edge) rather than guessing, matching this engagement's
     * standing "no edge over a wrong edge" choice for every other ambiguous-resolution case.
     */
    private detectLifespanRegistrations() {
        const LIFESPAN_KEYWORD_ARG = /(?:FastAPI|APIRouter)\s*\(/;
        // Captures the identifier only; whether it's actually a BARE identifier (not the start
        // of a call expression like partial(...)) is checked afterward by inspecting the
        // character that immediately follows the match in the source text -- not via a
        // same-position negative lookahead, which greedy backtracking on `[A-Za-z0-9_]*` could
        // defeat by shrinking the capture until the lookahead happens to pass on a truncated,
        // wrong identifier (e.g. matching "partia" out of "partial(" once "partial" itself
        // fails the lookahead).
        const LIFESPAN_VALUE = /\blifespan\s*=\s*([A-Za-z_][A-Za-z0-9_]*)/;

        for (const [fileKey, entry] of Object.entries(this.lexicalMap.files)) {
            if (entry.language !== 'python') continue; // lifespan= is a FastAPI/Python-specific pattern
            const relPath = this.toRel(fileKey);
            const lines = this.readLines(relPath);

            for (let i = 0; i < lines.length; i++) {
                if (!LIFESPAN_KEYWORD_ARG.test(lines[i])) continue;

                // Constructor calls commonly span several lines (one kwarg per line) --
                // window forward a bounded number of lines (matching the window size this
                // codebase already uses elsewhere for a similar "collect a signature that may
                // span lines" problem, see typeDecoratorInheritanceBuilders.ts's
                // collectSignature) rather than requiring the whole call on one line.
                const windowEnd = Math.min(lines.length, i + 15);
                const windowText = lines.slice(i, windowEnd).join(' ');

                const match = windowText.match(LIFESPAN_VALUE);
                if (!match || match.index === undefined) continue;
                const identifier = match[1];
                if (identifier === 'lambda' || identifier === 'None') continue;

                // Reject a call expression (partial(...), or any other callable value) --
                // checked by inspecting the real next non-whitespace character after the
                // matched identifier, not baked into the regex itself (see the comment on
                // LIFESPAN_VALUE above for why).
                const afterIdentifier = windowText.slice(match.index + match[0].length).match(/^\s*(\S)/);
                if (afterIdentifier && afterIdentifier[1] === '(') continue;

                const definitionCount = this.countSymbolDefinitions(relPath, identifier);
                if (definitionCount !== 1) {
                    // 0: nothing named this is actually defined here (a plain variable, an
                    // import, or the deferred instance-variable shape) -- correctly nothing to
                    // link to. >1: an ambiguous same-name redefinition -- correctly declined
                    // rather than guessing which one is "the real" one.
                    continue;
                }
                const lexSymbol = this.findSymbol(relPath, identifier);
                if (!lexSymbol) continue;

                this.add({
                    type: 'framework_lifespan',
                    relativePath: relPath,
                    symbol: identifier,
                    startLine: lexSymbol.startLine,
                    httpMethod: null,
                    routePath: null,
                    detectionSource: 'keyword_argument',
                    confidence: 0.9
                });
            }
        }
    }

    private toRel(fileKey: string): string {
        return path.isAbsolute(fileKey) ? path.relative(this.projectRoot, fileKey).replace(/\\/g, '/') : fileKey.replace(/\\/g, '/');
    }

    private readLines(relPath: string): string[] {
        try {
            return fs.readFileSync(path.join(this.projectRoot, relPath), 'utf8').split(/\r?\n/);
        } catch {
            return [];
        }
    }

    /**
     * REAL BUG FOUND while writing this pass's first test for `detectDecoratorRoutesAndTasks`
     * (see ISSUES_3_CROSS_FRAMEWORK_ROUTE_EDGES report): `DecoratorMap.files` is keyed by
     * relative path (`DecoratorMapBuilder.build()` explicitly resolves each file key to a
     * `relativePath` before using it), but `this.lexicalMap.files` is keyed however
     * `buildLexicalMap()`'s caller keyed it -- absolute in real production, since
     * `comprehensionEngine.ts` calls `analyzeFileStructure()` with the absolute paths
     * `walkFiles()` returns. The old fallback here only normalized backslashes
     * (`k.replace(/\\/g, '/')`), which never bridges absolute vs. relative -- so
     * `this.lexicalMap.files[relPath]` and the fallback both silently missed on every real
     * file, `findSymbol()` always returned null, and EVERY decorator-based detection strategy
     * that depends on it (`detectDecoratorRoutesAndTasks`, the Click/Typer branch of
     * `detectCliEntryPoints`, the decorator branch of `detectEventHandlers`) produced ZERO
     * results, unconditionally -- confirmed directly: a real `@app.post(...)`-decorated
     * function was detected only via the separate, looser `detectPatternBasedRoutes` strategy,
     * never via this one, with `detectionSource` coming back `'pattern'` instead of the expected
     * `'decorator'`. Zero prior test coverage meant this was never caught. Fixed by reusing the
     * SAME normalization `toRel()` already applies elsewhere in this file (e.g.
     * `detectPatternBasedRoutes` itself, which is why that strategy worked and this one didn't).
     */
    private findSymbol(relPath: string, symbolKey: string): LexicalSymbol | null {
        const entry = this.getFileEntry(relPath);
        if (!entry) return null;
        return entry.symbols.find(s => (s.containerName ? `${s.containerName}.${s.name}` : s.name) === symbolKey) || null;
    }

    /** Shared file-entry lookup behind both `findSymbol()` and `countSymbolDefinitions()` --
     * see `findSymbol()`'s own comment for why this normalizes both sides of the comparison. */
    private getFileEntry(relPath: string) {
        return this.lexicalMap.files[relPath]
            ?? Object.entries(this.lexicalMap.files).find(([k]) => this.toRel(k) === relPath)?.[1];
    }

    /** How many function/class-kind symbols in this file are named exactly `symbolKey`
     * (bare name, not `containerName.name` -- `detectLifespanRegistrations()` only ever looks
     * up bare module-level identifiers). Used to detect the narrow, real ambiguous-redefinition
     * risk `detectLifespanRegistrations()` documents: a module conditionally defining two
     * functions with the same literal name. 0 means "nothing named this is actually a
     * def/class here" (a plain variable, an import, or a deferred shape this pass doesn't
     * resolve) -- also a legitimate, expected result, not just the ambiguous case. */
    private countSymbolDefinitions(relPath: string, symbolKey: string): number {
        const entry = this.getFileEntry(relPath);
        if (!entry) return 0;
        return entry.symbols.filter(s => !s.containerName && s.name === symbolKey).length;
    }
}
