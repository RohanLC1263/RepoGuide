# Issue #3 sub-capability 2: FastAPI registration-keyword pattern research

**Date:** 2026-09-07
**Scope:** Evidence-gathering only, per `ISSUES_3_5_BUILD_DECISION_2026-09-07.md`'s explicit
condition for implementing keyword-argument registration edges: real per-pattern verification of
FastAPI's actual current registration mechanisms, not a hand-guessed keyword list. **No changes
to `src/` in this pass.** The decision that a framework-specific `(library, keyword)` list is the
right shape is not revisited here — this closes the "what should the list actually contain"
question with real evidence.

## Method, and an upfront disclosure of its real limits

Fetched FastAPI's current live documentation, its official example source (`docs_src/`), its own
test suite, and its `applications.py` source directly (not relied on training-data memory, which
the task explicitly warned could be stale — and it would have been: see the `on_event` finding
below). **Real third-party open-source sampling was attempted and found infeasible in this
environment**, not skipped by choice:

- GitHub's code search requires a signed-in session (`WebFetch` on a `github.com/search?...&type=code`
  URL returns a sign-in prompt, no results).
- Sourcegraph's public search returned `403 Forbidden`.
- `grep.app` returned `429 Too Many Requests` on every attempt.
- `WebSearch` (a general web search, not a code-search index) surfaced a small number of real
  third-party artifacts opportunistically — one real community library
  (`fastapi-lifespan-manager`) and one real community-documented workaround pattern
  (`functools.partial`-wrapped lifespans) — but this is incidental discovery, not a systematic
  sample, and is reported as such below, not inflated into "broad third-party validation."

The evidence base for this report is therefore: **FastAPI's own official documentation and
example source (`docs_src/events/`), its own source code (`fastapi/applications.py`), its
changelog, Starlette's changelog, and two incidentally-discovered real third-party artifacts** —
narrower than a systematic multi-repository sample would be, and named as such rather than
presented as equivalent to one.

## 1. FastAPI's real, current registration mechanisms

Verified directly against `fastapi/applications.py` on the current `master` branch and the
current published release (**0.141.1**, 2026-07-29 — checked on PyPI, not assumed):

| mechanism | current status | type signature (verified in source) |
|---|---|---|
| `lifespan=` on `FastAPI(...)` (and `APIRouter(...)`) | **current, recommended** | `Lifespan[AppType] \| None` — a single value |
| `on_startup=` / `on_shutdown=` constructor kwargs | **deprecated but present and functional** | `Sequence[Callable[[], Any]] \| None` — **a list, not a single value**, confirmed in the type annotation itself |
| `@app.on_event("startup"/"shutdown")` decorator | **deprecated but confirmed still functional** — see correction below | (decorator, not a keyword argument at all) |
| `app.add_event_handler("startup", fn)` | uncertain in the very latest stack — see correction below | — |

**A real correction made during this research, not glossed over**: initial web search results
(blog posts, Stack Overflow-style discussion threads) describe `on_event`/`add_event_handler` as
simply "deprecated but still works," with no version context. Checking Starlette's own release
notes directly found something those secondary sources didn't reflect: **Starlette 1.0.0rc1
(2026-02-23) removed `on_startup`/`on_shutdown` parameters, the `on_event()` decorator, and
`add_event_handler()` entirely** from `Starlette` and `Router`. Taken alone, this would mean any
FastAPI app pinned to a recent Starlette could no longer use these at all. But FastAPI's own
changelog shows it reacted specifically to this: **FastAPI 0.128.3 (2026-02-06) "Re-implement
`on_event` in FastAPI for compatibility with the next Starlette, while keeping backwards
compatibility,"** with FastAPI 0.133.0 (2026-02-24) adding formal Starlette 1.0+ support, and no
later changelog entry (checked through 0.141.1) removing this compatibility shim. **Net effect,
confirmed rather than assumed: `@app.on_event(...)` still works in the current, latest published
FastAPI release**, via a reimplementation FastAPI now owns itself rather than delegating to
Starlette. I could not pin down the exact current file/method that carries this reimplementation
(direct `on_event` string searches against `fastapi/applications.py` and `fastapi/routing.py`
both came back with zero matches, and I did not find it elsewhere in the time available) — that
is disclosed as a real gap in this research, not papered over: the *existence* of continued
support is confirmed by FastAPI's own changelog with no contradicting later entry, but its
*exact current implementation location* is not.

