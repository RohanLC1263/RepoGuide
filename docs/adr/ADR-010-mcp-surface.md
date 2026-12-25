# ADR-010 MCP surface (U4): precise facts and a claim checker for other AI assistants

**Status:** Proposed (2026-12-03); sections 1-4 implemented 2026-12-14 in T-025 except `evaluate_condition` and depth 2; `check_claims` implemented 2026-12-25 in T-026 (`docs/tasks/T-026-check-claims.report.md`) (`docs/tasks/T-025-mcp-v2-tools.report.md`; envelope schema `docs/mcp/envelope.schema.json`). **Task:** T-011. **Requirements:** U4 (first release), C1, C6, C7, P1, T2, T6; positioning (section 0); freeze "MCP is a facade over the canonical engine"; ledger #7, #45, #46.

## Summary for the owner

AI assistants such as Claude Code, Cursor or Copilot can connect to RepoGuide through MCP (a standard way for assistants to call tools). With this ADR they can ask RepoGuide for exact facts (where is X defined, who calls X, what is the default of Y, what changed since this morning) and, new, ask it to **check claims** they are about to make ("X is only called from signup" → "No: 3 callers, here they are"). These tools use the same answerers and the same checker as RepoGuide's own chat, run entirely on the laptop, make no model call, and say clearly when something cannot be determined or is not indexed yet. Tool outputs carry a version number so assistants are not broken by changes.

## Context

