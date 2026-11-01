# As-built architecture document (pointer), 2026-11-01

**Document:** `docs/ARCHITECTURE_AS_BUILT.md`. It is the long-lived description of the code as it runs; it replaces nothing.

**Describes:** commit `909272c0c5d4acc955d5155a6f15938402f578ea`.
- Working tree at writing: no changes under `src/`, tests, fixtures, eslint or `eval_data/`. The owner's own task-workflow files (`CLAUDE.md` edit, `STATUS.md`, `docs/BUILD_LOG.md`, `docs/tasks/`) were present, uncommitted and untouched.
- `src/query/answerGate.ts` SHA-256 `b988152576f80f981b644e2a8f662534a55036beca01e886f0354e39e869c700`.
- `src/prompts/evidencePrompt.ts` SHA-256 `6df54817dc3a4f0a3b91961c23d5e97490dc04e890d6192fe54823a6130e7c4d`.
- Prompt: `CLAUDE_CODE_PROMPT_2026-11-01_ARCHITECTURE_AS_BUILT.md`.

## How it was produced

- **Read the code.** The extension activation, MCP `main()`, `QueryDispatcher`, `ExecutionPlanner`, `RetrievalOrchestrator`, the providers, `EvidencePacketBuilder`, the packer, `streamChat` and the gate. Every claim cites `file:line`. The orientation docs (freeze, conformance report, README, LIMITATIONS, ledger) were used only to know where to look.
- **Static reachability.** `scripts/arch_reachability.js` (new) builds an import graph over `src/**/*.ts`. Run it with `node scripts/arch_reachability.js [--json <file>] [--list <folder>]`.
  - Static and dynamic literal imports, re-exports and `require` are followed.
  - Type-only edges are separated.
  - The constructor-injected answer path is added as extra roots.
  - Harness entry points come from `package.json` scripts and `scripts/*.js`.
- **Runtime cross-check (not committed; a scratch script, deleted).** I loaded `out/extension.js` and `out/mcp/mcpServer.js` in Node with a stub `vscode` module and listed `require.cache`.
  - Modules loaded at runtime but missed statically: 0 for both.
  - The static-only modules are type-only files and lazily required modules.
- **One real question from stored artifacts.** `s2_ws_2` (`eval_data/runs/2026-10-31_stage2_after/ws/s2_ws_2/`, gitignored): plan, packet, packed set, captured prompts, gate.
- **One live index.** The `.repoguide/` of a benchmark-repo clone indexed earlier the same day, used for the store layout and sizes.
- **No model was run.**

## Spot-check of ten claims (re-read the cited lines after writing)

| # | Claim | Cited | Result |
|---|---|---|---|
| 1 | The extension's orchestrator gets 9 providers, `bm25Provider` among them | `extension.ts:574-584` | holds |
| 2 | `lance_store` is selected only for the documentation category | `executionPlanner.ts:760` | holds. The first draft cited `:756`; corrected to `:760` |
| 3 | Inference options `num_ctx 16384, num_gpu 99, temperature 0, seed` | `inferencer.ts:18-23` | holds |
| 4 | Packer caps 4,000 chars/item, 60 items, 50 facts, 2 annotations, 30% fact share | `evidencePrompt.ts:29-35` | holds |
| 5 | Seven blocking sites at the cited lines | `answerGate.ts:1181, 1290, 1360, 1472, 1547, 1604, 1634` | holds (all seven set `result.outcome = 'block'`) |
| 6 | "High" needs ≥ 3 applicable checks | `queryDispatcher.ts:224` | holds |
| 7 | Call-edge facts are built in the packet builder from `programGraphStore` | `evidencePacketBuilder.ts:723` | holds |
| 8 | Community clustering runs 10 s after indexing, in a `setTimeout` | `indexManager.ts:659-665` | holds |
| 9 | `architectureContextBuilder` appears twice in `extension.ts` | grep | holds (2) |
| 10 | The MCP server hard-codes `http://localhost:11434` | `mcpServer.ts:304` | holds |

**Also re-checked:** the file cap `fileWalker.ts:42` (2000), the sequential provider loop `retrievalOrchestrator.ts:53`, and RRF `k = 60` `hybridRetrievalFusion.ts:475`. All hold.

**Corrected before commit:**
- the check count (16 numbered checks, not 18);
- the "other folders" reachable-lines figure (9,174);
- the brain query-engine size (~1,450 lines);
- an Ollama-URL sentence that described the fallback backwards;
- two prompt line ranges.

## Side effect found and cleaned during the work

The runtime cross-check of `mcpServer.js` disabled `process.exit` so the module would load. Its `main()` then ran with an empty workspace path and wrote `repository_readiness.json` at the repo root. I deleted it. No other file was created (checked by mtime).

## New ledger rows

- **#105:** `BM25Provider` never selected.
- **#106:** stale tracked `.js` files in `src/`.
- **#107:** `ArchitectureContextBuilder` unused.
- **#108:** `symbol_index` ids embed absolute paths, extending #88.