**`add_event_handler()`'s current status specifically was not independently confirmed** the same
way `on_event` was (no changelog entry found either reimplementing or confirming it survived
FastAPI's own Starlette-1.0 adaptation) — treat it as unverified rather than assumed working.

## 2. Real usage shapes catalogued

### `lifespan=`

- **Bare identifier — the canonical, dominant shape.** FastAPI's own official example
  (`docs_src/events/tutorial003_py310.py`, fetched directly): `lifespan=lifespan`, an
  `@asynccontextmanager`-decorated function defined in the same module. This is structurally
  identical to CraftConnect's real code (`FastAPI(lifespan=lifespan)`) — the motivating case for
  issue #3 in the first place. Resolvable with the exact same "bare identifier → in-file function
  definition" logic sub-capability 1 already implements for decorators.
- **A variable holding a class instance, not a function** — real, found via the third-party
  library `fastapi-lifespan-manager` (`uriyyo/fastapi-lifespan-manager`, its README fetched
  directly): `manager = LifespanManager(); ...; app = FastAPI(lifespan=manager)`. This exists
  *specifically* because `lifespan=` only accepts one context manager and real applications
  often need several (database, cache, etc.) — the pattern of combining lifespans via
  `contextlib.AsyncExitStack` or a manager library, confirmed via multiple sources including a
  real FastAPI maintainer discussion thread, was found repeatedly enough in this narrower search
  to treat as a real, not rare, shape. **This is resolvable at the call-site level with the same
  bare-identifier lookup** (the value is still a single identifier), but resolving *what it
  points to* is a different and larger problem: `manager` resolves to an assignment
  (`manager = LifespanManager()`), not a function definition, and the code that will actually
  run at startup is registered separately (via `@manager.add`), elsewhere in the file, not at the
  `FastAPI(lifespan=manager)` call site at all.
- **`functools.partial(...)`-wrapped** — real, found via a FastAPI maintainer discussion
  addressing "how do I pass arguments to a lifespan function" (the `lifespan` callable's own
  signature only ever receives `app`, so parameterizing it needs currying):
  `app = FastAPI(lifespan=partial(lifespan, config=my_config))`. The keyword argument's value
  here is a **call expression**, not a bare identifier — the real function reference is the first
  positional argument *inside* that call, one level of indirection a bare-identifier scanner
  would need explicit handling for or would silently miss.
- **Lambda-wrapped** — mentioned as a real but less-preferred alternative to `partial` in the
  same discussion thread (an `@asynccontextmanager`-decorated generator function itself cannot be
  written as a lambda, since lambdas can't contain `yield` — but a lambda wrapping a *call* to an
  existing lifespan function, for the same argument-currying purpose `partial` addresses, is
  structurally possible and was named as an alternative). Not independently confirmed with a real
  third-party example in the time available for this pass — noted as plausible-but-unverified.
- **APIRouter's own `lifespan=`** — a real FastAPI maintainer discussion thread flags that
  lifespan support behaves differently (more restricted) on `APIRouter` than on `FastAPI` itself.
  Not resolved further in this pass; worth a specific check before assuming router-level
  `lifespan=` behaves identically to app-level for detection purposes.

### `on_startup=` / `on_shutdown=`

- **List of callables is the type-mandated shape, not an edge case.** Confirmed directly from
  the parameter's own type annotation in `fastapi/applications.py`:
  `Sequence[Callable[[], Any]] | None`. A bare single identifier is not even the typical shape
  here the way it is for `lifespan=` — the parameter is a sequence by design, so real usage is
  `on_startup=[fn]` (a one-element list, still a list) or `on_startup=[fn1, fn2]`. A detector
  built only for "value is a bare identifier" would **structurally miss this parameter's normal
  usage entirely**, not just an unusual variant of it.

### `@app.on_event(...)`

- Decorator-shaped, not a keyword-argument-value shape at all. **This belongs conceptually with
  sub-capability 1's already-shipped decorator-detection mechanism** (`EntryPointDetector`'s
  `detectDecoratorRoutesAndTasks`, feeding `inferDecoratorRole` in
  `typeDecoratorInheritanceBuilders.ts`), not with sub-capability 2's keyword-argument scanner —
  a scoping clarification this research surfaced that the build-decision report's framing
  ("`lifespan=`, `on_startup=`, …") didn't make explicit. Adding an `inferredRole` case for
  `app.on_event`/`router.on_event` decorator names would be a smaller, more natural extension of
  the *already-shipped* mechanism than new keyword-argument-scanning logic.