- **Today** [source, AB 2.1, 4.3]: a stdio MCP server (`mcpServer.ts`) with 7 tools: `ask_repoguide` (the full 7B pipeline, `:449`), `gather_evidence` (`:460`), `retrieve_raw_evidence` (`:483`), `get_dependents` (`:495`), `get_dependencies` (`:506`), `get_facts` (`:517`), `get_last_chat_evidence` (`:528`). The data tools make no model call. The server never builds an index; it asserts readiness (`mcpServer.ts:262`). It declares itself as version `"0.0.1"` (`:434`) while `package.json` is `0.1.0` (new ledger #114). Raw tools carry no staleness flag (#7). `ask_repoguide`'s description warns the local model inverts branch logic (`:449`).
- **Shared pipeline** [source]: `ask_repoguide` calls the same `QueryDispatcher` as chat (`mcpServer.ts:585`), satisfying C6 and the freeze.
- **Positioning** [research, PR]: of 15 products checked, none documents acting as a fact-checker for other assistants; U4 accepted by the owner 2026-12-03.

## Options considered

| | Option | Verdict |
|---|---|---|
| A | Keep the 7 tools, document them better | Misses U4's claim checking and typed answers |
| B | **Typed fact tools + `check_claims` + `get_changes`, on the shared answerers and checker; keep the useful existing tools as aliases for one version** | Meets U4; one implementation shared with chat |
| C | Expose a generic graph query tool (Cypher-like) | Assistants would write queries we cannot check; wrong-but-valid queries (RQ-01); rejected |
| D | Make RepoGuide an agent behind one `ask` tool | Hides the precise facts assistants need; model-dependent; rejected for U4 |

## Decision

**B.** Every tool below is a thin adapter over the answerers (ADR-001), the checker (ADR-006), the briefing (ADR-009) and coverage (ADR-003). No tool except `ask_repoguide` calls a model; no tool calls the network.

### 1. Tool set (first release)

| Tool | Input | Output | Shares |
|---|---|---|---|
| `find_definition` | `symbol`, optional `file` | `AnswererResult` (`locate`) | Q1 answerer |
| `get_callers` / `get_callees` | `symbol`, optional `file`, `depth` (1-2) | `AnswererResult` (`relations`) | Q2 answerer; replaces `get_dependents`/`get_dependencies` (kept as deprecated aliases for one minor version) |
| `get_value` | `symbol` | `AnswererResult` (`value`) | Q3 |
| `evaluate_condition` | `symbol` or `file:line`, `inputs` | `AnswererResult` (`condition`) | Q4 |
| `check_existence` | `description` or `symbol` | `AnswererResult` (`existence`) with typed abstention | Q9 |
| `get_impact` | `symbol` | `AnswererResult` (`impact`) | Q8 |
| `get_changes` | `ChangeBase`, `includeWorkingTree` | `Briefing` without model summaries | U2 pipeline |
| `check_claims` | `claims: string[]` (sentences) **or** structured `CodeClaim[]`, optional `context_symbol` | per claim: `verdict`, `evidence`, `correction`, `reason` | ADR-006 checker |
| `get_coverage` | — | `CoverageNote` + index snapshot | ADR-003 |
| `ask_repoguide` | `question` | `RenderedAnswer` + `CheckReport` | the chat path (local model only; never cloud from MCP) |
| `gather_evidence`, `get_facts`, `retrieve_raw_evidence`, `get_last_chat_evidence` | as today | as today + `schema_version`, `snapshot`, `stale` flag (#7) | kept |

### 2. `check_claims` contract

```ts
interface CheckClaimsRequest { claims: string[] | CodeClaim[]; context_symbol?: string; }
interface ClaimVerdict {
  claim: string;
  verdict: 'confirmed' | 'contradicted' | 'not_found' | 'not_indexed' | 'cannot_determine' | 'not_checkable';
  evidence: ComputedFact[];      // what the index says, repo-relative file:line
  correction?: string;           // template sentence stating what the code says, for 'contradicted'
  reason?: string;               // for cannot_determine / not_checkable, in plain words
}
interface CheckClaimsResponse { schema_version: string; snapshot: string; coverage: CoverageNote; results: ClaimVerdict[]; }
```
Example (illustrative): claim "`notifyUser` is only called from `signup`" → `contradicted`, evidence: three callers with file:line, correction "`notifyUser` has 3 callers: `signup` (…), `resetPassword` (…), `inviteMember` (…)". A claim about callers outside the analysed area returns `not_indexed` with the count of possible matches, never `confirmed`.

### 3. Common output envelope and versioning

- Every tool result is JSON with `schema_version` (semver of the tool's output schema, starting at `2.0.0` for the redesigned tools), `snapshot` (index generation + HEAD sha + working-tree hash), `coverage`, and `stale: boolean` when the files involved changed after indexing (#7).
- All paths repo-relative; no evidence ids with absolute paths (#88/#108).
- The server reports its real version from `package.json` (fixes #114).
- **Compatibility rules:** adding fields is a minor change; renaming or removing a tool or field is a major change, announced by a `deprecated` note in the tool description for at least one minor release; tool descriptions state the abstention states so assistants handle them.
- Response size limits as today (#46): lists are capped with a `truncated` count.

### 4. Index availability

The MCP server still reads the index the extension builds (no index building in the MCP process in the first release). When no index exists or the area is not analysed, tools return `not_indexed` with a plain message ("Open this folder in VS Code with RepoGuide installed to build the index"), never an error string. A headless index command is listed as a follow-up (an owner question: is it needed for terminal-only assistant users in the first release?).

## Consequences

**Good.** U4 delivered by the same code as chat (C6, principle 5); assistants get typed, checkable facts and honest abstentions; RepoGuide's value (precision, honesty) is exposed without depending on the assistant's wording.
**Bad.** More tools to document and keep stable; assistants may over-trust `confirmed` (the definition from ADR-006 must be in the tool descriptions); users of terminal-only assistants still need VS Code once to build the index.

## Conditions and measurements

- **U4 claim set (ADR-012):** `check_claims` ships when, on a pre-registered set of claims (true and false, drawn from real assistant answers on the public benchmark repos), **0** false claims are `confirmed` and **at least 90%** of true checkable claims are `confirmed`; `contradicted` verdicts hand-audited (at most 1 false contradiction in 20).
- **P1:** each fact tool under 2 s on the benchmark repos after the index is ready.
- No planned measurement changes the tool set; T-006 changes only which edges count as precise.

## Migration notes

- **Changed:** `src/mcp/mcpServer.ts` tool table (from `:447`) and handlers (`:585-797`); server version (`:434`).
- **New:** tool adapters for the new tools (thin; the logic lives in answerers, checker, briefing).
- **Deprecated (one minor version):** `get_dependents`, `get_dependencies` (aliases to `get_callers`/`get_callees`).
- **Kept:** stdio transport, localhost-only Ollama for `ask_repoguide` (`mcpServer.ts:304`), `gather_evidence` and its UI resource.

## Addendum 2026-12-03 (Cowork): platform changes to account for before acceptance
- **MCP specification 2026-07-28.** The protocol is now stateless (no initialize handshake or session; state passed explicitly, for example as handles returned by one tool and passed to another); Roots, Sampling and Logging are deprecated; extensions include MCP Apps (stable) and Skills, Server Cards and Tasks (beta) (https://blog.modelcontextprotocol.io/posts/2026-07-28/). Proposal: target this revision for the U4 tools, check the current TypeScript SDK support, and evaluate MCP Apps for showing the briefing and checked answers as an interactive view inside other assistants.
- **VS Code Language Model Tools API.** Extensions can register tools that Copilot agent mode calls automatically, with access to VS Code APIs, while MCP servers run outside VS Code; chat participants are marked deprecated for the Copilot harness (https://code.visualstudio.com/api/extension-guides/ai/tools). Proposal: expose the same answerers and checker as language model tools from the extension as well as through MCP, sharing one implementation, so Copilot users get U4 natively.
