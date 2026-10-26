import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { analyzeFileStructure } from '../../comprehension/staticAnalyzer';
import { buildLexicalMap } from '../../comprehension/lexicalMapBuilder';
import { DecoratorMapBuilder } from '../../comprehension/typeDecoratorInheritanceBuilders';
import { EntryPointDetector } from '../../comprehension/entryPointDetector';
import { FileStructure } from '../../comprehension/types';

/**
 * `EntryPointDetector` had zero test coverage before this (confirmed by search) despite being
 * 420 lines with 7 detection strategies -- a real risk this session's build-decision report
 * (`docs/engineering-log/ISSUES_3_5_BUILD_DECISION_2026-09-07.md`) named explicitly. These tests
 * drive the REAL chain -- `buildLexicalMap` -> `DecoratorMapBuilder` -> `EntryPointDetector` --
 * against real temp Python files, rather than hand-faking a DecoratorMap, so the actual
 * decorator-classification regex (`inferDecoratorRole` in
 * typeDecoratorInheritanceBuilders.ts) is genuinely exercised, not just EntryPointDetector's own
 * reading of a pre-supplied classification.
 */

async function makeTempProject(files: Record<string, string>): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'entry-point-detector-'));
    for (const [relPath, content] of Object.entries(files)) {
        const abs = path.join(dir, relPath);
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, content, 'utf8');
    }
    return dir;
}

async function detectFor(projectRoot: string, files: string[]) {
    const structures: FileStructure[] = [];
    for (const relPath of files) {
        const abs = path.join(projectRoot, relPath);
        const content = await fs.readFile(abs, 'utf8');
        const structure = analyzeFileStructure(abs, content, projectRoot);
        if (structure) structures.push(structure);
    }
    const lexicalMap = buildLexicalMap(projectRoot, structures);
    const decoratorMap = new DecoratorMapBuilder(projectRoot).build(lexicalMap);
    const detector = new EntryPointDetector(projectRoot, lexicalMap, decoratorMap, null, new Map());
    return detector.detect();
}

test('a real @app.post(...) decorated function is detected as an http_route, decorator-sourced, with method and path', async () => {
    const dir = await makeTempProject({
        'main.py':
            'from fastapi import FastAPI\n' +
            'app = FastAPI()\n\n' +
            '@app.post("/api/mission")\n' +
            'async def start_mission():\n' +
            '    return {"ok": True}\n'
    });

    const index = await detectFor(dir, ['main.py']);
    const route = index.entryPoints.find(ep => ep.symbol === 'start_mission');
    assert.ok(route, 'start_mission must be detected as an entry point');
    assert.equal(route!.type, 'http_route');
    assert.equal(route!.detectionSource, 'decorator');
    assert.equal(route!.httpMethod, 'POST');
    assert.equal(route!.routePath, '/api/mission');
});

test('a real @router.get(...) decorated function is also detected (both known FastAPI variable names)', async () => {
    const dir = await makeTempProject({
        'routes.py':
            'from fastapi import APIRouter\n' +
            'router = APIRouter()\n\n' +
            '@router.get("/health")\n' +
            'def health_check():\n' +
            '    return "ok"\n'
    });

    const index = await detectFor(dir, ['routes.py']);
    const route = index.entryPoints.find(ep => ep.symbol === 'health_check');
    assert.ok(route);
    assert.equal(route!.httpMethod, 'GET');
    assert.equal(route!.routePath, '/health');
});

test('the route regex is correctly ANCHORED: a differently-named object with the same method name is not classified as a route', async () => {
    // `myapp` is not `app` or `router` -- inferDecoratorRole's regex
    // (/^(router|app)\.(get|post|...)$/) requires an exact match on one of those two names, not
    // a substring/suffix match. This is a real, different case from the accepted false-positive
    // risk below -- it confirms the anchor boundary works, not just that the risk exists.
    const dir = await makeTempProject({
        'cache.py':
            'class Cache:\n' +
            '    myapp = {}\n\n' +
            '@myapp.get("something")\n' +
            'def fetch(key):\n' +
            '    return myapp.get(key)\n'
    });

    const index = await detectFor(dir, ['cache.py']);
    assert.equal(index.entryPoints.some(ep => ep.symbol === 'fetch'), false,
        '@myapp.get(...) must not be classified as a route -- "myapp" is not "app" or "router"');
});

