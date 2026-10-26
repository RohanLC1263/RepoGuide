# Claude Code prompt: confirm the #3 lifespan fix actually changes the real chat/MCP answer

Read `ISSUES_3_LIFESPAN_EDGES_2026-09-07.md` first. That report live-verified the fix at the graph
API layer only — `getDependents('lifespan')` returning the new `frameworkInvokers` edge via a
direct, explicit graph query. **It did not re-run the original natural-language question that
this whole issue was root-caused from and confirm the real chat/MCP answer actually changed.**
That's the one thing still missing before this can honestly be called closed end to end. No
further graph/detector changes in this pass — this is verification only, against the already-
shipped code.

## Background — the original symptom this is supposed to fix

The source questions are in `craftconnect_new_developer_questions_2026-09-06.md` (in the
CraftConnect workspace folder, not this repo). The two most relevant: **Q2** ("Where's the actual
entry point — where do I start reading?") and **Q6** ("What environment variables does this
actually need to boot, and what happens if I'm missing one?") — both touch `app/main.py`'s
`lifespan()` function directly. The original cross-verification of this test run
(`REPOGUIDE_CRAFTCONNECT_ANSWER_VERIFICATION_2026-09-06.md`, in this repo) found an
overgeneralization about `GEMINI_API_KEY` being required at boot, tied to the broader vocabulary-
gap finding that `lifespan()` scored 460th of 1072 candidates for retrieval — essentially
invisible to the evidence pipeline for any question that should surface it.

## What to actually verify

1. **Confirm `programGraphProvider.ts` is a live input to real answer generation, not just to
   the MCP `get_dependents` tool.** The implementation reports describe it as "the real
   `EvidenceProvider` that feeds `RetrievalOrchestrator`" — trace this concretely: does a chat/
   `ask_repoguide` query about `lifespan` actually route through `programGraphProvider.ts` and
   pick up the new `graph_framework_lifespan_dependency` signal as part of its evidence packet, or
   is that provider only invoked for certain query types/strategies that this specific question
   might not route through? Read the real strategy-routing logic
   (`strategyRouter.ts`/`queryDispatcher.ts`) rather than assuming the wiring applies universally.

2. **Re-run Q2 and Q6 for real** — through whichever real interface is available in this
   environment (chat, or the MCP `ask_repoguide` tool directly) against CraftConnect's real,
   already-indexed repo. Capture the actual answer text and its cited evidence/references.

3. **Also ask a more pointed derivative question that isolates the original failure directly**:
   something like *"What does `lifespan()` do at startup, and does it validate the Gemini API
   key?"* — closer to the specific vocabulary-gap case (`validate_gemini_config`/`lifespan`) named
   in the original root-cause investigation than Q2/Q6 are on their own.

4. **Check what the evidence packet actually contains for these questions now**, not just what
   the final answer text says — use `retrieve_raw_evidence`/`gather_evidence` or equivalent
   internal instrumentation to confirm whether `app/main.py`'s real `lifespan()` function is now
   present in the packet, and whether it's present *because of* the new framework-invocation
   signal specifically (check the evidence item's `retrieval_signal` field for
   `graph_framework_lifespan_dependency`) or for some other unrelated reason (e.g., it was already
   retrievable via lexical match on the word "lifespan" in the question itself, which would mean
   this specific fix isn't actually the thing making it appear).

5. **Compare against the original failure, honestly.** Does the answer now correctly describe
   `lifespan()`'s real role (agent wiring at startup per Q2's own verified note) without the
   original `GEMINI_API_KEY`-required overgeneralization? If the answer is already correct for a
   reason unrelated to this fix (e.g., the question's own wording happens to lexically match), say
   so plainly — that would mean the graph fix is real and correctly built, but isn't the thing
   actually responsible for fixing the user-visible symptom, which is an important distinction to
   report honestly rather than credit the wrong mechanism.

## Deliverable

One report: the real answer text and evidence packet for Q2, Q6, and the pointed derivative
question, before/after framing where possible (if the fix can be toggled or the prior graph state
reconstructed — otherwise, clearly state that only "after" is observable and note that
limitation), and an explicit verdict — does the shipped graph fix demonstrably change the real
answer a developer would see, or does it only change what `getDependents()` reports when queried
directly? If the chat/MCP answer path doesn't yet benefit from this signal for a concrete, named
reason (e.g., a routing/strategy gap), say so precisely rather than assuming the wiring "should"
work because the code exists.
