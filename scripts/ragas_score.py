#!/usr/bin/env python3
"""
RAGAS-based accuracy scorer for RepoGuide.

Consumes a RAGAS-schema JSONL file (one {question, answer, contexts, ground_truth}
object per line) produced by the harness-extension export described in
docs/ACCURACY_EVALUATION_METHODOLOGY.md, scores it with the real `ragas` package,
and writes a summary report (overall + per-question-type breakdown) as both JSON
and a human-readable Markdown table.

Judge model: a SECOND model, architecturally distinct from the local
qwen2.5-coder:7b model RepoGuide uses to generate answers -- using the same model
to both answer and judge would be self-evaluation bias. Four judge providers are
supported, chosen per-run via --judge-provider, because the right one differs by
what's being evaluated:

  - `ollama`   -- fully local, no external call at all, no free-tier quota limits
                  to worry about. Weakest judge quality of the three.
  - `gemini`   -- Google AI Studio free tier (gemini-2.5-flash: nominally-documented
                  10 RPM / 250 RPD / 250K TPM, but LIVE-MEASURED 2026-09-10 against a
                  real project/key: the real daily cap hit was 20 RPD, not 250 -- a
                  real `429 RESOURCE_EXHAUSTED` with
                  `quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
                  quotaValue: '20'` came back after only 8 of 132 judge-jobs in a
                  22-question pilot run. This is a DIFFERENT, orthogonal constraint
                  from the RPM-bursting bug the rate limiter below fixes -- no amount
                  of request pacing can prevent a hard per-day quota from running out,
                  it can only control how fast you get there. Whether 20 RPD is
                  specific to that project/key or a broader change to Gemini's actual
                  free tier was not determined; check https://aistudio.google.com/
                  directly rather than trusting either number blindly. Frontier-class
                  judge quality when quota allows a call through. IMPORTANT: Google's
                  free tier explicitly uses free-tier inputs/outputs to improve its
                  models -- fine for a PUBLIC repo like axios, wrong choice for
                  evaluating a private one, since retrieved code context is what
                  gets sent to the judge. **Retired for axios 2026-09-10** after the
                  20 RPD wall made it impractical -- see `nvidia` below, now used for
                  axios instead. Left in the script (still a legitimate choice for a
                  public repo if the daily-quota reality is acceptable for a given run).
  - `groq`     -- Groq's free tier (e.g. openai/gpt-oss-120b: 30 RPM / 1,000 RPD /
                  8,000 TPM / 200,000 TPD, per Groq's own rate-limits docs). Groq's
                  terms prohibit training on your inputs, free or paid, which made it
                  the original choice for a PRIVATE repo like CraftConnect. **Retired
                  for CraftConnect 2026-09-10** (see `nvidia` below), after two
                  separate real problems found in one day: (1) the original judge
                  model, `llama-3.3-70b-versatile`, was deprecated by Groq (per Groq's
                  own `/docs/deprecations` page) and started hard-failing with
                  `model_not_found` 404s partway through a real scoring run -- fixed by
                  switching to `openai/gpt-oss-120b`, Groq's own top-listed migration
                  recommendation; (2) once that model actually ran at scale,
                  CraftConnect's packed judge requests (25-33K tokens each) immediately
                  413'd against Groq's flat 8,000 TPM ceiling -- a structural
                  incompatibility no amount of request pacing can fix, since a single
                  request already exceeds the per-minute budget. Groq's only free
                  models with more TPM headroom (groq/compound, compound-mini: 70K TPM)
                  are agentic systems with built-in live web search/code execution --
                  disqualifying for a private repo's judge (risk of leaking code into
                  third-party search queries) and for RAGAS methodology (the judge must
                  reason from the given context only, not the open web). Left in the
                  script as a supported provider -- still a legitimate choice for a
                  repo whose packed contexts fit under 8K tokens/request.
  - `nvidia`   -- NVIDIA's hosted API catalog (build.nvidia.com / NIM, OpenAI-compatible,
                  `https://integrate.api.nvidia.com/v1`), free via the NVIDIA Developer
                  Program, no card required. Adopted 2026-09-10 as axios's judge after
                  Gemini's real 20 RPD wall made that provider impractical for a
                  65-question run, then ALSO adopted for CraftConnect the same day after
                  Groq proved structurally unable to handle its request sizes (see `groq`
                  above). **Privacy caveat for CraftConnect specifically, disclosed not
                  defaulted past**: NVIDIA's own docs describe free-tier requests as
                  processed statelessly with no training on prompts/responses, but at
                  least one independent report disputes this for free-tier usage
                  specifically, and the conflict could not be resolved by further
                  research. This is weaker than Groq's unambiguous no-training terms --
                  the property CraftConnect's judge was originally chosen for. Surfaced
                  to the user as an explicit decision (not silently defaulted); the user
                  chose to proceed with NVIDIA accepting this caveat. **Rate limit,
                  looked up directly rather than assumed
                  from Gemini/Groq's numbers**: NVIDIA does not publish an official RPM/RPD
                  figure on a docs page (confirmed absent from both `docs.nvidia.com`'s NIM
                  API reference and build.nvidia.com's own catalog pages) -- the real,
                  well-corroborated number comes from NVIDIA's own developer forum, where
                  numerous independent free-tier users report hitting 429s at exactly
                  **40 RPM** and request a bump to 200 RPM, and an NVIDIA moderator's reply
                  confirms the ceiling exists and cannot be increased on the free tier
                  ("There is no official way to circumvent this rate limit... on that same
                  tier") without disputing the 40 RPM figure. No published daily (RPD) or
                  per-minute-token (TPM) cap was found anywhere, unlike Gemini's explicit,
                  hard-hit 20 RPD -- meaning the practical risk profile here is materially
                  different: a real per-minute ceiling to pace under, but no known sudden
                  daily wall. Judge model: **`nvidia/nemotron-3-super-120b-a12b`**, chosen
                  and verified live 2026-09-10. The originally-intended choice,
                  `meta/llama-3.3-70b-instruct` (ChatNVIDIA's own documented default model),
                  turned out to be a trap: it's still returned by both `ChatNVIDIA.
                  get_available_models()` and the catalog's own `GET /v1/models` listing, but
                  a real `chat/completions` call against it returns `410 Gone -- reached its
                  end of life on 2026-08-26`. Six other listed 70B+/dense candidates tried
                  next (`meta/llama-3.1-70b-instruct`, `meta/llama-4-scout/maverick`,
                  `nvidia/llama-3.3-nemotron-super-49b-v1.5`, `nvidia/llama-3.1-nemotron-70b-
                  instruct`, `nemotron-4-340b-instruct`, `llama3-chatqa-1.5-70b`, `llama2-70b`,
                  `mixtral-8x22b`) each 404/410'd too -- the catalog listing simply does not
                  reflect what a given free-tier account can actually invoke; the only way to
                  know is a live probe. `nvidia/nemotron-3-super-120b-a12b` is what a live
                  probe (real `chat/completions` calls, not the catalog listing) confirmed
                  actually responds on this account: NVIDIA's current-generation Nemotron 3
                  line, a 120B-total/12B-active MoE reasoning model -- larger and newer-
                  generation than the requested "Llama 3.1/3.3-70B-class or better" floor,
                  and architecturally distinct from both `qwen2.5-coder:7b` (the generator)
                  and Groq's `openai/gpt-oss-120b` (CraftConnect's judge). Judge quality is
                  otherwise untested by this project, same caveat as the Groq switch below.

IMPORTANT -- this script does NOT hard-stop before exceeding either free tier's daily
quota. It throttles concurrency and retries transient failures (see run_config below),
but RAGAS's own evaluate() has no quota awareness: once a day's quota is genuinely
exhausted, every subsequent call will keep failing, get retried up to max_retries times
each (slow, not free-standing risk -- these are unbilled free-tier keys, so exhausting
quota returns errors, not charges), and RAGAS's default raise_exceptions=False means a
call that fails all its retries becomes np.nan in the results rather than stopping the
run. This script checks the NaN rate after the run and warns loudly if it's high (see
main()) specifically so a quota-exhausted run doesn't get silently reported as clean
results -- but it will NOT abort mid-run to protect your quota. If you want that
guarantee, watch the run and Ctrl-C it once you see repeated rate-limit warnings.

See docs/ACCURACY_EVALUATION_METHODOLOGY.md ("Judge model" section) for the full
reasoning and the specific per-repo choice this project made: NVIDIA for axios (public,
switched from Gemini 2026-09-10) and NVIDIA for CraftConnect too (private, switched from
Groq 2026-09-10 after Groq proved structurally incompatible -- see the `groq`/`nvidia`
provider notes above for the disclosed privacy caveat this required accepting).

Reads GOOGLE_API_KEY / GROQ_API_KEY / NVIDIA_API_KEY from a .env file in the repo root if one
exists (via python-dotenv), falling back to whatever's already in the environment. Copy
.env.example to .env and fill in real keys -- .env is gitignored, never committed.

Usage:
    pip install ragas langchain-huggingface sentence-transformers python-dotenv --break-system-packages
    # plus ONE of, depending on --judge-provider:
    pip install langchain-ollama                    # ollama
    pip install langchain-google-genai              # gemini (needs GOOGLE_API_KEY)
    pip install langchain-groq                      # groq   (needs GROQ_API_KEY)
    pip install langchain-nvidia-ai-endpoints        # nvidia (needs NVIDIA_API_KEY)

    python3 scripts/ragas_score.py \
        --input eval_data/axios_ragas_export.jsonl \
        --meta eval_data/axios_golden_ragas.json \
        --output eval_data/axios_ragas_results \
        --judge-provider nvidia --judge-model nvidia/nemotron-3-super-120b-a12b

    # CraftConnect switched from groq to nvidia 2026-09-10: Groq's free tier has no plain
    # (non-agentic) model with enough tokens-per-minute headroom for this repo's large packed
    # contexts (25-33K tokens/request vs. an 8K TPM ceiling -- a structural wall, not a pacing
    # problem). See docs/ACCURACY_EVALUATION_METHODOLOGY.md "Judge model" for the full story,
    # including the privacy caveat this switch required accepting (NVIDIA's free-tier
    # training/data-retention policy is disputed, unlike Groq's unambiguous no-training terms).
    python3 scripts/ragas_score.py \
        --input eval_data/craftconnect_ragas_export.jsonl \
        --meta eval_data/craftconnect_golden_ragas.json \
        --output eval_data/craftconnect_ragas_results \
        --judge-provider nvidia --judge-model nvidia/nemotron-3-super-120b-a12b

Notes:
- `--meta` is optional but recommended: it's the original GoldenQuestionSet JSON
  (id -> type mapping), used to produce the per-type breakdown. Without it, only
  the overall aggregate is reported.
- `--judge-model` MUST NOT be the same model RepoGuide used to generate the
  answers being scored (qwen2.5-coder:7b by default) -- this script refuses to run
  if they match, to prevent silently reintroducing self-evaluation bias. In
  practice this only matters for --judge-provider ollama; a Gemini/Groq/NVIDIA judge is
  trivially a different model already.
- Generation already happened earlier, inside RepoGuide's own harness run --
  this script only *scores* an already-produced export.
- API keys are read from the environment (GOOGLE_API_KEY for gemini, GROQ_API_KEY
  for groq, NVIDIA_API_KEY for nvidia) -- never pass them on the command line or
  hardcode them here.
"""
import argparse
import json
import sys
from pathlib import Path

