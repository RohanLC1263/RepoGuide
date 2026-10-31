# Stage 2 design: explicit call-edge facts in the prompt (ledger #91, #92)

**Date:** 2026-10-31.
- Written after the baseline run of `STAGE2_PREREGISTRATION_2026-10-31.md` and before any stage-2 code.
- The baseline answers were not adjudicated before this was written.
- Builds only on stage 1 (`GRAPH_PRECISION_2026-10-31.md`, tag `graph-precision-2026-10-31`).

## 1. What the code does today [source]

| Concern | Where | What happens |
|---|---|---|
| Graph evidence items | `src/query/programGraphProvider.ts:140-197`, item text at `:216-224` | One item per related NODE: `Graph relationship <signal> / Node / Type / File`. It never names the other end of the edge or the call line (#91). |
| Graph targets | `programGraphProvider.ts:139` | `request.targets.symbols` from the planner's symbol hints. The 2026-10-26 scoping saw raw question words (`["Cache","methods","call","_cull"]`, #92). |
| Program-graph call edges | `src/graph/programGraphBuilder.ts` `addFactEdge` | `metadata.callee` and `metadata.resolution`, but **no call-site line**; nodes carry no class name. Unresolved calls go to `graph.unresolvedCalls` (with line). |
| Graph accessor | `src/store/programGraphStore.ts` | `getDependents`/`getDependencies`, used by the MCP tools `get_dependents`/`get_dependencies` and by `ProgramGraphProvider`. Check 6c2 reads `call_graph_v1` instead (`queryDispatcher.ts:532`). |
| Packet assembly | `src/query/evidencePacketBuilder.ts:147-718` | Packet items come from retrieval plus symbol hints. Coverage and gaps are computed before the packet object is built at `:705`. |
| Packing | `src/prompts/evidencePrompt.ts:420-552` `formatPacket` | 1. Facts first, capped at `FACTS_BUDGET_SHARE` 0.3 of the budget (`:455-479`). 2. Items: a priority prefix (gap items, orientation containers, ≤2 annotations), then `packingScore` order (`:503-505`), each truncated to `MAX_ITEM_CHARS` 4,000 (`:510`). Known problems: #84 (decisive items packed away), #85 (no per-fact cap), #86 (`lexicalRelevance` on full content). |
| Prompt rules | `evidencePrompt.ts:120-139` | Rules 1-8, plus rule 9 only for lookup query types (`lookupAnswerShapeRules`, `:96-104`): a precedent for a conditional rule. |
| Gate quotes | `src/query/answerGate.ts:1244-1330` (check 3) | A double-quoted string must occur in the packet content. If a file is named near a ≥`CODE_QUOTE_MIN_LENGTH` quote, it must also occur in that real file (`:1296-1318`). |
| Gate 6c2 | `src/query/callGraphRelationVerifier.ts`, `relationClaimVerifier.ts:222-276` | Only `` `bareA` <calls> `bareB` `` with no file path within 100 chars, and names unique in `call_graph_v1`. |

## 2. Design

**One new module, `src/query/callEdgeFacts.ts`.** It is called from one place: the end of `EvidencePacketBuilder.buildPacket`, after coverage and gaps are computed, so confidence and gaps do not change. It reads only `ProgramGraphStore`, the same store MCP `get_dependents`/`get_dependencies` use. There is no new store and no new provider.

### a. When it runs, and subject targeting (#92)

**When it is a call-graph question:** the question contains a call verb or noun (`call`, `calls`, `called`, `calling`, `caller(s)`, `callee(s)`, `invoke(s/d)`), or matches `where is <X> used`. **And** at least one subject resolves. Otherwise the module returns nothing and the packet is byte-identical to today.

**Finding subjects:**
- **Candidate tokens:** identifiers in the question, either dotted (`Cache._row_update`, `Table._update_table`) or bare (`incr`, `emitClose`, `read()`).
  - Trailing `()` is stripped.
  - English question words are dropped.
  - Tokens that look like files (`storages.py`, `lib/websocket.js`) are kept separately, as file qualifiers.
- **Resolution:** only against DEFINED symbols: program-graph nodes of type function/method/class, by exact, case-sensitive name.
  - `Class.method` keeps the method whose class is `Class`.
  - A file qualifier keeps the definitions in that file.
  - A class name alone (`Cache`) is not a subject when it is only qualifying a method.
- **Ambiguity:** several definitions after qualification (`incr` on three classes) means all are kept, each labelled with its class and file, plus one line saying the name is ambiguous.
- **Cap:** at most `MAX_SUBJECTS` subject definitions.

### b. Edge facts (#91)

One packet item, type `call_graph_edges`, id `call_graph_edges`. Its file is the subject's file, so file-path checks see a real file. Content, per subject:

```
SUBJECT Cache.incr (diskcache/core.py:1018) [method]
CALLERS (resolved static call sites):
E1 CALLS caller Cache.decr (diskcache/core.py:1121) -> callee Cache.incr (diskcache/core.py:1018) [resolved: self-method]
E2 CALLS caller FanoutCache.incr (diskcache/fanout.py:219) -> callee Cache.incr (diskcache/core.py:1018) [lower confidence: unique method name]
POSSIBLE CALLERS (unresolved call sites naming incr): 1
U1 UNRESOLVED call in DjangoCache.incr (diskcache/djangocache.py:251): receiver self._cache, method incr, receiver type unknown
CALLEES (resolved static calls made by Cache.incr):
...
UNRESOLVED calls made by Cache.incr: ...
Static call sites found: 2 resolved callers, 1 unresolved; 5 resolved callees, 3 unresolved. Dynamic dispatch, callbacks and option functions may add callers or callees not listed.
```

- **Resolved callers:** inbound `calls`/`calls_method`/`instantiates` edges.
- **Resolved callees:** outbound ones.
- **Possible callers:** `graph.unresolvedCalls` entries whose callee's last segment is the subject's name.
- **Unresolved callees:** unresolved entries from the subject.
- **Duplicates collapse:** the same call site seen from a method unit, its class unit and a branch unit keeps the innermost function or method as the caller.
- **The call-site line** needs a builder change: `metadata.line` on call edges. Nodes also gain `className` (both additive).
- **With zero resolved callers** the line reads: `No resolved static callers found; M unresolved call sites name <x>.` It never says "no callers" or "nothing calls".
- **Callbacks:** the scope line always says dynamic dispatch, callbacks and option functions may add callers not listed.

### c. Edge kinds and labels

| Resolution basis (stage 1) | Label in the line |
|---|---|
| `self_method`, `same_file`, `import` (stage 1: 49/1, 39/0, 7/0) | `resolved: self-method` / `resolved: same-file` / `resolved: import` |
| `unique_method_name`, `unique_name` | `lower confidence: unique method name` / `lower confidence: unique name` |
| `variable_type`, `field_type` | `lower confidence: inferred variable type` / `lower confidence: inferred field type` |
| `super_method`, `class_member`, `module_member` (0 FALSE, but n<5) | `lower confidence: super-method` / `lower confidence: class member` / `lower confidence: module member` |
| missing (graph built before stage 1) | `lower confidence: unknown basis` |
| unresolved record | `UNRESOLVED ... receiver type unknown`, never promoted |

### d. Packing (#91)

- **Placement:** `formatPacket` packs `call_graph_edges` items in the priority prefix, right after gap items and before orientation containers.
- **Budget:** a reserved budget, `CALL_EDGE_BUDGET_CHARS`, independent of `MAX_ITEM_CHARS`. The content is built to fit it: per subject, at most `MAX_EDGES_PER_DIRECTION` lines per direction, then "... and K more" lines.
- **Non-call-graph questions:** the item is absent, so the packing order and every other path are unchanged. A packer-only replay of all 54 benchmark questions verifies this.
- **Interaction with #84-#86:**
  - The item is not truncated by `truncateItemContent`; its own cap applies.
  - It does not take part in `packingScore`/`lexicalRelevance` (#86).
  - It does not use the fact budget (#85).
  - It takes budget before the general code items, so on call-graph questions it can displace the lowest-ranked code items (#84's victims could get worse by up to the cap). This is measured in the packer replay.

### e. Prompt wording

Rule 10 is added **only when the packet holds a `call_graph_edges` item**, following the rule-9 precedent:

> 10. CALL GRAPH QUESTIONS: The CALL GRAPH EDGES item lists the static call edges RepoGuide found for the symbol(s) in the question. Answer "what calls X / what does X call" from those lines: name each caller or callee with its file:line and cite the edge id (e.g. [edge E2]). Lines marked "lower confidence" or "UNRESOLVED" must be reported as such, never as certain. If the edges do not settle the question (unresolved sites, callbacks, event listeners, dynamic dispatch, or a name defined on several classes), say "cannot determine statically" for that part. Never say a function has no callers; at most say "no resolved static callers were found". Do not put edge lines in quotation marks or code fences: restate them in prose.

**The deviation from "quote the lines" is deliberate.** An edge line is not text in any source file. A quoted edge line next to a file name would fail check 3's real-file attribution check (`answerGate.ts:1296-1318`) and block a correct answer. Gate checks are out of scope here, so the model restates the edges and cites the id instead.

## 3. Caps (from the data)

These are fixed from the stage-2 baseline indexes of the **two development repos only**, before any after-run. No tinydb statistic was used.

**Per-callee resolved-caller count** (distinct caller and callee-text pairs, function/method callers):

| Repo | p50 | p90 | p95 | p99 | max |
|---|---|---|---|---|---|
| diskcache | 2 | 8 | 8 | 19 | 30 |
| ws | 2 | 6 | 8 | 14 | 16 |

- **`MAX_EDGES_PER_DIRECTION = 12`:** covers p95 on both repos with margin; a p99 hub is cut with an "... and K more" line.
- **`MAX_SUBJECTS = 4`:** the largest shared name in the question set (`read` on 4 classes in tinydb) was not used to choose it. 4 was chosen as "a name on a base plus a few subclasses".
- **`CALL_EDGE_BUDGET_CHARS = 6000`:** about 13% of the roughly 46k-char evidence budget at `num_ctx` 16,384. The largest dev item in the no-model replay was 5,261 chars (`s2_dc_8`, two subjects).

## 4. Changes made during the no-model dev check (before any after-run)

All were found on diskcache or ws prompts rebuilt without a model (Part 3), and fixed test-first where a test was possible. The design was frozen at 13:56:01 IST. File hashes were recorded then; tinydb was only replayed after that.

1. **Call-verb detection was too broad.**
   - A bare `call`/`called` test matched 6 of 30 non-call-graph dev benchmark questions ("from the call down to", "if I call ws.send()", "After calling close()").
   - The detector now needs relation phrasing (`what/which/who … call(s)`, `does … call`, `callers/callees`, `where is … used/called`) **and** a subject that resolves to a defined function, method or class.
   - Pinned by a test listing those questions.
2. **A hyphenated header name resolved as a class.**
   - "Sec-WebSocket-Accept" yielded `WebSocket`, so a definition-location question got an edge item.
   - Identifiers next to a hyphen are no longer tokens.
3. **Repeated targets spent the per-direction cap.**
   - `handleUpgrade` calls `abortHandshakeOrEmitwsClientError` from 6 lines, which pushed `completeUpgrade` (a ground-truth edge of `ws_cg_2`) off the list.
   - Edges are now one line per caller→callee pair, listing every call-site line.
4. **Multi-hop questions got only one hop.**
   - With multi-hop wording ("in turn", "and then", "eventually", "on the way", "down to", "chain", "step by step", "end(s) up"), the subject's RESOLVED callees are added as second-hop subjects, within `MAX_SUBJECTS`.
   - Unresolved calls are never followed.
   - The phrase list is generic. `s2_ws_4` ("what does Sender.send call to get a frame written…") does not trigger it, and is left so.
5. **NOT FOUND reporting** is limited to tokens that are certainly code (dotted, snake_case, camelCase, `()`) or sit in a subject position. A capitalised sentence word is never reported.

## 4b. Design bug found in the first dev after-run (the one allowed iteration; written before re-running)

**Bug.** On diskcache `s2_dc_8` ("Does Deque.append call Cache.set?"), the edge facts held:
`E26 CALLS caller Deque.append (diskcache/persistent.py:331) -> callee Deque [resolved: same-file]`.
- Line 331 is inside Deque.append's docstring (`>>> deque = Deque()`).
- The fact extractor's regex fallback reads doctest lines as instantiations (`confidence: 'medium'`), and the program graph links them.
- Stage 1 counted these TRUE on target, but as an edge fact this is a false call presented as resolved.
- The model cited "[edge E26]" in a false "yes".

**Change (made after this was written, test-first):**
- `ProgramGraphBuilder` marks edges built from non-`high`-confidence facts (`metadata.fromRegexFallback = true`).
- `callEdgeFacts` excludes them (`isParsedCallEdge`), since they are not parsed call sites.
- The graph's other consumers are unchanged.
- **Test:** the fixture's `Deque.append` regained its real doctest lines. The new test "regression s2_dc_8 (first after-run)" failed before the change and passes after.
- **Re-runs:** both dev repos were then re-run (the iteration-1 artifacts are kept as `2026-10-31_stage2_after_iter1`), and tinydb was run once on this final design.
- **Final hashes** (21:08:06 IST): `callEdgeFacts.ts` `11c7931b…`, `programGraphBuilder.ts` `85e0766c…`, `evidencePrompt.ts` `6df54817…`, `evidencePacketBuilder.ts` `fd392936…`, `answerGate.ts` `b9881525…` (unchanged).

## 5. Known limits of this design (not fixed here)

- **Option callbacks are invisible.** `this.options.verifyClient(...)` has no repo definition named `verifyClient`. Stage 1 records an unresolved call only when some definition shares the name, so the call appears neither as an edge nor as an unresolved line. The scope line ("…option functions may add callers…") is the only signal.
- **Nested functions have no program-graph node (#93b).** Calls made inside `wrapper` or `__cache_key__` are attributed to the outer method, so edge facts name `Cache.memoize` as the caller of `args_to_key`.
- **A first hop that is unresolved stops a multi-hop answer.** `Deque.append` → `self._cache.push`: the field's type is unknown, so `Cache.push`'s own calls are not shown.
- **Check 6c2 does not engage** with the edge-fact phrasing (`STAGE2_RESULTS` Part 5).

## 6. Wiring

- `src/extension.ts` and `src/mcp/mcpServer.ts` construct `QueryDispatcher`, which constructs `EvidencePacketBuilder` (`queryDispatcher.ts:667`) with the stores, including `programGraphStore`.
- `buildPacket` calls `buildCallEdgeFactsItem` (`evidencePacketBuilder.ts`, end of `buildPacket`).
- `formatPacket`/`buildEvidenceMessagesWithTelemetry` (`evidencePrompt.ts`) pack it and add rule 10.
- No new store or provider. `ProgramGraphProvider`'s one-ended items are unchanged and still emitted.