## 3. False-edge risk, assessed per shape rather than assumed away

- **`lifespan=<bare identifier>`**: the lowest-risk shape found. The ASGI lifespan protocol
  unconditionally invokes whatever is passed as `lifespan=` at process startup — there is no
  framework-side conditional dispatch to worry about, unlike the generic "any function-valued
  keyword argument" case the build-decision report rejected. The real risk that *is* findable
  here: **conditional reassignment before the call site** —
  ```python
  if DEBUG:
      lifespan = debug_lifespan
  else:
      lifespan = prod_lifespan
  app = FastAPI(lifespan=lifespan)
  ```
  A scanner resolving "the identifier `lifespan`" against "any definition of that name in the
  file" without control-flow awareness could produce an edge for a branch that isn't actually the
  one in effect, or produce two edges where only one is real for a given run. This is a real,
  narrower version of the same "static analysis can't see runtime conditionality" risk the
  build-decision report already named for the generic case — narrower because it only applies
  when a name has multiple candidate definitions, not to every keyword-argument value in the
  codebase.
- **`lifespan=<instance variable>`** (the manager-library pattern): resolving the identifier is
  safe (it does get invoked), but a naive implementation that stops at "found the identifier,
  drew the edge" would be **incomplete, not wrong** — it would correctly show that *something*
  starts up at the `FastAPI(...)` call site, but the actual registered sub-lifespans
  (`@manager.add`-decorated functions elsewhere in the file) would still show zero inbound edges,
  reproducing a smaller version of the exact gap issue #3 exists to close. Scoping this shape
  in would mean also detecting `@manager.add`-style registration, a second, different decorator
  pattern — real additional scope, not covered by "resolve the bare identifier."
- **`lifespan=partial(fn, ...)`**: no false-*edge* risk once correctly parsed (the wrapped
  function `fn` genuinely is what gets invoked), but a real false-*negative* risk for any v1 that
  only recognizes bare identifiers — this shape would be silently skipped, not incorrectly
  resolved.
- **`on_startup=[fn1, fn2]`**: same false-negative risk as `partial` for a bare-identifier-only
  scanner — worse, since this is the *type-mandated default shape* for this parameter, not a rarer
  variant, so a v1 handling only bare identifiers would miss on_startup/on_shutdown edges
  essentially always, not occasionally.
- **`@app.on_event(...)`**: same risk profile as sub-capability 1's already-shipped, anchored
  decorator matching — low, for the same reasons already documented in
  `ISSUES_3_5_BUILD_DECISION_2026-09-07.md` and `ISSUES_3_ROUTE_DECORATOR_EDGES_2026-09-07.md`.

## 4. The verified `(library, keyword)` list

