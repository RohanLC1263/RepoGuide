# T-006: SCIP/LSP resolution precision vs our call graphs (including Java)

> **Note 2026-12-01 (T-010):** the `scip` CLI and scip-java now live in the `scip-code` GitHub organisation (`scip-code/scip`, `scip-code/scip-java`); scip-typescript and scip-python are still under `sourcegraph`. Record the organisation and version you install. For the optional Part 3, `oraios/serena` is GPL-3.0-or-later (only its `src/solidlsp` layer is MIT), so use `microsoft/multilspy` (MIT) or a direct language-server client, not Serena. Also record each indexer's peak RSS against C2 and the time to re-index after a one-file change (P4). Source: `docs/design/research/RQ-02-code-resolution-precision.md`.

- **Phase:** Redesign phase 2 (evidence)
- **Goal metric:** call-edge precision and recall of compiler-grade resolution (SCIP indexers, optionally a language server's call hierarchy) against our program graph and call_graph_v1, on the same adjudicated samples, plus the cost (index time, memory, toolchain needs). Also the first Java measurement (risk R3). Feeds the code-resolution ADR.
- **Recommended model:** Opus
- **No product code changes. No model runs.**

## Inputs
- Stage-1 precision work: `docs/engineering-log/GRAPH_PRECISION_2026-10-31.md`, `eval_data/graph_precision/` (seeded samples and adjudications for diskcache, ws, tinydb), the 15 ground-truth call-graph edges.
- Requirements C2, C4, C5 in `docs/design/REQUIREMENTS.md`.

## Rules
- Tools are installed outside the repo (a scratch tool folder or global npm/pip), never added to `package.json`. Record exact tool names and versions. Only official packages: `@sourcegraph/scip-typescript` (or its current scip-code successor), `scip-python`, `scip-java`, and the `scip` CLI. Optional: `typescript-language-server`, `pyright` for call hierarchy.
- Agenda is sealed: not used.
- Memory: check free RAM before each index; stop and report if it drops below 1 GB.
- Explicit paths for git add; no push; stale-lock check; `git --no-optional-locks`.

## Part 0: pre-register
`docs/design/research/T-006_PREREGISTRATION.md`: how a SCIP index is turned into caller-to-callee edges (references to callable symbols occurring inside the body range of another callable; state the rule for methods, constructors, imports and dynamic calls), the comparison method, the adjudication rule (reuse stage 1's TRUE/FALSE/UNDECIDABLE), predictions, and the refutation condition. Frozen before any index is built.

## Part 1: TypeScript/JavaScript and Python
For diskcache, ws (dev) and tinydb (held out), at the stage-1 pinned SHAs:
1. Build SCIP indexes. If an indexer needs dependencies installed or a project config (tsconfig, a virtualenv), do it in the clone outside the repo, and record what was needed. That requirement is itself a finding (a user would need the same).
2. Derive call edges. Measure on the stage-1 samples: for each sampled edge adjudicated TRUE, does SCIP confirm it; for each FALSE edge, does SCIP reject it; recall on the 15 ground-truth edges (verifyClient included).
3. Draw a fresh seeded sample of 40 SCIP-derived edges per repo, adjudicate them by reading the call site, and report SCIP precision with Wilson intervals.
4. Cost: wall time, peak memory, disk size, failures.

## Part 2: Java (first measurement)
Pick one public Java repo of 20k to 100k lines with a standard Maven or Gradle build, not used before (record the SHA and why). Build our index (current build, no comprehension) and a scip-java index. Draw seeded samples of 40 edges from our program graph and 40 from SCIP, adjudicate, and report precision for both, plus whether our tree-sitter extraction produces usable logical units and facts for Java (counts by unit and fact type, parse status). If scip-java needs a build that fails or does not fit memory, say so and stop that part.

## Part 3 (optional, if time): language-server call hierarchy
For one Python and one TS repo, query incoming/outgoing calls through a language server for the ground-truth subjects and compare with SCIP and our graphs.

## Part 4: verdict (evidence only)
A table per repo and language: our program graph, call_graph_v1, SCIP (and LSP if done): precision, recall on ground truth, unresolved share, cost, toolchain needs. Then: is compiler-grade resolution clearly better, on which edge kinds, and is its cost acceptable under C2 and C4 (monorepo scale)? Options for the ADR: tree-sitter only, SCIP as an optional precision layer when the toolchain is present, or SCIP as primary. State what one adjudicator and 40-edge samples can and cannot show.

## Output and Definition of Done
- `docs/design/research/T-006_SCIP_LSP_PRECISION.md`, the preregistration, samples and adjudications under `eval_data/graph_precision/scip_2026-11/` (no absolute paths), scripts under `scripts/`.
- Report `docs/tasks/T-006-scip-lsp-precision.report.md`; `docs/BUILD_LOG.md` line; ledger rows for new findings (Java extraction gaps especially).
- Clones and tool caches outside the repo; nothing under `src/` changed.
- One commit with explicit paths: `docs: T-006 SCIP/LSP precision measurement`. Then `git status --short`.