test('KNOWN, ACCEPTED RISK: a variable literally named "app", unrelated to a web framework, still misclassifies as a route', async () => {
    // This is the exact false-positive shape ISSUES_3_5_BUILD_DECISION_2026-09-07.md's risk
    // assessment named for the 'route' classification: inferDecoratorRole matches on the
    // decorator's NAME ("app.get"), not on whether "app" is actually a FastAPI/Starlette
    // instance -- there is no semantic check possible from decorator syntax alone. This test
    // documents the accepted limitation so a future change to the regex is forced to notice it
    // changed, rather than silently drifting either direction unnoticed.
    const dir = await makeTempProject({
        'unrelated.py':
            'class RequestCache:\n' +
            '    app = {}\n\n' +
            '    @app.get\n' +
            '    def cached_value(self, key):\n' +
            '        return self.app.get(key)\n'
    });

    const index = await detectFor(dir, ['unrelated.py']);
    // NOTE: `@app.get` with no call parens doesn't match inferDecoratorRole's regex either (it
    // requires `app.get`/`app.post`/etc. as the bare decorator name, which this IS -- the
    // pattern only needs a decorator whose name matches, not that it's called with arguments).
    // If this assertion ever starts failing "the other way" (no longer misclassifies), that is
    // a real improvement worth updating this test to reflect -- not a regression to chase away.
    const misclassified = index.entryPoints.find(ep => ep.symbol === 'RequestCache.cached_value');
    assert.ok(misclassified, 'documents the known false-positive: decorator-name matching cannot distinguish a real FastAPI instance from an unrelated object named "app"');
    assert.equal(misclassified!.type, 'http_route');
});

test('a decorated function with no matching decorator role produces no entry point', async () => {
    const dir = await makeTempProject({
        'plain.py':
            '@staticmethod\n' +
            'def helper():\n' +
            '    return 1\n'
    });

    const index = await detectFor(dir, ['plain.py']);
    assert.equal(index.entryPoints.some(ep => ep.symbol === 'helper'), false);
});

test('detect() aggregates stats.byType correctly across multiple real route detections', async () => {
    const dir = await makeTempProject({
        'main.py':
            'from fastapi import FastAPI\n' +
            'app = FastAPI()\n\n' +
            '@app.get("/a")\n' +
            'def a():\n    return 1\n\n' +
            '@app.post("/b")\n' +
            'def b():\n    return 2\n'
    });

    const index = await detectFor(dir, ['main.py']);
    assert.equal(index.stats.byType['http_route'], 2);
    assert.equal(index.stats.total, 2);
});

/**
 * Issue #3 sub-capability 2 (bare-identifier `lifespan=` case only -- see
 * ISSUES_3_FASTAPI_REGISTRATION_PATTERNS_RESEARCH_2026-09-07.md). CraftConnect's real, original
 * motivating case for issue #3: `FastAPI(lifespan=lifespan)` in app/main.py.
 */

test('a real FastAPI(lifespan=lifespan) registration is detected, matching CraftConnect\'s real shape', async () => {
    const dir = await makeTempProject({
        'main.py':
            'from contextlib import asynccontextmanager\n' +
            'from fastapi import FastAPI\n\n' +
            '@asynccontextmanager\n' +
            'async def lifespan(app: FastAPI):\n' +
            '    yield\n\n' +
            'app = FastAPI(title="CraftConnect API", lifespan=lifespan)\n'
    });

    const index = await detectFor(dir, ['main.py']);
    const entry = index.entryPoints.find(ep => ep.type === 'framework_lifespan');
    assert.ok(entry, 'the real lifespan() function must be detected');
    assert.equal(entry!.symbol, 'lifespan');
    assert.equal(entry!.detectionSource, 'keyword_argument');
    assert.equal(entry!.startLine, 5, 'startLine must be the function definition\'s own line, not the call site\'s');
});

test('APIRouter(lifespan=...) is detected the same way as FastAPI(lifespan=...)', async () => {
    const dir = await makeTempProject({
        'sub.py':
            'from contextlib import asynccontextmanager\n' +
            'from fastapi import APIRouter\n\n' +
            '@asynccontextmanager\n' +
            'async def sub_lifespan(router):\n' +
            '    yield\n\n' +
            'router = APIRouter(lifespan=sub_lifespan)\n'
    });

    const index = await detectFor(dir, ['sub.py']);
    const entry = index.entryPoints.find(ep => ep.type === 'framework_lifespan');
    assert.ok(entry);
    assert.equal(entry!.symbol, 'sub_lifespan');
});

test('a multi-line FastAPI(...) constructor call (one kwarg per line) is still detected', async () => {
    const dir = await makeTempProject({
        'main.py':
            'from contextlib import asynccontextmanager\n' +
            'from fastapi import FastAPI\n\n' +
            '@asynccontextmanager\n' +
            'async def lifespan(app: FastAPI):\n' +
            '    yield\n\n' +
            'app = FastAPI(\n' +
            '    title="My API",\n' +
            '    version="1.0",\n' +
            '    lifespan=lifespan,\n' +
            ')\n'
    });

    const index = await detectFor(dir, ['main.py']);
    assert.ok(index.entryPoints.some(ep => ep.type === 'framework_lifespan' && ep.symbol === 'lifespan'));
});

