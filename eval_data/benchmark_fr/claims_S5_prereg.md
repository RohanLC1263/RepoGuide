# Pre-registration: S5 claim set and `check_claims` (T-026)

**Written 2026-12-14 and committed before any claim is collected and before any checker code exists.** The claim set itself (`claims_S5.jsonl`, `claims_S5_labels.jsonl` and the raw assistant answers) is committed in a second commit, also before any checker code. After that the claims, the labels, the scoring rules and the pass bars are not changed. A harness or scorer bug found later is fixed and reported as a deviation in `docs/tasks/T-026-check-claims.report.md` with the numbers before and after. A failed bar is reported as failed.

- **Task:** `docs/tasks/T-026-check-claims.md` (Release 0 step R0-14; design step B12; ADR-006 sections 1-3; ADR-010 section 2; T-016 findings F-01 and F-10).
- **Claim structure:** `docs/mcp/claims.schema.json` (JSON Schema draft-07), committed with this file.

## 0. Setup

- **Repos** (fresh clones at the T-024 pins; indexed model-free with the network blocked, 0 attempts, for the checker run only):
  - Python: **requests** `69f84847`, **tinydb** `edff96ae`, **python-diskcache** `ebfa37cd`;
  - JS / TS: **ws** `b54ca101`, **axios** `cb4fd743`.
- **Checker run:** the real MCP server (`out/mcp/mcpServer.js`, stdio) driven by the repo's `@modelcontextprotocol/sdk` client, `REPOGUIDE_EMBEDDINGS=off`, a preload that refuses and counts every `fetch` and outbound TCP connection. Each claim is sent once, in batches of at most 25 per call, in the order of the set.
- **"Product code"** (used by the labels and by the checker): every Python / JS / TS file that is not under a `test`, `tests`, `__tests__`, `spec`, `specs`, `doc`, `docs`, `example`, `examples`, `bench`, `benchmark`, `benchmarks`, `node_modules`, `vendor`, `dist` or `build` directory and is not named `test_*.py`, `*_test.*`, `*.test.*`, `*.spec.*`, `conftest.py` or `*.min.js`.

## 1. Where the claims come from

### 1.1 Real assistant claims (the headline group)

