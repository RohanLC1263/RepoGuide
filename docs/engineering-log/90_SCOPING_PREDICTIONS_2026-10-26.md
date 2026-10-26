# Ledger #90 scoping: pre-registered predictions

**Written 2026-10-26, before opening any call graph, packet or retained prompt for these questions.**
Inputs: the question text and frozen ground truth only (`eval_data/benchmark/ground_truth_{diskcache,ws}.json`).
Not edited after the analysis; mtime is stated in the main report.

**How blind this is, stated honestly:** I adjudicated these drafts on 2026-10-25, so I know their verdicts and
the cause codes I assigned then (`adjudication.json`). I have not looked at what the call graph contains or
which graph facts reached the prompt, which is what these predictions are about. The predictions about the
graph (G1 vs G2, and the graph-only answer) are close to blind. The predictions about the model (G3) are not.

**Scope:** the 10 development-repo questions (diskcache, ws). The 5 sealed agenda predictions are written at the
same moment in `90_SCOPING_SEALED_APPENDIX_2026-10-26.md` and are never used to choose a design.

**Codes:**
- **G1:** the graph lacks the true edge (extraction or resolution gap: dynamic dispatch, decorators,
  callbacks, attribute calls on another object, ambiguous same-name methods).
- **G2:** the graph has the edge, but it never reached the prompt.
- **G3:** it reached the prompt and the model misread it.
- **G4:** the question needs more than edges (conditions or ordering across functions).

## Predictions

| qid | Truth (edges) | Dominant failure | Graph-only answer vs frozen truth | Reasoning |
|---|---|---|---|---|
| `dc_cg_1` | `set`, `add`, `incr`, `push` call `self._cull` | **G3** | **CORRECT** | `_cull` is a unique name and every call is `self._cull(...)` in the same class, so a name-based resolver should find all four |
| `dc_cg_2` | `Cache.decr` → `self.incr` | **G3** | **PARTLY or silent** | `incr` and `decr` exist on `Cache`, `FanoutCache` and `DjangoCache`; a resolver that gives up on ambiguous names (#52) may drop or misattribute the edge |
| `dc_cg_3` | memoize's `wrapper` → `self.get`, `self.set`, `__cache_key__` → `args_to_key` | **G1** | **PARTLY** | `wrapper` and `__cache_key__` are nested functions; `get`/`set` are defined on many classes. Expect `args_to_key` found, `get`/`set` ambiguous or attributed to `memoize` rather than `wrapper` |
| `dc_flow_1` | `set`: `Disk.put`/`Disk.store`, SELECT, `_row_update`, `_cull`, in order | **G4** | n/a | needs ordering and the existing-row branch, not just edges |
| `dc_flow_2` | `cull`: `expire`, policy-`none` early return, `volume()` loop in batches of 10 | **G4** | n/a | needs a condition (policy none), a loop bound and a constant |
| `ws_cg_1` | `close()` and `senderOnError` call `setCloseTimer` | **G3** | **CORRECT** | plain module-level function calls with a unique name |
| `ws_cg_2` | `handleUpgrade` → `shouldHandle`, `verifyClient` (option callback), `completeUpgrade` | **G3** | **PARTLY** | `shouldHandle` and `completeUpgrade` are `this.` method calls with unique names; `verifyClient` is `this.options.verifyClient(...)`, a callback no static graph resolves (G1 for that edge) |
| `ws_cg_3` | `WebSocket.send` → `this._sender.send`, `sendAfterClose` | **G1** | **PARTLY** | `sendAfterClose` is a plain unique function; `this._sender.send` is an attribute call on another object whose method name collides with `WebSocket.send` itself |
| `ws_flow_1` | `close` → `_sender.close`, CLOSING + `setCloseTimer`, `socket.end()` condition, timer destroys | **G4** | n/a | ordering plus the end() condition |
| `ws_flow_2` | `send` compress default/forced off, `Sender.send` threshold only under no_context_takeover, threshold 1024 | **G4** | n/a | a cross-function condition plus a constant |

**Predicted dev split:**
- G1 2, G2 0, G3 4, G4 4, of 10.
- Graph-only call-graph answers: 2 CORRECT, 4 PARTLY (one possibly silent), 0 WRONG, of 6.

## Refutation condition

The prediction that the call-graph failures are mainly the model's, not the graph's (G3 over G1/G2), is refuted
if, on the 6 dev call-graph questions, the true edges are missing from the indexed graph for 3 or more (G1),
or present in the graph but absent from the prompt for 3 or more (G2).