test('DEFERRED SHAPE: lifespan=partial(...) is correctly declined, not misresolved to "partial"', async () => {
    const dir = await makeTempProject({
        'main.py':
            'from functools import partial\n' +
            'from fastapi import FastAPI\n\n' +
            'async def lifespan(app, config):\n' +
            '    yield\n\n' +
            'app = FastAPI(lifespan=partial(lifespan, config={}))\n'
    });

    const index = await detectFor(dir, ['main.py']);
    assert.equal(index.entryPoints.some(ep => ep.type === 'framework_lifespan'), false,
        'a call-expression value must be declined, not resolved to a wrong or partial identifier');
});

test('DEFERRED SHAPE: on_startup=[...]/on_shutdown=[...] (a different keyword, list-typed) is not matched by this pass', async () => {
    const dir = await makeTempProject({
        'main.py':
            'from fastapi import FastAPI\n\n' +
            'def start():\n    pass\n\n' +
            'def stop():\n    pass\n\n' +
            'app = FastAPI(on_startup=[start], on_shutdown=[stop])\n'
    });

    const index = await detectFor(dir, ['main.py']);
    assert.equal(index.entryPoints.some(ep => ep.type === 'framework_lifespan'), false,
        'on_startup/on_shutdown are a separate, larger scope (list-of-callables) not built in this pass');
});

test('DEFERRED SHAPE: lifespan=<instance variable> (fastapi-lifespan-manager style) produces no edge, for free', async () => {
    // No `def`/`class` literally named "manager" exists in this file -- findSymbol()/
    // countSymbolDefinitions() only ever match function/class-kind symbols, so this deferred
    // shape declines itself without any special-casing.
    const dir = await makeTempProject({
        'main.py':
            'from fastapi import FastAPI\n\n' +
            'manager = object()\n\n' +
            'app = FastAPI(lifespan=manager)\n'
    });

    const index = await detectFor(dir, ['main.py']);
    assert.equal(index.entryPoints.some(ep => ep.type === 'framework_lifespan'), false);
});

test('lambda is explicitly excluded, not misresolved as if "lambda" were the identifier', async () => {
    const dir = await makeTempProject({
        'main.py':
            'from fastapi import FastAPI\n\n' +
            'app = FastAPI(lifespan=lambda a: a)\n'
    });

    const index = await detectFor(dir, ['main.py']);
    assert.equal(index.entryPoints.some(ep => ep.type === 'framework_lifespan'), false);
});

test('CONDITIONAL-REASSIGNMENT RISK, explicitly handled: two functions with the same literal name in one file produce no edge, not an arbitrary pick', async () => {
    const dir = await makeTempProject({
        'main.py':
            'from fastapi import FastAPI\n\n' +
            'DEBUG = True\n' +
            'if DEBUG:\n' +
            '    async def lifespan(app):\n' +
            '        yield\n' +
            'else:\n' +
            '    async def lifespan(app):\n' +
            '        yield\n\n' +
            'app = FastAPI(lifespan=lifespan)\n'
    });

    const index = await detectFor(dir, ['main.py']);
    assert.equal(index.entryPoints.some(ep => ep.type === 'framework_lifespan'), false,
        'an ambiguous same-name redefinition must be declined rather than arbitrarily resolved to the first match');
});

test('a plain variable reassignment across if/else (lifespan itself is never a def) also produces no edge', async () => {
    // The OTHER real risk shape the research report named: `lifespan` reassigned to point at
    // different named functions across branches. Because `lifespan` itself is never a def/class
    // here, findSymbol()/countSymbolDefinitions() find nothing named "lifespan" at all -- the
    // correct "no edge" outcome, achieved without any special-casing for this specific shape.
    const dir = await makeTempProject({
        'main.py':
            'from fastapi import FastAPI\n\n' +
            'DEBUG = True\n\n' +
            'async def debug_lifespan(app):\n    yield\n\n' +
            'async def prod_lifespan(app):\n    yield\n\n' +
            'if DEBUG:\n' +
            '    lifespan = debug_lifespan\n' +
            'else:\n' +
            '    lifespan = prod_lifespan\n\n' +
            'app = FastAPI(lifespan=lifespan)\n'
    });

    const index = await detectFor(dir, ['main.py']);
    assert.equal(index.entryPoints.some(ep => ep.type === 'framework_lifespan'), false);
});