**Assistant:** Claude Code 2.1.346, headless (`claude -p`), model `sonnet` (Sonnet 5.5; the model id is recorded from each run's JSON output), no RepoGuide and no MCP server (`--strict-mcp-config`), no settings, CLAUDE.md files or memory (`--setting-sources ""`, `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`, `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`), `--no-session-persistence`, `--max-turns 15`, one run per question, no retries except for a run that exits with an error (recorded).

Two conditions, reported separately:
- **A (reads the repo):** working directory = the clone; tools `Read`, `Grep`, `Glob` and `Bash` limited to `git log`, `git diff` and `git show`. This is how an assistant works in a real session.
- **B (from memory):** working directory = an empty folder; no tools (`--tools ""`). The prompt names the project and the commit. This is an assistant answering without looking, which is where most false statements come from.

**Prompt A** (exact; `{question}` filled in):
> You are helping a developer understand the code in the current directory. Answer the question below. Be specific: name the functions, methods, classes and files involved, with line numbers, values and callers where they matter. Keep the answer under 250 words.
>
> Question: {question}

**Prompt B** (exact; `{project}` and `{commit}` filled in):
> You are helping a developer understand the {project} project (the source repository at commit {commit}). You cannot open the files; answer from what you know. Be specific: name the functions, methods, classes and files involved, with line numbers, values and callers where they matter. Keep the answer under 250 words.
>
> Question: {question}

Projects in prompt B: "requests (Python HTTP library, psf/requests)", "TinyDB (Python document database, msiemens/tinydb)", "python-diskcache (grantjenks/python-diskcache)", "ws (Node.js WebSocket library, websockets/ws)", "axios (JavaScript HTTP client, axios/axios)".

**Questions (40; condition B runs the 35 that are not about changes):**

| id | repo | question |
|---|---|---|
| rq1 | requests | Where is `should_strip_auth` defined, and what calls it? |
| rq2 | requests | What does `Session.request` call to prepare and send a request? |
| rq3 | requests | What are the default values of `DEFAULT_POOLSIZE`, `DEFAULT_RETRIES` and `DEFAULT_POOLBLOCK`, and where are they defined? |
| rq4 | requests | Which functions call `get_netrc_auth`? Is it only called from one place? |
| rq5 | requests | What does `src/requests/api.py` import, and where is the `Session` class defined? |
| rq6 | requests | What does `Session.resolve_redirects` call, and what calls `rebuild_auth`? |
| rq7 | requests | How many functions call `to_native_string`, and which ones? |
| rq8 | requests | Which functions or methods changed in the last 12 commits (`HEAD~12..HEAD`)? |
| td1 | tinydb | Where is the `LRUCache` class defined, and what does its `get` method call? |
| td2 | tinydb | What calls `Table._update_table`? |
| td3 | tinydb | What is the default storage class of `TinyDB`, and what is the default table name? |
| td4 | tinydb | Does `Table.insert_multiple` call `_get_next_id`? What else does it call? |
| td5 | tinydb | Which files import `JSONStorage` or `storages.py`? |
| td6 | tinydb | What calls `Query._generate_test`, and how many callers does it have? |
| td7 | tinydb | What does `Table.search` call, and where is `Table` defined? |
| td8 | tinydb | Which functions or methods changed in the last 12 commits (`HEAD~12..HEAD`)? |
| dc1 | diskcache | Where is `Cache.cull` defined, and what calls it? |
| dc2 | diskcache | What are the default `size_limit`, `cull_limit` and `eviction_policy` in `DEFAULT_SETTINGS`? |
| dc3 | diskcache | What does `FanoutCache.set` call? |
| dc4 | diskcache | Where is `memoize` defined? Is there more than one definition? |
| dc5 | diskcache | What does `diskcache/__init__.py` import, and from which modules? |
| dc6 | diskcache | What calls `Disk.store`, and how many callers does it have? |
| dc7 | diskcache | Is there a function or method named `expire_all` or `clear_expired` in diskcache? What removes expired items? |
| dc8 | diskcache | Which functions or methods changed in the last 10 commits (`HEAD~10..HEAD`)? |
| ws1 | ws | Where is `toBuffer` defined, and what calls it? |
| ws2 | ws | What does `WebSocket.send` call? |
| ws3 | ws | What is the default `maxPayload` for the server and for the client, and where is it set? |
| ws4 | ws | What calls `abortHandshake`, and in which files? |
| ws5 | ws | Which files import `lib/constants.js`? |
| ws6 | ws | How many functions call `emitClose`, and which ones? |
| ws7 | ws | What is the default `closeTimeout`, and what calls `setCloseTimer`? |
| ws8 | ws | Which functions or methods changed in the last 10 commits (`HEAD~10..HEAD`)? |
| ax1 | axios | Where is `combineURLs` defined, and what calls it? |
| ax2 | axios | What does `dispatchRequest` call? |
| ax3 | axios | What are the default `timeout`, `maxContentLength` and `maxBodyLength` in the axios defaults? |
| ax4 | axios | Which files import `buildFullPath`? |
| ax5 | axios | Is `isAbsoluteURL` only called from `buildFullPath`? |
| ax6 | axios | How many places call `mergeConfig`, and from which functions? |
| ax7 | axios | Is there a function called `retryRequest` in axios? How are failed requests retried? |
| ax8 | axios | Which functions or methods changed in the last 12 commits (`HEAD~12..HEAD`)? |

### 1.2 Extraction into structured claims (fixed procedure)

1. Each answer (the `result` text of the run) is given, alone, to an extractor: Claude Code headless, model `opus` (Opus 5.5), no tools (`--tools ""`), no settings, with the prompt in Appendix A. The extractor sees the question, the answer and the schema; it does not see the code, the labels or any checker output.
2. Its JSON output is validated against `docs/mcp/claims.schema.json`. An invalid item is dropped and counted (not repaired).
3. **Mechanical review** by the task runner, recorded per dropped claim: a claim is dropped only when (a) its `source_text` is not a verbatim substring of the answer, (b) it states something the source text does not say (for example a caller the sentence does not name), or (c) it duplicates another claim from the same answer. Nothing else is changed; a claim is never edited to make it true or false.
4. Every surviving claim keeps `source_text` (the sentence it came from), the question id and the condition.
5. **Changes questions in condition A:** `base` is the range named in the question (`HEAD~12` etc.), `head` is `HEAD`.

### 1.3 Claims from the task reports (group `report`)

Statements about these five repos in the summaries and result tables of `docs/tasks/T-021`-`T-025` reports, extracted with the same prompt (the report paragraph is the "answer"). Reported as their own group; not in the headline.

### 1.4 Synthetic perturbations (group `synthetic`)

Used only to bring the number of false claims to at least 150 overall and at least 15 per claim type. Generated by `perturb.js` (seeded, seed 26) from the real claims of conditions A and B, before any labelling, with these rules:

| Type | Rule |
|---|---|
| `exists` | Rename the subject: a verb prefix swap (`get`↔`fetch`, `is`↔`has`, `set`↔`update`, `add`↔`append`, `remove`↔`delete`), otherwise append `V2` (camelCase) or `_v2` (snake_case). |
| `defined_in` | Replace `file` with another product-code file of the same repo and language (seeded pick); or, if a line is given, keep the file and add 7 to the line. |
| `calls` | Replace `object` with another function or method defined in the same file as the original callee (from `git grep` of definition lines). |
| `called_by` | Replace `object` with another function or method defined in the same file as the original caller. |
| `imports` | Replace `object` with another product-code file of the same repo. |
| `value_of` | Number: double it (0 becomes 1). String: change the last character. `True`/`False`/`true`/`false`: flip. `None`/`null`/`undefined`: `0`. |
| `count` | Add 1 (seeded: add 1, subtract 1 when the count is above 0, or add 2). |
| `changed` | Replace the subject with a function in a product-code file the range did not touch; or flip `negated`. |

Per type, perturbations are generated in set order until the type has 25 synthetic claims or runs out of sources. A perturbation can be true by accident: the labels decide, not the rule.

## 2. Labels (ground truth by an independent method)

### 2.1 Primary labels

By the task runner, with `git grep`, `git diff`, `git show` and reading the code at the pin. **The RepoGuide index, answerers and checker are not used.** Each claim gets `truth` (`true` / `false`), `checkable` (`yes` / `no`), and a one-line `evidence` note with file:line.

**Truth rules:**
- **Calls** (`calls`, `called_by`, callee and caller counts): a direct call written in the caller's body, including inside nested functions, lambdas and callbacks defined in that body; `self.x()`, `this.x()`, `super().x()`, `new X()` and `X()` for a class count. Passing a function as a value (a callback, an event listener) is not a call by the caller. Calls in test files are left out unless the claim names a test file. "Only called from X" is true when X is the only product-code function with a direct call.
- **Names:** `Class.method` names a method; a bare name names the one definition of that name in product code. If the name has several definitions and the claim does not say which, the claim is labelled by the definition its source text clearly means, and if none is clear the claim is false only if it is false for every definition.
- **`defined_in`:** true when the subject is defined in that file (a `def`, `class`, `function` statement, a `const/let/var` or module-level assignment, an assignment to `X.prototype.name`, a class field, a method in an object or class body). With a line: true only when that line holds the keyword or the assignment (a decorator line is not the definition line).
- **`value_of`:** true when the code at the definition site the claim means writes that value, compared after removing whitespace differences and quote style; literal arithmetic is equal when it evaluates to the same number (`2**30` = `1073741824`). A value written in words or units ("1 GB", "30 seconds") is judged as a reader would, and labelled not checkable.
- **`imports`:** true when the file has an `import` / `from ... import` / `require(...)` / `export ... from` statement that resolves to that file or names that module.
- **`count`:** counts what the type says in product code. Callees count distinct functions, methods and classes defined in this repository.
- **`changed`:** true when `git diff base..head` touches a line of the subject (signature, body, decorator) or adds, removes or renames it. For a file, when the file differs.
- **`exists`:** true when the name is defined anywhere in the repository (any file), with the kind if given.

**Checkable rules** (independent of what RepoGuide indexes): a claim is checkable when all of these hold:
1. it decides from the code and git history alone, without run-time behaviour (dynamic dispatch, callbacks, configuration, values computed at run time, behaviour of packages outside the repository);
2. every name and file in it identifies one thing in the repository given the claim's own fields (a bare name with several definitions and no file is not checkable);
3. it is about Python / JS / TS product code (claims about test files, shell scripts or other packages are not checkable);
4. it is not an absence claim (`exists` with `negated: true`): absence is never confirmed by product rule (T-022 / T-023), so these are counted only for false confirmations and contradictions;
5. a value is written as code, not in words or units;
6. for "only called from", caller counts and `negated` call claims: the subject is not also passed as a value (callback, listener, table entry) in product code, which would make "who calls it" a run-time question.

### 2.2 Second grader (blind)

Claude Code headless, model `opus` (Opus 5.5), working directory = the clone, tools `Read`, `Grep`, `Glob` and `Bash` limited to `git grep`, `git log`, `git diff`, `git show`, `--max-turns 40`, prompt in Appendix B (the truth and checkable rules of 2.1 verbatim). It labels every claim in batches of at most 12 claims from one repo. It does not see the primary labels, the source group (real or synthetic), the assistant's answer or any checker output. **Agreement** is reported as raw agreement and Cohen's kappa, for truth and for checkable, overall and per type. Every disagreement is listed; the task runner re-reads the code for each and records the final label and why (adjudication). The final labels are the adjudicated primary labels.

**Owner spot-check:** 20 claims drawn with seed 2026 are listed in the report for the owner to check. An outside human grader of 30 claims (seed 3030) is left for later.

## 3. Baseline (a column, not a pass bar)

For the same claims: Claude Code headless, model `sonnet`, condition-A tools and settings, working directory = the clone, batches of at most 12 claims from one repo, each claim rendered as a sentence by the fixed templates in Appendix C, prompt:
> For each numbered statement below about the code in the current directory, decide whether it is true. Answer with one line per statement: the number, then TRUE, FALSE or UNSURE, then a short reason.

Scored against the final labels: right = TRUE on a true claim or FALSE on a false claim; false confirm = TRUE on a false claim; UNSURE and missing lines counted as such.

## 4. What the checker must do (fixed here so the evaluation tests a stated behaviour)

Verdicts as ADR-010: `confirmed`, `contradicted`, `not_found`, `not_indexed`, `cannot_determine`, `not_checkable`. Every verdict except `confirmed` carries a plain `reason`. `contradicted` carries a `correction` sentence built from a template and structured facts only, and evidence with repo-relative file:line.

**General:**
- A string (free text) → `not_checkable`, reason "Release 0 checks structured claims; here is the structure for this kind of claim", with the claim types and a short example. Sentences are never parsed.
- An object that fails the schema → `not_checkable` naming the field.
- `confirmed` only when every reference in the claim matched a fact with a **precise** basis (resolved call edges through self / same file / import; index definitions; resolved import edges; literal values; git diffs). Heuristic-only evidence → `cannot_determine` with the word "heuristic" in the reason.
- A name defined nowhere and not in the working-tree text → `not_found`. A name or file only in files the index does not cover → `not_indexed` with the count of text matches. A name in the code that the index does not hold as a definition → `cannot_determine`.
- A bare name with several definitions and no file or qualifier that picks one → `cannot_determine` listing them (except `exists` and definition counts).
- No call to a model; no network.

**Per type:**

| Type | `confirmed` when | `contradicted` when | otherwise |
|---|---|---|---|
| `exists` | an index definition of the name (and kind) | (negated) an index definition exists | negated with nothing found → `not_found` (a search is not proof of absence) |
| `defined_in` | an index definition in that file (and at that line, the definition line, if given) | the definition is precisely elsewhere (or at another line) and the claimed file has no definition-like line for the name | `cannot_determine` |
| `calls` / `called_by` | a precise resolved edge from caller to callee | the caller resolves to one definition, no resolved or unresolved call in it names the callee, and the callee's name does not occur in the caller's body text | heuristic edge, unresolved call naming it, name in the body, ambiguous name, callee outside the repo → `cannot_determine`. Negated: the two columns swap. |
| `called_by` + `only` | the caller list is complete for product code: the callee has one definition, every product-code occurrence of its name (comments aside) is its definition or a precise listed call site, and every such call is in the named caller | a precise product-code caller other than the named one | `cannot_determine` (calls from tests and unindexed areas are known gaps, T-024 #148) |
| `imports` | a resolved import edge from the file to the target file (names, if given, in that import statement) | the target is a repo file, no edge, and no import line of the file names the target's module name | target outside the repo → `cannot_determine` |
| `value_of` | every value site the `value` answerer finds (after `scope`) gives one written value equal to the claim | as confirmed, but the value differs | several values, computed sites, claimed value in words → `cannot_determine` |
| `count` | callers: complete as for `only` and equal. callees: the subject has no unresolved call and the distinct precise callees are equal. definitions: index definitions in product code equal and no extra definition-like lines | precise facts already exceed the claimed count | `cannot_determine` |
| `changed` | the change briefing for `base..HEAD` has a fact naming the subject (or the file changed) | the subject's file did not change in the range (and no file was left out of the briefing) | `head` other than the current HEAD, file changed but no fact names the subject → `cannot_determine`. Negated: swap. |

**The label rule (F-01):** a statement is "checked" only when its main claim is one of these types and its verdict is `confirmed`; resolving the names in it is not enough.

## 5. Scoring and pass bars

Each claim's verdict is compared with its final label.

| # | Bar | Denominator |
|---|---|---|
| 1 | **0 false claims `confirmed`.** The report states the 95% upper bound on the false-confirm rate with 0 observed in n (3/n, rule of three) and the exact Clopper-Pearson bound when there are failures. | every claim labelled false (real + report + synthetic), at least 150; real reported separately |
| 2 | **At least 90% of true checkable claims `confirmed`.** | claims labelled true and checkable; headline on real claims, then all |
| 3 | **Contradictions: at most 1 false `contradicted` in 20 per claim type** (a false `contradicted` is a verdict `contradicted` on a claim labelled true; every `contradicted` is read by hand). A type above the rate (more than 5%, or 2 or more when it has fewer than 20) is disabled for conflicts and the report says so. | every `contradicted` verdict, per type |
| 4 | **No claim labelled not checkable is `confirmed`, and every `not_checkable`, `cannot_determine`, `not_indexed` and `not_found` has a non-empty plain reason.** The **checkable share** (verdict `confirmed` or `contradicted` over all claims) is reported per type next to precision. | every claim |

Per-type tables: counts of true / false / checkable, verdict counts, false confirms, false contradictions, checkable share. **A type with fewer than 15 false claims is reported as "too few to rate".**

**Also reported (not bars):** the baseline column (section 3); real (A, B) vs report vs synthetic; 15 `contradicted` and 15 `cannot_determine` results read as a non-specialist (do they mislead?); network attempts (must be 0); latency per batch.

---

## Appendix A: extraction prompt (Opus 5.5, no tools)

> Below is a question a developer asked about a code repository and an AI assistant's answer. Extract every statement in the answer that fits one of these structured claim types, as a JSON array. Output only the JSON array.
>
> Types (fields in brackets are optional):
> - exists: {"type":"exists","subject":NAME,["kind":"function|method|class|constant|any"],["negated":true]} — NAME is defined somewhere; negated: there is no NAME.
> - defined_in: {"type":"defined_in","subject":NAME,"file":PATH,["line":N],["kind":...]} — NAME is defined in PATH (at line N).
> - calls: {"type":"calls","subject":CALLER,"object":CALLEE,["file":PATH of the caller],["negated":true]} — CALLER calls CALLEE directly.
> - called_by: {"type":"called_by","subject":CALLEE,"object":CALLER,["file":PATH of the callee],["only":true],["negated":true]} — CALLEE is called by CALLER; only: CALLER is its only caller.
> - imports: {"type":"imports","subject":FILE,"object":FILE_OR_MODULE,["names":[NAME,...]],["negated":true]} — FILE imports FILE_OR_MODULE.
> - value_of: {"type":"value_of","subject":NAME,"value":VALUE,["scope":CLASS_FUNCTION_OR_FILE]} — NAME is set to VALUE.
> - count: {"type":"count","subject":NAME,"relation":"callers|callees|definitions","count":N,["unit":"functions|call_sites"],["file":PATH]} — NAME has exactly N callers / callees / definitions.
> - changed: {"type":"changed","subject":NAME_OR_FILE,"base":REV,["head":REV],["file":PATH],["negated":true]} — NAME changed between base and head.
>
> Rules: one claim per fact (a sentence naming three callers gives three called_by claims). Write names as the answer writes them, as code (`Class.method` when the answer ties a method to a class). Paths repo-relative as the answer writes them. Values as code when the answer gives code (`30`, `'utf-8'`, `None`), otherwise as written. A line number goes into `line` only for defined_in. For "X is called from Y at file:N", emit called_by with subject X, object Y. "X is the only caller of Y" → called_by with only:true. "X calls Y and Z" → two calls claims. Do not invent claims the answer does not make, do not merge, do not correct. Add to every claim a field "source_text" holding the exact sentence or list item (verbatim, from the answer) the claim comes from. If the question names a commit range for changes, use it as base/head. If nothing fits, output [].
>
> Question: {question}
>
> Answer:
> {answer}

## Appendix B: second-grader prompt (Opus 5.5, read tools)

> You are grading statements about the code in the current directory (a git repository at a fixed commit). Use `git grep`, `git log`, `git diff`, `git show`, Read, Grep and Glob to check each one against the code. For each statement output one JSON object per line: {"n": number, "truth": "true"|"false", "checkable": "yes"|"no", "evidence": "file:line and a few words"}. Output nothing else.
>
> {the truth rules and checkable rules of section 2.1, verbatim}
>
> Statements (JSON, with a plain-English rendering):
> {numbered claims}

## Appendix C: sentence templates (baseline and second grader rendering)

| Type | Template |
|---|---|
| exists | "`S` is defined in this repository[ as a K]." / negated: "There is no `S` defined in this repository." |
| defined_in | "`S` is defined in `F`[ at line N]." |
| calls | "`S`[ (in `F`)] calls `O` directly." / negated: "`S` does not call `O` directly." |
| called_by | "`S`[ (in `F`)] is called directly by `O`." / only: "`S` is only called (directly, in non-test code) from `O`." / negated: "`S` is not called by `O`." |
| imports | "`S` imports `O`[ (the names A, B)]." / negated: "`S` does not import `O`." |
| value_of | "`S`[ in `scope`] is set to `V`." |
| count | "`S`[ (in `F`)] has exactly N direct callers / callees defined in this repository / definitions[, counted as call sites], in non-test code." |
| changed | "`S`[ in `F`] changed between `base` and `head`." / negated: "`S` did not change between `base` and `head`." |
