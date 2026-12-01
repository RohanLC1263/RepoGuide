# RQ-09 Model providers: local and cloud

**Task:** T-010 Part B. **Date:** 2026-12-01. **Feeds:** D9 (providers). **Requirements:** C1 (local default, explicit cloud opt-in, disclose what is sent, user's own key, no telemetry), C3 (pluggable; must not depend on one provider staying free), C7, risk R4; ledger #88/#108.

**Labels:** [peer], [docs], [pract], [mkt] as in RQ-01. No legal advice is given here; terms are summarised as published and flagged for review.

## Problem

All model calls go to Ollama through Ollama-specific endpoints and options (`/api/chat`, `/api/generate`, `num_ctx`, `num_gpu`, `keep_alive`, model reset) [source, `inferencer.ts:18-135`, `intentClassifier.ts:134`]. There is no provider interface, no key handling and no disclosure surface. The requirements now allow a cloud model as an explicit opt-in. Evidence ids still embed absolute local paths and the user name (#88, #108), which would be sent to a cloud provider as they stand.

## Options

**A. One OpenAI-compatible chat interface for both.** Ollama exposes an OpenAI-compatible endpoint (`/v1/chat/completions`, with `response_format` for JSON schema) [docs]; NVIDIA's API catalog, OpenRouter and most hosted providers speak the same protocol. One client, a provider record (base URL, model, key reference, local/cloud flag), and provider-specific options isolated behind it.

**B. Keep the native Ollama client for local, add an OpenAI-compatible client for cloud.** Two clients behind one internal interface (`generate(messages, {schema, maxTokens, seed})`).

**C. A third-party multi-provider SDK** (for example a LangChain-style abstraction or the Vercel AI SDK).

## Providers and their terms

- **NVIDIA API catalog (build.nvidia.com).** OpenAI-compatible endpoints for many hosted models. I could not retrieve NVIDIA's own "API Trial Terms" page. What I found:
  - NVIDIA's developer-programme and evaluation licences say evaluation offerings are for internal test and evaluation, not production. [docs] https://developer.download.nvidia.com/licenses/NVIDIA_Software_and_Model_Evaluation_License_Agreement.pdf (this is the evaluation licence for software and models; its application to the hosted API trial is my inference, not stated on the page).
  - An NVIDIA forum thread quoting the API Trial Terms says the trial is for testing and evaluation, and flags a clause allowing prompts and outputs to be used to improve NVIDIA products; another thread quotes text limiting use to providing the service. The two readings conflict. [pract, user posts] https://forums.developer.nvidia.com/t/api-trial/385386; https://forums.developer.nvidia.com/t/clarification-on-trial-api-use/334275
  - Rate limit: ~40 requests per minute is reported by users and, per secondary sources, referenced by an NVIDIA moderator; NVIDIA tells users to read their own limit on their account page; credits were replaced by rate limits in 2025; free endpoints are a subset of models and can be retired. [pract/mkt] https://freellmapi.co/nvidia-nim-rate-limit; https://aliteq.com/nvidia-build-free-hosted-models
  - **Implication:** suitable for evaluation (T-013, T-014) on public repositories only; not something to ship as the default cloud option for customer code until the owner (with legal review) has read the current terms on the account page, especially the data-use clause.
- **OpenRouter** (an aggregator): free variants limited per day (pricing page: 50 requests/day without credits) and per minute; whether a prompt may be used for training depends on the downstream provider; a "no training" account setting routes only to providers that do not train, and some free models then have no eligible host. [docs] https://openrouter.ai/docs/faq; https://openrouter.ai/docs/limits. A third-party count found 9 of 19 free models hosted by providers that may train on prompts. [mkt]
- **Customer's own paid provider** (any OpenAI-compatible endpoint, including an in-house gateway): the customer's contract governs data use. This is the case enterprise customers need.

## Disclosure, opt-in and key handling

- **Keys:** VS Code's `SecretStorage` (`context.secrets`) stores secrets in the OS keychain, works in remote setups, and is the documented alternative to putting keys in settings (which can be committed). [docs/pract] https://www.eliostruyf.com/protect-api-auth-keys-keeping-out-vscode-settings; residual risk: any installed extension runs in the same host. Never log keys; read an environment variable only for scripts (T-013 already does this).
- **Opt-in pattern:** per-workspace switch, off by default; the first time it is turned on, a dialog names the provider and host, states that code excerpts, the question and the answer are sent, links the provider's terms, and records consent in workspace state. Machine-scoped settings for the endpoint (the existing `ollamaUrl`/`allowRemoteOllama` pattern, `package.json:119-129`, is the model to copy: a repository's own settings must not be able to redirect code to a host it chooses).
- **"What is sent" view:** the exact request body for the last cloud call, viewable from the answer (the evidence export, `last_query_evidence.json`, already records the packet; the view is the prompt as sent). Show byte count and the files excerpted.
- **Practice elsewhere:** Cline says it collects request data only when Cline-provided keys are used; Continue requires no sign-in when the user brings a key or a local model. [docs] https://cline.bot/privacy; https://docs.continue.dev/faqs. Neither page is a full statement for the bring-your-own-key case.
- **Before any cloud call:** fix #88/#108 (repo-relative evidence ids); never send background work (annotations, summaries) to the cloud unless separately enabled; keep embeddings and reranking local (C3 says small helpers stay local).

## Fit with constraints

| | C1 | C3 | C7 | Effort |
|---|---|---|---|---|
| A one OpenAI-compatible client | Disclosure is one code path | Any provider; Ollama included | `seed` support varies by provider; record it | Medium |
| B native local + OpenAI cloud | Two paths to audit | Same | Native Ollama keeps `seed`/`num_ctx` control | Medium |
| C third-party SDK | Adds a dependency that also must be audited for telemetry | Broad | Varies | Low-medium, plus supply-chain review |

## Risks

- Determinism (C7) is not guaranteed by hosted providers even at temperature 0; benchmark reports must record provider, model version and date.
- Free endpoints change models and limits without notice (R4); the design must treat the provider as replaceable and keep all verification local.
- Employers often forbid sending code to third parties; the product must be fully useful in local mode.

## What to measure to decide

- **T-013**: how much accuracy a cloud model adds on the stored prompts (the size of the prize).
- Compatibility check: run the same 5 stored prompts through Ollama's OpenAI-compatible endpoint and the native one, compare outputs byte for byte with the same seed (C7). Not in any task; small.

## Tentative recommendation

**B behind one internal interface**: keep the native Ollama client for local (it exposes the controls determinism and the 8 GB floor need), add one OpenAI-compatible client for cloud, no third-party SDK. Cloud off by default per workspace, machine-scoped endpoint, keys in SecretStorage, a consent dialog naming the provider and what is sent, a "view what was sent" link on each cloud answer, background work never to the cloud by default. Treat NVIDIA's free endpoints as an evaluation tool for public repositories until the owner has reviewed the current trial terms (data-use clause) with legal advice. **Confidence: high** on the interface and opt-in shape; the choice of a recommended cloud provider is **open** (owner question).
