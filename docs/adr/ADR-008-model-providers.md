# ADR-008 Model providers: local and cloud behind one interface, opt-in, disclosure, keys

**Status:** Proposed (2026-12-03). **Task:** T-011. **Requirements:** C1, C3, C7, R4, non-goals (no hosted service, no cloud without opt-in); ledger #88, #108. **Decision D9.** The recommendation part is conditional on T-013 and the providers' terms.

## Summary for the owner

RepoGuide keeps working fully with the model on your laptop (Ollama), and that stays the default: nothing leaves the machine. A user can switch on a cloud model for one workspace, with their own key, after a dialog that names the provider, says exactly what will be sent (the question, short code excerpts, the answer), and links the provider's terms. Each cloud answer has a "see what was sent" link. The index, the facts, the checking and the small helper models always stay local, and background work never goes to the cloud. Before any of this ships, the bug that puts your local folder path and user name into internal ids must be fixed, because those ids would otherwise be sent. Which cloud provider, if any, RepoGuide recommends is open: T-013 measures how much a cloud model helps, and NVIDIA's free endpoints are for evaluation only until you (with legal advice) have read their current terms.

## Context

- **Today** [source, GAP C1/C3]: every model call goes to Ollama through Ollama-specific endpoints and options: `streamChat` → `/api/chat` with `num_ctx`, `num_gpu`, `seed`, `keep_alive`, model reset (`ollama/inferencer.ts:18-135`); intent via `/api/generate` (`query/intentClassifier.ts:134`); embeddings `/api/embeddings` (`ollama/embedder.ts:26`). Non-loopback Ollama needs the machine-scoped `repoguide.allowRemoteOllama` (`health/ollamaUrlSafety.ts:5-25, 69-78`; `package.json:119-129`); the MCP server hard-codes localhost (`mcpServer.ts:304`). No telemetry (AB 5.2).
- **Privacy defects** [ledger #88, #108]: evidence ids embed absolute local paths and the user name (`symbolIndexProvider.ts:124`, `chunkHasher.ts:13`, `hybridRetrievalProvider.ts:147`; GAP A1). Fix scheduled as T-005 (backlog).
- **Local retention** [source, AB 5.3]: logs, `feedback_events.jsonl`, `last_query_evidence.json` keep questions and answers in plain text under `.repoguide/`.
- **Research** [research, RQ-09]: NVIDIA's evaluation licence says evaluation, not production; forum quotes of the API trial terms conflict on data use; ~40 requests/minute reported; free model list changes (all [pract]/[docs], terms page not retrieved). OpenRouter free tiers limited, training use depends on the downstream host. VS Code `SecretStorage` keeps keys in the OS keychain. Recommended: native Ollama client for local + one OpenAI-compatible client for cloud, no third-party SDK.

## Options considered

| | Option | Verdict |
|---|---|---|
| A | One OpenAI-compatible client for both (Ollama's `/v1` endpoint included) | One path to audit; loses native control of `num_ctx`, `num_gpu`, `keep_alive` that C2 and C7 rely on; byte equality with native unmeasured |
| B | Native Ollama client for local + one OpenAI-compatible client for cloud, behind one interface | Keeps local controls; any OpenAI-compatible provider for cloud; two small clients |
| C | Third-party multi-provider SDK | Adds a dependency to audit for telemetry and supply chain; rejected |
| D | Cloud only through the user's own proxy or gateway, nothing built in | Simplest for us; poor experience; does not meet C3's "pluggable" |

## Decision

**B**, with these contracts and rules.

```ts
interface ModelProvider {
  id: string;                                  // 'ollama-local' | 'openai-compatible:<host>'
  kind: 'local' | 'cloud';
  capabilities: { jsonSchema: boolean; seed: boolean; maxContextTokens: number };
  generate(req: ModelRequest, signal: AbortSignal): Promise<ModelResponse>;
}
interface ModelRequest {
  task: 'phrase_facts' | 'explain_open' | 'summarise_change' | 'choose_candidate';   // ADR-005
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
  schema?: object; maxTokens: number; temperature: 0; seed?: number;
}
interface ModelResponse { text: string; provider: string; model: string; modelVersion?: string;
  usage?: { promptTokens: number; outputTokens: number }; sentPayloadId?: string; }   // id of the stored "what was sent" record (cloud only)
```

1. **Default local.** `ollama-local` is the only provider until the user opts in. Embeddings, the reranker and the MiniLM embedder are always local (C3).
2. **Opt-in per workspace.** Setting `repoguide.cloud.enabled` is **workspace-state consent**, not a settings-file value a repository could ship: turning it on opens a modal that names the provider and host, lists what is sent (question, packed code excerpts with file paths relative to the repo, the computed facts, the model's answer comes back), states what is never sent (the index, other files, git history beyond the excerpts, keys, absolute paths), links the provider's terms and RepoGuide's accuracy page, and records consent with a date. Turning it off takes effect immediately.
3. **Endpoint and model are machine-scoped settings** (`repoguide.cloud.baseUrl`, `repoguide.cloud.model`), copying the `ollamaUrl` pattern, so a repository's `.vscode/settings.json` cannot redirect code.
4. **Key in `SecretStorage`** (OS keychain) via a "RepoGuide: Set cloud API key" command; never in settings, logs, telemetry exports or `last_query_evidence.json`. Scripts may read an environment variable (evaluation only).
5. **Which tasks go to the cloud:** foreground `explain_open`, `phrase_facts`, `summarise_change` only. `choose_candidate` stays local (it is tiny). Background work (annotations, any summaries) never goes to the cloud unless a separate, off-by-default setting is turned on (ADR-011). MCP tools other than `ask_repoguide` make no model call at all (ADR-010).
6. **"What was sent" view.** Each cloud call stores its exact request body (minus the key) under `.repoguide/cloud_sent/` with a byte count and the files excerpted; the answer shows "Sent to <provider>: 3 code excerpts, 4.1 KB · view". Retention: the last 50 calls, deletable with one command.
7. **Pre-send guard.** Before any cloud request, a scrubber rejects the payload if it contains an absolute path pattern (drive letters, `/Users/`, `/home/`, the workspace root) or the OS user name; the request is not sent and the user sees why. This is a backstop; the fix for #88/#108 (T-005) is a prerequisite for shipping cloud mode.
8. **Disclosure in the UI:** the status bar shows `RepoGuide: local` or `RepoGuide: cloud (<provider>)`; each answer's footer names the provider and model.
9. **Determinism (C7):** answers record provider, model and version; benchmark reports record the date, since hosted providers may not honour `seed`.
10. **What RepoGuide recommends (conditional):** by default, **no named vendor**: "bring any OpenAI-compatible endpoint you are allowed to use (your company's gateway or a paid provider whose data terms you accept)". NVIDIA's free endpoints are documented as an evaluation option for public code only, unless the owner's review of their current terms says otherwise.

## Consequences

**Good.** Local mode is unchanged and complete; cloud mode is explicit, inspectable and replaceable (R4); verification stays local and identical in both modes (C3).
**Bad.** Two clients to maintain; cloud determinism weaker; users must obtain and trust their own provider; a stored "what was sent" record is itself retained code text (local, deletable).

## Conditions and measurements

- **Prerequisite:** T-005 (repo-relative evidence ids, #88/#108) done and verified on the stored packets (0 absolute paths in 100% of packed prompts) before cloud mode ships.
- **T-013:** if the cloud models are correct on **at least 15 points** more open-class questions (Q5-Q7) than the 7B on the same prompts, the product and accuracy page present cloud mode as "stronger explanations", with both numbers. If the gain is **under 5 points**, cloud mode still ships (C3) but is described as "an alternative model", with no accuracy claim.
- **Provider terms:** a named recommendation needs the owner's written review of that provider's current data-use terms (date recorded in this ADR). Without it, Decision 10's default applies.
- **Compatibility check (proposed, small):** the same 5 stored prompts through Ollama's native and OpenAI-compatible endpoints with the same seed; if outputs are byte-identical, option A may later replace B to drop one client.

## Migration notes

- **Changed:** `ollama/inferencer.ts` becomes the `ollama-local` provider (its options unchanged); `query/intentClassifier.ts` calls through the provider; `extension.ts` model setup and startup checks gain the provider record.
- **New:** `src/model/providers/openaiCompatible.ts`, `src/model/providerRegistry.ts`, the consent dialog, the sent-payload store and the pre-send guard. Why new: no cloud client or provider abstraction exists; `ollamaClient.ts` is orphaned and Ollama-specific.
- **Kept:** `ollamaUrlSafety.ts` pattern (extended to the cloud URL), loopback default, no telemetry.
- **Docs:** README "Privacy" and VISION/CLAUDE.md project line change from "local-only" to "local by default, cloud opt-in" (listed in the T-011 report, not made yet).
