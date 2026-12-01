# Research synthesis: candidate target architectures

**Task:** T-010 Part C. **Date:** 2026-12-01. **Inputs:** `REQUIREMENTS_GAP_MATRIX.md` (where the code stands) and the briefs `RQ-01` to `RQ-13` in this folder. **For:** the ADRs (T-011) and the target architecture (T-012). Everything here is a proposal; no product behaviour changes until phase 4 is approved.

---

## Summary in plain words

**Where we are.** RepoGuide builds a detailed index of a project: which functions exist, which call which, the values of settings, the conditions in the code. That index is good: after the October precision fix, 95 to 100 of every 100 sampled "A calls B" links are right. But every answer is still written by a small local language model (a 7-billion-parameter model, "the 7B", that runs on the laptop), and that model often misreads what it is given. On our frozen test of 54 questions, users saw a correct answer 17 times. When we answered call questions straight from the index with a fixed sentence template, with no model at all, 19 of 28 were right with no false statements; the model got 13.

**What the research says.** Systems that do well on real repositories narrow down step by step (project, then file, then function) instead of handing the model a large pile of code, and they check claims against an outside source of truth rather than asking the model to check itself, which measurably does not work. Making text simpler tends to make it less accurate, and readability formulas (scores based on sentence and word length) do not predict whether people understand. So any "plain" version needs its own fact check and real readers. Large-scale code search keeps per-file indexes on disk and updates one file at a time; nothing holds the whole project in memory.

**What we recommend (tentatively).** Architecture 1, "**compute first, explain plainly, check everything**":
1. Questions the index can answer (where is X, what calls X, what is the default of X, what happens if Y) are answered from the index by small dedicated answerers, in under 2 seconds.
2. The model's job is to say those facts in plain words, keeping the one or two terms people need (the function name, the concept such as "exponential backoff", meaning the wait doubles after each try) and explaining them.
3. Every sentence that names code is checked against the index before it is shown. The label says what was checked ("Checked against the code"), not how many tests ran.
4. Open questions ("how does this module work") still use the model, with the claims checked or marked "not checked".
5. Big projects are indexed one file at a time on disk, starting with the area you work in, with a fast text search over the rest, and RepoGuide always says what it has not read yet.
6. The cloud model is an option the user switches on, with a clear notice of what is sent.

**What we do not know yet.** How many of our questions the index can answer at all (T-008), whether a stronger compiler-based index helps, especially for Java (T-006), where the current design breaks on large projects (T-007), whether the 7B can produce checkable structured claims (T-009), how much a cloud model adds (T-013), and whether plain openings stay correct and understandable (T-014). Those six measurements decide between the architectures below.

---

## 1. Candidate target architectures

### Architecture 1: Compute first, the model explains, every claim checked (recommended)

**Components and data flow.**
```
question ─▶ Router (intent + slots; index-backed symbol resolution; 3B only to choose among index candidates)
   ├─ structured (Q1-Q4, Q8, Q9) ─▶ Typed answerers over the index ─▶ Result {facts, unresolved, status}
   │                                         │
   │                                         ├─▶ Template opening (no model)  ──┐
   │                                         └─▶ optional model rephrase ─▶ Faithfulness check ─┤
   ├─ flow (Q5) ─▶ answerers assemble ordered calls + conditions ─▶ model phrases ─▶ claim check ─┤
   ├─ open (Q6, Q7) ─▶ one retrieval layer (hierarchical narrowing, hybrid lexical+vector, rerank)
   │                    ─▶ small packed context ─▶ model (claims-first or prose+extract, per T-009) ─▶ claim check ─┤
   └─ changes (Q10/U2) ─▶ diff ─▶ unit mapping ─▶ change facts ─▶ model summary ─▶ check ─┤
                                                                                             ▼
                    Renderer: plain opening (1-3 essential terms explained) → details → code locations → caveats in user words
                    Label from verified-claim coverage; typed abstention ("not in the code" / "not indexed yet" / "cannot be determined statically")
Index (per-file, on disk): lexical/symbol tier for the whole repo; units, facts, one program graph (tree-sitter base + optional SCIP edges with basis), embeddings, area-first
Model calls: one foreground-first queue; providers = native Ollama (local) or OpenAI-compatible (cloud, opt-in)
```