# Load .env (repo root, next to this script's parent) if python-dotenv is available and the
# file exists. Deliberately soft-fails both ways -- no .env yet, or no python-dotenv installed
# -- since GOOGLE_API_KEY/GROQ_API_KEY may already be exported in the shell instead, which is
# just as valid. Real errors (key genuinely missing) are raised later, in build_judge_llm(),
# with an actionable message rather than here.
try:
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
except ImportError:
    pass


def load_jsonl(path: Path) -> list[dict]:
    rows = []
    with open(path, "r", encoding="utf-8") as f:
        for i, line in enumerate(f, 1):
            line = line.strip()
            if not line:
                continue
            try:
                rows.append(json.loads(line))
            except json.JSONDecodeError as e:
                raise SystemExit(f"{path}:{i}: invalid JSON ({e})")
    return rows


def load_type_map(meta_path: Path | None) -> dict[str, str]:
    if meta_path is None:
        return {}
    data = json.loads(meta_path.read_text(encoding="utf-8"))
    return {q["id"]: q["type"] for q in data.get("questions", [])}


def validate_rows(rows: list[dict]) -> None:
    required = {"question", "answer", "contexts", "ground_truth"}
    for i, row in enumerate(rows):
        missing = required - row.keys()
        if missing:
            raise SystemExit(
                f"Row {i} (id={row.get('id', '?')}) is missing required RAGAS "
                f"field(s): {sorted(missing)}. Every row needs question/answer/"
                f"contexts/ground_truth -- see docs/ACCURACY_EVALUATION_METHODOLOGY.md "
                f"'Harness integration' for where contexts (actual retrieved text, "
                f"not just file paths/chunk ids) must be captured from."
            )
        if not isinstance(row["contexts"], list) or not row["contexts"]:
            raise SystemExit(
                f"Row {i} (id={row.get('id', '?')}): 'contexts' must be a non-empty "
                f"list of retrieved text strings. An empty contexts list usually means "
                f"the harness-extension capture hook did not run, or retrieval genuinely "
                f"returned nothing for this question (itself worth flagging, not silently "
                f"scoring)."
            )