| entry | shape(s) confirmed in real use | confidence | caveat |
|---|---|---|---|
| `fastapi.FastAPI(lifespan=<bare identifier>)` / `APIRouter(lifespan=<bare identifier>)` | bare identifier → in-file `@asynccontextmanager` function (dominant, real, matches CraftConnect exactly) | **High** for this one shape | Conditional-reassignment risk named above; `APIRouter`'s own lifespan support is reported as behaving differently and wasn't independently verified this pass |
| `fastapi.FastAPI(lifespan=partial(<identifier>, ...))` | call-expression wrapping a bare identifier (real, community-documented pattern for parameterized lifespans) | **Medium** — real pattern confirmed, but only one indirection level checked; not verified against a broad sample | Needs explicit `partial(...)`-unwrapping logic, not just identifier resolution |
| `fastapi.FastAPI(lifespan=<instance variable>)` | identifier resolving to a class instance, not a function (real, via `fastapi-lifespan-manager`) | **Medium** — real, but sourced from one incidentally-discovered library, not a broad sample | Resolving the identifier alone is incomplete; the real invoked functions are registered separately via a second decorator pattern (`@manager.add`) |
| `fastapi.FastAPI(on_startup=[...])` / `fastapi.FastAPI(on_shutdown=[...])` | list literal of identifiers (type-mandated shape, confirmed in FastAPI's own source) | **High** that this is the real shape; **not yet designed** how to resolve it | Deprecated but confirmed still functional; a bare-identifier-only implementation would miss this parameter's normal usage almost entirely, not as an edge case |
| `@app.on_event("startup"/"shutdown")` / `@router.on_event(...)` | decorator, not a keyword argument | **High** that it's still functional (changelog-confirmed, no later removal found) | Belongs with sub-capability 1's decorator mechanism, not sub-capability 2's keyword-argument scanner — a scoping correction, not a caveat on the pattern itself |
| `app.add_event_handler("startup"/"shutdown", fn)` | not sampled | **Unverified** | Current functional status not independently confirmed this pass |

## Verdict: not yet scopeable for a confident single implementation pass

**Real uncertainty remains, and it's larger than "verify one keyword list" — the shapes found
split into at least three materially different resolution problems, not one.** Naming precisely
what's still missing:

1. **The bare-identifier case (`lifespan=lifespan`) is genuinely ready to scope now.** It is the
   dominant real shape, matches CraftConnect's own motivating case exactly, reuses sub-capability
   1's already-shipped bare-identifier resolution logic directly, and its one named risk
   (conditional reassignment) is narrow and already understood. **This alone could be implemented
   with confidence** as a small, additive extension of the existing edge type — no further
   research needed for this specific shape.
2. **`on_startup=`/`on_shutdown=`'s list-of-callables shape is a materially different, larger
   scope than the bare-identifier case, not a variant of it.** It needs list-literal parsing
   (walk each element, not just the keyword's direct value), and — because it's the parameter's
   *default*, type-mandated shape rather than a rare form — skipping it isn't a minor gap, it's
   skipping the parameter's normal usage almost entirely. This needs its own design pass, not
   an extension of the bare-identifier resolver.
3. **`partial(...)`-wrapping and instance-variable resolution (`fastapi-lifespan-manager`-style)
   are real but were found via incidental web search, not a systematic sample** — real enough to
   name and design around, not yet verified broadly enough to be confident they're the *only*
   other real shapes, or how common each actually is relative to the dominant bare-identifier
   case. A v1 could reasonably choose to support only the bare-identifier shape and explicitly
   decline these (documented as a known gap, the same honest-scoping pattern used elsewhere in
   this engagement) rather than block on resolving them.
4. **`@app.on_event(...)`'s continued functionality is confirmed, but its exact current
   implementation location in FastAPI's own source was not found in this pass** — not a blocker
   for detection logic (which only needs to recognize the decorator *name* at a call site, the
   same way sub-capability 1 already does, regardless of how FastAPI implements it internally),
   but a loose end worth closing before writing a confidence-claiming report section about it.
5. **`add_event_handler()`'s current status is genuinely unverified**, not just uncaveated —
   should not appear in a shipped keyword list without independent confirmation it still works.
6. **No real third-party sampling was possible in this environment.** Every real shape beyond
   the bare-identifier case rests on FastAPI's own official sources plus two incidentally-found
   real artifacts, not a systematic multi-repository sample. A future pass with working code-
   search access (an authenticated `gh` session, or a working Sourcegraph/grep.app query) could
   materially strengthen confidence in how common each non-bare-identifier shape actually is
   before committing implementation effort to it.

**Recommendation, precise rather than a blanket verdict**: scope and build the bare-identifier
`lifespan=` case now — it is real, dominant, well-understood, and directly closes issue #3's
original motivating example. Treat the list-of-callables (`on_startup=`/`on_shutdown=`) and the
`partial`/instance-variable shapes as explicitly separate, not-yet-scoped follow-on work, each
needing its own design pass rather than being folded into "the same feature, once we get to it."
This is the same kind of differentiated, non-blanket call the build-decision report made between
sub-capability 1 and 2 — applied one level deeper, inside sub-capability 2 itself.