**How it meets the requirements** (rows in the gap matrix): T1, T2 by computing structured answers (RQ-01; GO evidence); T3, Q9 by typed abstention and an index-wide existence check (RQ-06); T4, T6 by verified-claim labels (RQ-05, RQ-06); T5 because deterministic answers do not pass through pattern checks that false-block (#72, #73); T7 to the extent of the deterministic ceiling plus the open classes (T-008 decides); T8, T9 by layered answers and a symbolic faithfulness check (RQ-10); C1, C3 by the provider split (RQ-09); C4, P3, P4 by per-file disk stores and area-first indexing (RQ-03); C5 by Java units plus optional SCIP (RQ-02); P1 by answerers; P6 by the queue (RQ-08); U1 by the templated opening; U2 by the change pipeline (RQ-11).

**Keeps:** extraction, facts, the program graph and its precision fixes, `callEdgeFacts` resolution and description, `EvidencePacketBuilder`'s targeted retrieval, the reranker, the gate's file/quote checks (for open answers), the evaluation harness and retained-artifact practice, the MCP data tools (they become the answerers' public face), the `ollamaUrl` safety pattern.
**Changes:** the planner (routing to answerers), the packer (small, facts-first), the prompt (phrasing and claims), the badge (verified-claim coverage), rendering (layered, caveats after), stores (per-file tables instead of whole-repo JSON), the save path (per-file), `streamChat` (behind a queue and a provider interface), the daily brief (into the U2 pipeline).
**Removes:** `call_graph_v1` as a second graph; the duplicate provider retrieval; the Q&A cache generation, the 10 unread brain builders, community summaries (until a measured reader exists); mentor insights appended after the gate (#111); absolute paths in evidence ids (#88/#108).
**Effort:** large (several months of tasks), but incremental: each answerer can ship and be measured alone; the old path stays for unrouted classes until the new one measures better (principle 7).
**Main risks:** the deterministic ceiling may be well below 80% overall (R2, T-008); misrouting produces confident partial answers; the store redesign for scale is the largest single piece of work (R1).

### Architecture 2: Model-led, structured claims, verified (keep the shape, change the contract)

**Components and data flow.** Keep "retrieve → pack → model writes → verify", but: one retrieval layer, small facts-first packing, and the model always emits schema-constrained claims (or prose plus extraction); a verifier checks each claim against the index; the answer is rendered from verified claims with an "unverified" section. No typed answerers; the graph and facts reach the user only through the model's claims. A cloud model is the expected way to raise accuracy.

**Meets:** T2, T4, T6 through verification (if T-009 shows the claims are checkable); T8/T9 through the same renderer and checker; C1/C3 as in Architecture 1. **Does not meet** P1 (every answer waits for the model) or U1 in local mode; T1 depends on the model reading the facts correctly, which stage 2 showed the 7B does not (S2: +1 correct with the right edges in every prompt).
**Keeps** more of today's pipeline (planner categories, packet builder, gate as the verifier's home). **Changes** the output contract and packing. **Removes** the same dead weight as Architecture 1.
**Effort:** medium. **Main risks:** the 7B cannot produce reliable claims (T-009 negative) and the design then needs the cloud model to be useful, which conflicts with "local by default" as the main experience; latency.

### Architecture 3: Tool server plus navigating agent (MCP-first)

**Components and data flow.** RepoGuide becomes mainly a precise, local tool server: index, graph, facts, typed answerers and the claim checker exposed as MCP tools (the seven existing tools grow into a complete set). Answers come from an agent loop that calls those tools: a capable external agent the user already has (an AI coding assistant), or, inside VS Code, a cloud model in a tool loop, with the local 7B limited to a fixed, scripted flow (Agentless-style stages, no free agent loop). RepoGuide's own chat panel shows tool results and the agent's checked answer.

**Meets:** C4 well (agents navigate instead of packing); accuracy with strong models (LocAgent: 92.7% file-level localisation with a fine-tuned 32B); C6 naturally. **Weak on:** C1/C3 local-default experience (a 7B is a poor free-form agent; graph-query writing by small models is unreliable, RQ-01), C7 determinism, P1/P2, T8 (the agent writes the prose).
**Keeps** the index and MCP server; **changes** RepoGuide's chat into a client of its own tools; **removes** most of the packing and prompt machinery.
**Effort:** medium for the tool surface, high for a good in-product agent loop. **Main risk:** RepoGuide's distinct value (clarity, honesty, local) moves into someone else's agent, whose wording and claims RepoGuide cannot control.

### Comparison

| | Arch 1 compute first | Arch 2 model-led claims | Arch 3 tool server + agent |
|---|---|---|---|
| T1 structured ≥ 80% | Likely, up to the T-008 ceiling | Depends on the model | Depends on the agent's model |
| T2 zero false structured claims | By construction (index precision) | If verifier is strong | Only if the agent's claims are checked |
| T6 "verified" ≥ 95% | Yes for computed answers | If T-009 positive | Hard |
| T8/T9 clarity | Template + checked rephrase | Checked renderer | Agent's prose |
| P1 < 2 s | Yes | No | No |
| C1 local default works fully | Yes | Weakened if the 7B fails T-009 | Weak |
| C4 monorepo | Needs store redesign | Same | Agent navigation helps |
| Effort | Large, incremental | Medium | Medium-high |
| Fits measured evidence (S2, GO) | Best | Partly | Partly |

The three are not exclusive: Architecture 1's answerers and checker are exactly the tools Architecture 3 would expose, so choosing 1 keeps 3 open for external agents through MCP.

---

## 2. Which measurements decide, and changes to the planned tasks

| Measurement | Decides | What result points where |
|---|---|---|
| **T-008** coverage | 1 vs 2; size of T7 risk | High FULL share on Q1-Q4 → Arch 1. Low FULL share because of extraction gaps → Arch 1 with extraction work first. Low because questions need runtime knowledge → T7 target review with the owner (R2) |
| **T-009** claims-first | Model role for open classes in Arch 1; viability of Arch 2 | VERIFIED claims ≥ 95% correct and usable coverage → claims-first for Q5-Q7. Negative → Arch 2 out for local mode; Arch 1 uses prose + "not checked" labels for open answers |
| **T-013** cloud replay | How much the model limits accuracy; Arch 2/3 in cloud mode | Cloud fixes most "misread with code present" cases → model quality is the bottleneck for open classes; computing still wins for structured classes (determinism, P1, cost) |
| **T-014** plain language | D10 format and method | Template/verified-facts openings faithful and restatable → Arch 1 renderer; 7B rewrites unfaithful → templates only in local mode |
| **T-006** SCIP/LSP | D2 | SCIP precision clearly above the post-fix tree-sitter graph → optional SCIP layer; Java numbers decide whether tier-1 Java needs SCIP |
| **T-007** scale | D3 effort and order | Which stores break first at 200k / 1M / 5M lines; confirms or refutes the per-file store redesign as the first scale step |

**Changes made to task files not yet run** (each has a dated note at its top):
- **T-007:** use the existing `repoguide.maxIndexedFiles` setting (`package.json:186`) instead of a patched scratch copy (the task assumed no setting existed); record first-run commit ingestion on a long-history repo (#110); report store sizes and load times per store so per-file vs whole-repo stores are visible.
- **T-009:** add a third arm, "prose, then convert to the claim schema", because format-restriction research predicts the one-step JSON arm may lose accuracy on flow and explain questions; keep the reasoning/quote field before each value.
- **T-013:** before sending anything, read and record the current NVIDIA API Trial terms on the account (data-use clause) and the rate limit shown on the account page, and confirm with the owner that public-repo evaluation is within them.
- **T-014:** make the reader restatement test the primary clarity measure and the readability formula secondary; cap the opening at 1-3 essential terms; use a symbolic faithfulness check first and NLI only for paraphrased behaviour; record the reader profile.
- **T-008:** also record, per question, the class the current regex planner assigns (`queryType` → category) next to the pre-registered class, to measure routing accuracy for D1 at no extra cost.
- **T-006:** note that scip-java and the scip CLI moved to the `scip-code` GitHub organisation, and that Serena is GPL-3.0 (only its `solidlsp` part is MIT), so only multilspy or a direct language-server client is acceptable for Part 3.

**Measurements not covered by any planned task** (proposed for after phase 2, not started): a packer-only replay comparing the current packer with a small facts-first packer (RQ-04); an embedder recall comparison (RQ-04); a retrieval ablation for deterministic module summaries (RQ-07); P2 latency with and without background work (RQ-08); a change-digest spike on 10 real commits (RQ-11).

---

## 3. Open questions for the owner

1. **The 80% overall target.** If T-008 shows the index can answer, say, half the benchmark questions outright, do we lower the overall target, or keep it and accept that reaching it needs the cloud model?
2. **Which cloud provider do we recommend to customers?** NVIDIA's free endpoints are described as for testing and evaluation, and their terms on data use are unclear. Do we recommend any provider, or only support "bring your own OpenAI-compatible endpoint"?
3. **Can RepoGuide require a build toolchain?** Compiler-grade indexing (SCIP) for Java needs a working Maven or Gradle build on the user's machine. Is "better answers when your build works" acceptable, or must tier 1 work without any build?
4. **Cutting background work.** May we stop the Q&A cache, the unread "brain" builders and community summaries now (no answer reads them), and bring summaries back only if a measurement shows they help?
5. **Who is the "non-specialist" reader for the plain opening?** A product manager, a new developer, or a support engineer? The clarity test and the term list depend on it.
6. **Ownership questions.** Research on what developers ask shows "who knows this area?" is a frequent need. Should it become an eleventh question class (from git history), or stay out?
7. **Monorepo coverage message.** When only part of a large project is indexed, is it acceptable to answer "callers in the indexed packages are …, and 14 more possible matches in packages not indexed yet", or should RepoGuide refuse until the area is indexed?
8. **Uncommitted changes in the digest.** Should the change digest include work that is not committed yet (common with AI agents), even though it changes during the day?
9. **Voice and other people's voices.** For the later voice feature, do we limit it to the user's own push-to-talk voice and get a legal review before anything else?
10. **A second adjudicator.** For any public claim or paper, will you or someone else independently grade a sample of answers, so we can report agreement between two people?
