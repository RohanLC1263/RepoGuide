# Symbol-hint extraction gap for vague questions: root cause and design constraints

**Date:** 2026-09-09
**Scope:** Investigation only, no code changes. Follow-up to
`ISSUES_3_QUERY_INTENT_CONSOLIDATION_2026-09-09.md`, which found that `program_graph` now
correctly gets *selected* for Q2/Q6 (the routing fix) but returns 0 items for both, because the
symbols it's asked to look up don't resolve to anything.

## Root cause, precise

`extractSymbolHints()` (`evidencePlanner.ts:196-205`):

```ts
function extractSymbolHints(query: string): string[] {
    const tokens = query.split(/[^a-zA-Z0-9_]/).filter(t => t.length > 2);
    const hints = new Set<string>();
    for (const t of tokens) {
        if (!STOPWORDS.has(t.toLowerCase())) {
            hints.add(t);
        }
    }
    return Array.from(hints);
}
```

`STOPWORDS` (`evidencePlanner.ts:5-9`) is a 28-word list — articles, auxiliary verbs, question
words (`the`, `is`, `does`, `can`, `what`, `where`, ...). It contains nothing resembling a general
English vocabulary filter. Any token over 2 characters that isn't one of those 28 words becomes a
"symbol hint" — for Q2 ("Where's the actual entry point — where do I start reading?"), that's
`['actual', 'entry', 'point', 'start', 'reading']`, none of which are identifiers.

These hints flow into `ProgramGraphProvider.retrieveGraphEvidence()`
(`programGraphProvider.ts:118-197`), which calls `this.graphStore.getNodesBySymbol(target)` for
each one — a literal symbol-name lookup against the graph. Generic English words don't match real
graph nodes, so `program_graph` legitimately runs (routing is fixed) and legitimately finds
nothing (symbol resolution is not).

## A constraint this fix must respect, found in the surrounding code

`retrieveGraphEvidence()` has an inline comment (`programGraphProvider.ts:120-131`) documenting
that a previous version of this exact mechanism had a *looser* fallback —
`queryTermsForGraph(request.query)` — that sub-token-split identifiers (`"BaseAgent"` →
`"Base"`, `"Agent"`) and matched bare fragments against unrelated real graph nodes (e.g. a node
literally named `agent` in an unrelated file), contaminating both chat answers and a numeric
blast-radius score with fabricated-looking dependents. **That fallback was deliberately removed.**

This matters directly for this task: the naive fix — "loosen `extractSymbolHints` to catch more
words" — is the same direction of change that already caused a real contamination regression once
in this exact code path. Any fix here needs to move in the opposite direction (be more precise
about what counts as a real symbol candidate, or validate candidates against the actual index
before they reach the graph), not simply expand what counts as a hint.

## Design options, not yet chosen

1. **Shape-based filtering in `extractSymbolHints`.** Prefer tokens that look like identifiers —
   camelCase, PascalCase, `snake_case`, dotted paths, tokens containing a digit or underscore —
   over plain lowercase dictionary words. Doesn't require a dictionary; a token like `entry` or
   `reading` has no identifier-shaped structure to key on, while `MissionOrchestratorAgent` or
   `get_dependents` does. Risk: many real single-word identifiers (`lifespan`, `main`) are also
   plain lowercase words with no distinguishing shape — this alone won't fully solve it.
2. **Validate candidates against the real symbol index before they become graph targets** (at
   plan time, or as a pre-filter inside `ProgramGraphProvider`). If a "hint" doesn't resolve to
   any real symbol, drop it rather than querying the graph with it — consistent with this
   engagement's established "no edge over a wrong edge" default for ambiguous resolution
   (`ISSUES_3_LIFESPAN_EDGES_2026-09-07.md` used the same principle for a different graph gap).
   This doesn't produce false positives the way loosening would; it can only ever produce fewer,
   more precise hints.
3. **A distinct resolution path for `orientation`-classified questions specifically**, independent
   of lexical hint matching. "Where's the entry point" isn't asking about a literal identifier
   named "entry point" — it's asking a category question this codebase already has structured
   data for: `entry_points.json`, built by the Sept 7 framework-registration work
   (`ISSUES_3_ROUTE_DECORATOR_EDGES_2026-09-07.md`, `ISSUES_3_LIFESPAN_EDGES_2026-09-07.md`).
   For `orientation`-intent questions, querying that index directly (independent of whatever
   words appear in the question) may be more appropriate than trying to extract a symbol from
   the question text at all.

Options 1 and 2 are not mutually exclusive and likely both have value; option 3 is a different,
possibly-complementary mechanism specific to one intent type, not a full replacement for 1/2.
None of the three is validated here — this report stops at root cause and constraints, per the
same research-before-implementation discipline used for the FastAPI registration-pattern work.

## What this pass did not do

No code changes. No live testing of any candidate fix. No decision made between the three options
above — that's implementation work, scoped to the companion prompt
(`CLAUDE_CODE_PROMPT_2026-09-09d_FIX_SYMBOL_HINT_EXTRACTION.md`).
