# Claude Code prompt: research real FastAPI registration-keyword patterns for #3 sub-capability 2

Read `ISSUES_3_5_BUILD_DECISION_2026-09-07.md`'s "Sub-capability 2" section first. **This is
evidence-gathering only — no code changes to `src/` in this pass.** The build-decision report
concluded a framework-specific `(library, keyword)` list is the right shape for keyword-argument
registration edges, but explicitly flagged that it needs real per-pattern verification this
engagement hasn't done yet. This prompt's job is to close that specific gap so a future
implementation pass can be scoped with confidence, the same evidentiary standard every shipped
fix in this engagement has been held to.

## What to actually determine

1. **Enumerate FastAPI's real, current registration mechanisms for startup/shutdown/lifespan.**
   Fetch FastAPI's actual current documentation (don't rely on training-data memory — APIs and
   recommended patterns shift) to confirm: the `lifespan=` keyword argument to
   `FastAPI(...)`/`APIRouter(...)` (the current recommended approach); the older
   `@app.on_event("startup"/"shutdown")` decorator style (deprecated but confirm whether it's
   still functional and how commonly it still appears in real code); and
   `app.add_event_handler("startup", fn)`. Note which are current vs. deprecated-but-live.

2. **Sample real usage shapes, not just the documented ideal.** Look for real, in-the-wild
   examples of each pattern — real open-source FastAPI application code (not FastAPI's own
   library source, not toy documentation snippets), aiming for a meaningful sample across
   multiple independent codebases if your environment has a way to search/browse public
   repositories. **If it doesn't**, say so explicitly rather than presenting a thin sample as
   broad validation, and fall back to the most rigorous alternative available: FastAPI's own
   official example repository, its test suite (which exercises real usage patterns), and its
   documentation's own code samples — treated explicitly as a narrower evidence base than real
   third-party usage, with that limitation disclosed in the report.

3. **Catalog the concrete shapes actually found**, not just the one CraftConnect already showed
   (`lifespan=lifespan`, a bare identifier). For each pattern from step 1, determine: is the
   value always a bare single identifier, or does it commonly appear as a list of callables
   (`on_startup=[fn1, fn2]`), a lambda, a `functools.partial`, a bound method reference
   (`self.something`), or an inline function definition? For each shape found, assess how
   resolvable it is back to an in-file function definition using static analysis alone (a bare
   identifier is easy; a list, a lambda, or a partial each need different handling).

4. **Assess false-edge risk per shape, honestly, the same way the build-decision report reasoned
   about the generic version of this problem.** For each concrete `(keyword, shape)` pattern
   found: is there a real, findable case where this same keyword holds a function reference that
   is NOT unconditionally invoked by the framework (conditionally reassigned, environment-gated,
   stored for introspection rather than invocation)? If you can't rule this out for a given
   shape from static evidence alone, say so rather than assuming it's safe.

5. **Produce the actual verified `(library, keyword)` list** the build-decision report named as
   the necessary input before implementation. Each entry should carry: the keyword pattern, the
   shape(s) it commonly takes in real code, a confidence level, and any caveat found in step 4.

## Explicit boundaries

- No implementation. No changes to `programGraphBuilder.ts`, `entryPointDetector.ts`, or any
  other `src/` file. This is a research report, not a prototype.
- Don't re-litigate whether a framework-specific list is the right approach — that decision is
  already made in the build-decision report. The open question is what the list should actually
  contain, backed by real evidence.
- If real third-party sampling isn't feasible in this environment, don't stretch a documentation-
  only review into a false claim of broad validation — disclose the narrower evidence base
  plainly, the same way this engagement has disclosed every other sampling limitation (e.g., the
  #5 investigation's honest "2 independent data points" disclosure).

## Deliverable

One report: the verified registration-keyword list with confidence/caveats per entry, the
concrete shapes catalogued per pattern, and an explicit verdict — is sub-capability 2 now
scopeable for a confident implementation pass, or does real uncertainty remain (e.g., "the
list-of-callables form needs its own resolution logic, not just a bare-identifier lookup, and
that's a materially different and larger scope than the single-identifier case")? Name precisely
what would still be missing if the answer is "not yet," the same way every other honest
non-fix-ready verdict in this engagement has been handled.