# Real requests_per_second to actually respect each free tier's RPM cap, not just react
# to 429s after the fact. Deliberately set BELOW the nominal RPM/60 (10/60=0.167 for
# gemini, 30/60=0.5 for groq, 40/60=0.667 for nvidia) to leave headroom for RunConfig's own
# retries -- a retry IS another request against the same per-minute budget, so pacing at the
# nominal rate still bursts past the limit the moment anything needs to retry.
_JUDGE_RATE_LIMITS = {
    "gemini": 0.12,  # ~7.2 RPM actual pace, vs 10 RPM nominal cap (see the RPD note below -- this doesn't help against a daily wall)
    "groq": 0.4,     # ~24 RPM actual pace, vs 30 RPM nominal cap
    "nvidia": 0.45,  # ~27 RPM actual pace, vs the ~40 RPM free-tier ceiling reported on NVIDIA's own developer forum (no official docs page publishes a number) -- ~68% of nominal, similar headroom margin to gemini/groq above
}


def build_judge_llm(provider: str, model: str, ollama_base_url: str):
    """Construct the langchain chat model for the chosen judge provider.

    Raises SystemExit with an actionable message on missing package or missing API key,
    rather than letting an opaque ImportError/auth error surface mid-run. For gemini/groq,
    attaches a real langchain_core.rate_limiters.InMemoryRateLimiter (token-bucket, paced
    below the provider's nominal RPM) so calls are spaced out proactively -- see the
    module docstring's IMPORTANT note on why RunConfig's max_workers/retries alone were NOT
    enough (measured: a 22-question axios pilot against Gemini ran ~76 minutes and still
    came back 95.5% NaN, because concurrency-capping plus reactive retry-after-429 doesn't
    actually respect a hard 10-requests-per-minute ceiling once retries start compounding).
    """
    import os

    if provider == "ollama":
        try:
            from langchain_ollama import ChatOllama
        except ImportError:
            raise SystemExit("Missing dependency: pip install langchain-ollama --break-system-packages")
        return ChatOllama(model=model, base_url=ollama_base_url, temperature=0)

    try:
        from langchain_core.rate_limiters import InMemoryRateLimiter
    except ImportError:
        raise SystemExit("Missing dependency: pip install langchain-core --break-system-packages")

    if provider == "gemini":
        if not os.environ.get("GOOGLE_API_KEY"):
            raise SystemExit(
                "GOOGLE_API_KEY is not set. Get a free key with no credit card at "
                "https://aistudio.google.com/apikey, then `export GOOGLE_API_KEY=...`. "
                "Remember: Gemini's free tier uses your inputs/outputs to improve Google's "
                "models -- only use this provider on a PUBLIC repo's evaluation data, per "
                "docs/ACCURACY_EVALUATION_METHODOLOGY.md."
            )
        try:
            from langchain_google_genai import ChatGoogleGenerativeAI
        except ImportError:
            raise SystemExit("Missing dependency: pip install langchain-google-genai --break-system-packages")
        limiter = InMemoryRateLimiter(requests_per_second=_JUDGE_RATE_LIMITS["gemini"], check_every_n_seconds=0.5, max_bucket_size=1)
        return ChatGoogleGenerativeAI(model=model, temperature=0, rate_limiter=limiter)

    if provider == "groq":
        if not os.environ.get("GROQ_API_KEY"):
            raise SystemExit(
                "GROQ_API_KEY is not set. Get a free key with no credit card at "
                "https://console.groq.com/keys, then `export GROQ_API_KEY=...`."
            )
        try:
            from langchain_groq import ChatGroq
        except ImportError:
            raise SystemExit("Missing dependency: pip install langchain-groq --break-system-packages")
        limiter = InMemoryRateLimiter(requests_per_second=_JUDGE_RATE_LIMITS["groq"], check_every_n_seconds=0.5, max_bucket_size=1)
        return ChatGroq(model=model, temperature=0, rate_limiter=limiter)

    if provider == "nvidia":
        if not os.environ.get("NVIDIA_API_KEY"):
            raise SystemExit(
                "NVIDIA_API_KEY is not set. Get a free key with no credit card by joining the "
                "NVIDIA Developer Program at https://build.nvidia.com/, then "
                "`export NVIDIA_API_KEY=...`."
            )
        try:
            from langchain_nvidia_ai_endpoints import ChatNVIDIA
        except ImportError:
            raise SystemExit("Missing dependency: pip install langchain-nvidia-ai-endpoints --break-system-packages")
        limiter = InMemoryRateLimiter(requests_per_second=_JUDGE_RATE_LIMITS["nvidia"], check_every_n_seconds=0.5, max_bucket_size=1)
        # base_url defaults to https://integrate.api.nvidia.com/v1 (the OpenAI-compatible NIM
        # catalog endpoint) -- not overridden here, matching ChatNVIDIA's own default.
        # max_completion_tokens=8192: the default nvidia judge model (nemotron-3-super-120b-a12b)
        # is a REASONING model -- it emits a `reasoning_content` chain-of-thought block before
        # its actual answer, and ChatNVIDIA's default token budget is too small to fit both,
        # discovered live via `LLMDidNotFinishException` failing every RAGAS job in a real pilot
        # run. A one-word "OK" test alone cost 66 completion tokens once reasoning is counted;
        # RAGAS's claim-decomposition/full-context-reasoning prompts need much more headroom.
        return ChatNVIDIA(model=model, temperature=0, max_completion_tokens=8192, rate_limiter=limiter)

    raise SystemExit(f"Unknown --judge-provider {provider!r}; expected one of: ollama, gemini, groq, nvidia")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--input", required=True, type=Path, help="RAGAS-schema JSONL export")
    ap.add_argument("--meta", type=Path, default=None, help="Original GoldenQuestionSet JSON, for per-type breakdown")
    ap.add_argument("--output", required=True, type=Path, help="Output path prefix (writes <output>.json and <output>.md)")
    ap.add_argument("--judge-provider", required=True, choices=["ollama", "gemini", "groq", "nvidia"],
                     help="Which judge backend to use. nvidia = the current choice for axios (public) "
                          "as of 2026-09-10, after Gemini's real 20 RPD wall made it impractical; "
                          "gemini = public repos, free tier trains on your data, and its real-world "
                          "daily quota may be far tighter than documented (see the module docstring); "
                          "groq = private repos (no training on data); ollama = fully local, no "
                          "external call. See docs/ACCURACY_EVALUATION_METHODOLOGY.md.")
    ap.add_argument("--judge-model", required=True,
                     help="Model name/tag for the chosen provider, e.g. "
                          "nvidia/nemotron-3-super-120b-a12b (nvidia), gemini-2.5-flash, "
                          "openai/gpt-oss-120b (groq), or an Ollama tag like llama3.1:8b. "
                          "MUST NOT be the same model used to generate the answers being "
                          "scored. For nvidia specifically: verify the model actually responds "
                          "on your account with a live call first -- build.nvidia.com's own "
                          "catalog listing includes models that 404/410 for a given free-tier "
                          "key regardless of what the listing says.")
    ap.add_argument("--timeout", type=int, default=1800,
                    help="Per-job timeout in seconds (RAGAS RunConfig.timeout). Default 1800. "
                         "One job = many judge calls when a question carries a lot of contexts; "
                         "RAGAS's own 180s default silently turns that into TimeoutError().")
    ap.add_argument("--generator-model", default="qwen2.5-coder:7b",
                     help="The Ollama model that generated the answers being scored (default: "
                          "qwen2.5-coder:7b, RepoGuide's default). Used only for the self-grading "
                          "guard below -- refuses to run if --judge-model matches this.")
    ap.add_argument("--ollama-base-url", default="http://localhost:11434",
                     help="Base URL of the local Ollama server, only used when --judge-provider ollama "
                          "(default: http://localhost:11434)")
    ap.add_argument("--max-workers", type=int, default=None,
                     help="Max concurrent judge calls. Defaults to a conservative, provider-specific "
                          "value chosen to stay under free-tier RPM limits (2 for gemini -- free tier "
                          "is only 10 RPM; 5 for groq -- free tier is 30 RPM; 3 for nvidia -- the "
                          "real, forum-corroborated free-tier ceiling is ~40 RPM, kept more "
                          "conservative than groq's since NVIDIA doesn't publish an official number "
                          "to plan against; 8 for ollama, no external limit). RAGAS's own default is "
                          "16, which WILL burst past every free tier immediately. Override only if "
                          "you know your actual quota.")
    args = ap.parse_args()

    if args.max_workers is None:
        args.max_workers = {"gemini": 2, "groq": 5, "nvidia": 3, "ollama": 8}[args.judge_provider]

    if args.judge_provider == "ollama" and args.judge_model.strip().lower() == args.generator_model.strip().lower():
        print(f"Refusing to run: --judge-model ({args.judge_model}) is the same as "
              f"--generator-model ({args.generator_model}). Using one model to both answer and "
              f"judge its own answers is self-evaluation bias -- the whole point of this script "
              f"is an independent judge. Pick a different, already-pulled Ollama model for "
              f"--judge-model (see `ollama list`).", file=sys.stderr)
        return 1

    try:
        from ragas import evaluate, SingleTurnSample, EvaluationDataset
        from ragas.metrics import (
            Faithfulness,
            ResponseRelevancy,
            LLMContextPrecisionWithReference,
            LLMContextRecall,
            FactualCorrectness,
            SemanticSimilarity,
        )
        from ragas.llms import LangchainLLMWrapper
        from ragas.embeddings import LangchainEmbeddingsWrapper
        from ragas.run_config import RunConfig
    except ImportError as e:
        print(
            "Missing dependency: {e}\n\n"
            "Install with:\n"
            "  pip install ragas langchain-huggingface sentence-transformers --break-system-packages\n".format(e=e),
            file=sys.stderr,
        )
        return 1

    rows = load_jsonl(args.input)
    if not rows:
        raise SystemExit(f"{args.input} contained no rows")
    validate_rows(rows)
    type_map = load_type_map(args.meta)

    judge_llm = LangchainLLMWrapper(
        build_judge_llm(args.judge_provider, args.judge_model, args.ollama_base_url)
    )

    # Free-tier RPM limits are tight (Gemini 2.5 Flash: 10 RPM nominal, 20 RPD live-measured;
    # Groq openai/gpt-oss-120b: 30 RPM, 1,000 RPD; NVIDIA nemotron-3-super-120b-a12b: ~40 RPM,
    # no published RPD) and RAGAS issues MULTIPLE judge calls
    # per question per metric (Faithfulness decomposes+verifies, ResponseRelevancy
    # generates several reverse-engineered questions, Context Precision/Recall each
    # reason over the full retrieved-context set). RAGAS's own evaluate() default is
    # 16 concurrent workers with no rate-limit awareness, which bursts straight past
    # both free tiers and returns 429s. run_config below caps concurrency low and
    # gives tenacity-backed retries with backoff room to actually recover from a 429
    # instead of failing the whole run over one throttled call.
    # `timeout` is the per-JOB budget, and RAGAS's default of 180s is far too short here.
    # One job is not one API call: Context Precision/Recall judge every retrieved context
    # individually and Faithfulness decomposes the answer into claims and checks each, so a
    # question carrying ~25 contexts issues dozens of sequential calls inside a single job.
    # Measured on this corpus with Groq (individual calls ~0.7s, no 429s at all), jobs were
    # still blowing straight past 180s and surfacing as bare `TimeoutError()` with the real
    # cause hidden -- which reads exactly like a rate-limit problem and is not one.
    run_config = RunConfig(
        max_workers=args.max_workers, max_retries=15, max_wait=90, timeout=args.timeout
    )
    print(f"Judge: {args.judge_provider} ({args.judge_model}), max_workers={args.max_workers} "
          f"(free-tier RPM limits are tight -- see docs/ACCURACY_EVALUATION_METHODOLOGY.md if "
          f"this run gets throttled or takes a long time; it may need to span multiple days at "
          f"the 50-100 question scale).", file=sys.stderr)

    # Embeddings for SemanticSimilarity: local sentence-transformers, not another
    # judge-model call -- this metric is a cheap non-LLM sanity check by design (see
    # docs/ACCURACY_EVALUATION_METHODOLOGY.md), not a second judge opinion.
    try:
        from langchain_huggingface import HuggingFaceEmbeddings
        embeddings = LangchainEmbeddingsWrapper(HuggingFaceEmbeddings(model_name="sentence-transformers/all-MiniLM-L6-v2"))
    except ImportError:
        embeddings = None
        print("Warning: langchain_huggingface/sentence-transformers not installed; "
              "SemanticSimilarity will be skipped.", file=sys.stderr)

    samples = []
    for row in rows:
        samples.append(SingleTurnSample(
            user_input=row["question"],
            response=row["answer"],
            retrieved_contexts=row["contexts"],
            reference=row["ground_truth"],
        ))
    dataset = EvaluationDataset(samples=samples)

    metrics = [
        Faithfulness(llm=judge_llm),
        ResponseRelevancy(llm=judge_llm, embeddings=embeddings) if embeddings else ResponseRelevancy(llm=judge_llm),
        LLMContextPrecisionWithReference(llm=judge_llm),
        LLMContextRecall(llm=judge_llm),
        FactualCorrectness(llm=judge_llm),
    ]
    if embeddings:
        metrics.append(SemanticSimilarity(embeddings=embeddings))

    result = evaluate(dataset=dataset, metrics=metrics, run_config=run_config)
    df = result.to_pandas()

    # Attach id/type back on for the per-type breakdown (ragas result rows are
    # positional-order-preserving relative to the input dataset).
    ids = [row.get("id", f"row{i}") for i, row in enumerate(rows)]
    types = [type_map.get(qid, "unknown") for qid in ids]
    df.insert(0, "id", ids)
    df.insert(1, "type", types)

    metric_cols = [col for col in df.columns if col not in ("id", "type", "user_input", "response", "retrieved_contexts", "reference")]

    # This script has no proactive quota guard (see the module docstring's IMPORTANT
    # note) -- this is the after-the-fact check. RAGAS's default raise_exceptions=False
    # turns an exhausted-retries failure into np.nan rather than stopping the run, so a
    # quota-exhausted run still "succeeds" and writes a report -- just one full of holes.
    # A high NaN rate here is the actual signal that happened; surface it loudly rather
    # than letting a report full of gaps read as a clean set of scores.
    nan_counts = {col: int(df[col].isna().sum()) for col in metric_cols}
    total_cells = len(df) * len(metric_cols) if metric_cols else 1
    total_nans = sum(nan_counts.values())
    nan_rate = total_nans / total_cells if total_cells else 0.0
    if nan_rate > 0.05:
        print(
            f"\nWARNING: {total_nans}/{total_cells} scored cells ({nan_rate:.0%}) are NaN -- "
            f"per-metric: {nan_counts}. This usually means the judge ({args.judge_provider}) "
            f"ran out of retries on persistent failures, most likely free-tier rate/quota "
            f"exhaustion (250 RPD for gemini, 1,000 RPD for groq) rather than the questions "
            f"themselves being unscoreable. The 'overall' scores below are computed only over "
            f"the non-NaN cells -- they are NOT a clean, complete result. Consider re-running "
            f"after the daily quota resets rather than reporting these numbers as final.\n",
            file=sys.stderr,
        )

    overall = {col: float(df[col].mean()) for col in df.columns if col not in ("id", "type", "user_input", "response", "retrieved_contexts", "reference")}
    by_type = {}
    for t in sorted(set(types)):
        sub = df[df["type"] == t]
        by_type[t] = {col: float(sub[col].mean()) for col in overall}

    report = {
        "input_file": str(args.input),
        "n_questions": len(rows),
        "judge_provider": args.judge_provider,
        "judge_model": args.judge_model,
        "nan_rate": nan_rate,
        "nan_counts_by_metric": nan_counts,
        "overall": overall,
        "by_type": by_type,
        "per_question": df.to_dict(orient="records"),
    }

    args.output.parent.mkdir(parents=True, exist_ok=True)
    json_path = args.output.with_suffix(".json")
    md_path = args.output.with_suffix(".md")

    json_path.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")

    lines = [
        f"# RAGAS accuracy report: {args.input.name}",
        "",
        f"- Questions scored: {len(rows)}",
        f"- Judge: {args.judge_provider} / {args.judge_model}",
        f"- NaN rate: {nan_rate:.1%}" + (" -- ⚠️ likely rate/quota exhaustion, see WARNING above; these scores are NOT complete" if nan_rate > 0.05 else ""),
        "",
        "## Overall",
        "",
        "| Metric | Score |",
        "|---|---|",
    ]
    for k, v in overall.items():
        lines.append(f"| {k} | {v:.3f} |")
    lines += ["", "## By question type", "", "| Type | " + " | ".join(overall.keys()) + " |", "|---|" + "---|" * len(overall)]
    for t, scores in by_type.items():
        lines.append(f"| {t} | " + " | ".join(f"{scores[k]:.3f}" for k in overall.keys()) + " |")
    lines += [
        "",
        "**Read this alongside docs/ACCURACY_EVALUATION_METHODOLOGY.md before quoting a "
        "single number** -- `factual_correctness` is the closest metric to plain-language "
        "\"was the answer right,\" but low `context_precision`/`context_recall` alongside a "
        "reasonable `faithfulness` score means the dominant failure mode is retrieval, not "
        "generation, and vice versa.",
    ]
    md_path.write_text("\n".join(lines), encoding="utf-8")

    print(f"Wrote {json_path}")
    print(f"Wrote {md_path}")
    print()
    print("Overall:")
    for k, v in overall.items():
        print(f"  {k}: {v:.3f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
