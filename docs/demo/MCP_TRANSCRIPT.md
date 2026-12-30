# MCP quick-start transcript (real responses)

Recorded 2026-12-25 from a fresh clone of RepoGuide at `e527ab75`, indexed with `npm run index` (0 vectors), with Claude Code 2.1.358 (`-p`, `--model sonnet`, `--mcp-config .mcp.json --strict-mcp-config`, only the repoguide tools allowed), configured as the [README](../../README.md) says. Target: `websockets/ws` at `3a8b9b9`. Trimming removes envelope fields (snapshot, coverage, truncation counts), most of the briefing and the structured `result` objects; nothing shown was edited.

Checked again on 2026-12-30 from a fresh clone of `3ede52d7`: all 8 calls below were sent to the real server and every field shown came back the same, apart from index build times.

## Part A: the unmodified repository

### `get_changes`

Arguments:

```json
{"base": "HEAD~5"}
```

Response (trimmed):

```json
{
  "tool": "get_changes",
  "status": "ok",
  "message": "Computed from your code, no model used. Change briefing from git and the index, no model summary: 28 changed fact(s) in repository_data.",
  "computed_without_model": true,
  "stale": false,
  "repository_data": {
    "briefing": {
      "range": {
        "baseSha": "33da1c1a20e71620902141783f1f46b3185f97f5",
        "headSha": "3a8b9b9eda836eeaf96149b123d6fae52eec4bb0",
        "baseDescription": "since commit 33da1c1"
      },
      "facts_returned": 28,
      "first_facts": [
        {
          "id": "c2",
          "kind": "body_changed",
          "symbol": "PerMessageDeflate.accept",
          "unitKind": "method",
          "file": "lib/permessage-deflate.js",
          "line": 115,
          "oldLine": 115,
          "committed": true,
          "affectedCallers": [
            {
              "symbol": "WebSocketServer.handleUpgrade",
              "file": "lib/websocket-server.js",
              "line": 335,
              "precision": "heuristic"
            },
            {
              "symbol": "initAsClient",
              "file": "lib/websocket.js",
              "line": 1076,
              "precision": "heuristic"
            }
          ]
        },
        {
          "id": "c3",
          "kind": "call_removed",
          "symbol": "PerMessageDeflate.accept",
          "unitSymbol": "PerMessageDeflate.accept",
          "file": "lib/permessage-deflate.js",
          "oldLine": 116,
          "before": "this.normalizeParams",
          "committed": true,
          "affectedCallers": []
        }
      ]
    }
  }
}
```

### `get_callers`

Arguments:

```json
{"symbol": "PerMessageDeflate.normalizeParams"}
```

Response (trimmed):

```json
{
  "tool": "get_callers",
  "status": "complete",
  "message": "Computed from your code, no model used. Complete: 2 fact(s) about the subject, each with its file and line in repository_data.",
  "computed_without_model": true,
  "stale": false,
  "repository_data": {
    "question": "What calls PerMessageDeflate.normalizeParams?",
    "answer_text": "Computed from your code's call graph (no model used).\n`PerMessageDeflate.normalizeParams` (lib/permessage-deflate.js:276) is called from 2 resolved places.\n\nCALL GRAPH EDGES (static analysis of the indexed code; E = resolved edge, U = unresolved call site):\nSUBJECT PerMessageDeflate.normalizeParams (lib/permessage-deflate.js:276) [method]\nCALLERS (resolved static call sites):\nE1 CALLS caller PerMessageDeflate.acceptAsServer (lib/permessage-deflate.js:165) -> callee PerMessageDeflate.normalizeParams (lib/permessage-deflate.js:276) [resolved: self-method]\nE2 CALLS caller PerMessageDeflate.acceptAsClient (lib/permessage-deflate.js:226) -> callee PerMessageDeflate.normalizeParams (lib/permessage-deflate.js:276) [resolved: self-method]\nStatic call sites found for PerMessageDeflate.normalizeParams: 2 resolved caller(s), 0 unresolved; 0 resolved callee(s), 0 unresolved. Dynamic dispatch, callbacks, event listeners and option functions may add callers or callees not listed.\n\nCoverage: The call graph covers the 41 files RepoGuide indexed (built 2026-12-25T11:01:26.879Z). Files it did not index (git-ignored, generated, unsupported languages, or over the file budget) are not covered, and a file changed since then may have moved its lines. Index: call graph built 2026-12-25T11:01:26.879Z, HEAD 3a8b9b9."
  }
}
```

### `get_value`

Arguments:

```json
{"symbol": "GUID"}
```

Response (trimmed):

```json
{
  "tool": "get_value",
  "status": "complete",
  "message": "Computed from your code, no model used. Complete: 1 fact(s) about the subject, each with its file and line in repository_data.",
  "computed_without_model": true,
  "stale": false,
  "repository_data": {
    "question": "What is the value of GUID?",
    "answer_text": "Computed from your code, no model used.\n`GUID` is `'258EAFA5-E914-47DA-95CA-C5AB0DC85B11'`: property in `module.exports` (lib/constants.js:12).\n\nThe values are shown exactly as written in the code.\nCoverage: Searched: a whole-word text search for the name in the Python, JavaScript and TypeScript files of the working tree (tracked and untracked, not git-ignored), plus the indexed facts; 3 product file(s) contain it. Lines with the name that were not read: 10 in tests. Function-local variables are not definitions and are not listed. Values given at run time (configuration files, command-line options, the environment) are not known from the code. Index: call graph built 2026-12-25T11:01:26.879Z, HEAD 3a8b9b9."
  }
}
```

### `get_value`

Arguments:

```json
{"symbol": "EMPTY_BUFFER"}
```

Response (trimmed):

```json
{
  "tool": "get_value",
  "status": "cannot_determine",
  "message": "Computed from your code, no model used. Cannot determine from the code: the answer depends on what happens when the program runs. The reasons and the lines are in repository_data.",
  "computed_without_model": true,
  "stale": false,
  "repository_data": {
    "question": "What is the value of EMPTY_BUFFER?",
    "answer_text": "Computed from your code, no model used.\nThe code does not give a value for `EMPTY_BUFFER`: no value is written where it is set. It is decided when the program runs.\n\n- no value written here (property in `module.exports`, lib/constants.js:11): the result of calling `Buffer.alloc` when the program runs. The line: `EMPTY_BUFFER: Buffer.alloc(0),`\n\nThe values are shown exactly as written in the code.\nCoverage: Searched: a whole-word text search for the name in the Python, JavaScript and TypeScript files of the working tree (tracked and untracked, not git-ignored), plus the indexed facts; 5 product file(s) contain it. Lines with the name that were not read: 37 in tests. Function-local variables are not definitions and are not listed. Values given at run time (configuration files, command-line options, the environment) are not known from the code. Index: call graph built 2026-12-25T11:01:26.879Z, HEAD 3a8b9b9."
  }
}
```

### `check_existence`

Arguments:

```json
{"description": "Does the code use Redis?"}
```

Response (trimmed):

```json
{
  "tool": "check_existence",
  "status": "not_found",
  "message": "Computed from your code, no model used. Not found in what was searched. This is the result of a search, not proof of absence; repository_data says what was and was not searched.",
  "computed_without_model": true,
  "stale": false,
  "repository_data": {
    "question": "Is there any code that Does the code use Redis??",
    "answer_text": "Computed from a text search of your code (no model used).\nNot found in the code that was searched: no product-code line matches `Redis`. This is the result of a text search, described below; it is not proof that the code never does this.\n\n- **`Redis`** (whole identifier, exact case): no match in code.\n\nSearched: 64 files of the working tree (11 other file type, 3 documentation, 11 example or benchmark, 17 code, 22 test), with git grep (tracked and untracked files, not git-ignored), and the index's definitions. Only matches in product code count; matches in comments, tests, docs, examples and other file types are listed separately.\nNot searched: 1 git-ignored file(s) or folder(s) (for example .mcp.json) were not part of the main search; a wider search of them is listed below as outside the searched area; binary files; other names or wordings for the same thing: this is a text search, so code that does it under a different name is not found.\n\nCoverage: Searched the 64 files of the working tree (tracked and untracked, not git-ignored) with git grep, and the index's definitions. Index: call graph built 2026-12-25T11:01:26.879Z, HEAD 3a8b9b9."
  }
}
```

### `check_claims`

Arguments:

```json
{"claims": [{"type": "calls", "subject": "PerMessageDeflate.acceptAsServer", "object": "PerMessageDeflate.normalizeParams"}, {"type": "defined_in", "subject": "PerMessageDeflate.normalizeParams", "file": "lib/permessage-deflate.js", "line": 100}, {"type": "calls", "subject": "WebSocket.ping", "object": "this._sender.ping"}]}
```

Response (trimmed):

```json
{
  "tool": "check_claims",
  "status": "ok",
  "message": "Computed from your code, no model used. 3 claim(s) compared with the code; each has its own verdict in repository_data.results. Only `confirmed` counts as checked, and it does not mean the code is correct or that this holds when it runs.",
  "computed_without_model": true,
  "stale": false,
  "repository_data": {
    "counts": {
      "confirmed": 1,
      "contradicted": 1,
      "cannot_determine": 1
    },
    "results": [
      {
        "claim": {
          "type": "calls",
          "subject": "PerMessageDeflate.acceptAsServer",
          "object": "PerMessageDeflate.normalizeParams"
        },
        "type": "calls",
        "checked": true,
        "verdict": "confirmed",
        "evidence": [
          {
            "kind": "call",
            "file": "lib/permessage-deflate.js",
            "line": 165,
            "symbol": "PerMessageDeflate.acceptAsServer",
            "target": "PerMessageDeflate.normalizeParams",
            "precision": "precise",
            "basis": "self_method"
          }
        ]
      },
      {
        "claim": {
          "type": "defined_in",
          "subject": "PerMessageDeflate.normalizeParams",
          "file": "lib/permessage-deflate.js",
          "line": 100
        },
        "type": "defined_in",
        "checked": false,
        "verdict": "contradicted",
        "correction": "`PerMessageDeflate.normalizeParams` is defined at lib/permessage-deflate.js:276, not at line 100.",
        "reason": "The code says something else; see `correction` and `evidence`.",
        "evidence": [
          {
            "kind": "definition",
            "file": "lib/permessage-deflate.js",
            "line": 276,
            "symbol": "PerMessageDeflate.normalizeParams",
            "precision": "precise",
            "basis": "index"
          }
        ]
      },
      {
        "claim": {
          "type": "calls",
          "subject": "WebSocket.ping",
          "object": "this._sender.ping"
        },
        "type": "calls",
        "checked": false,
        "verdict": "cannot_determine",
        "reason": "`ping` is defined in the code, but not directly on `_sender`, so the claim does not name one definition.",
        "evidence": []
      }
    ]
  }
}
```

## Part B: after an edit, without re-indexing

Then `CLOSE_TIMEOUT` was changed from 30000 to 10000 and `WebSocket.ping` was made to return early on a closed socket (the diff an earlier Claude Code run produced, applied as a patch). The index is from before the edit, so the responses say `stale: true`. The last two claims in the first call were malformed by mistake when the call was written (`base` was left out), and show what an invalid claim returns.

### `check_claims`

Arguments:

```json
{"claims": [{"type": "value_of", "subject": "CLOSE_TIMEOUT", "value": "30000"}, {"type": "value_of", "subject": "CLOSE_TIMEOUT", "value": "10000"}, {"type": "changed", "subject": "WebSocket.ping"}, {"type": "changed", "subject": "CLOSE_TIMEOUT"}]}
```

Response (trimmed):

```json
{
  "tool": "check_claims",
  "status": "ok",
  "message": "Computed from your code, no model used. 4 claim(s) compared with the code; each has its own verdict in repository_data.results. Only `confirmed` counts as checked, and it does not mean the code is correct or that this holds when it runs.",
  "computed_without_model": true,
  "stale": true,
  "repository_data": {
    "counts": {
      "contradicted": 1,
      "confirmed": 1,
      "not_checkable": 2
    },
    "results": [
      {
        "claim": {
          "type": "value_of",
          "subject": "CLOSE_TIMEOUT",
          "value": "30000"
        },
        "type": "value_of",
        "checked": false,
        "verdict": "contradicted",
        "correction": "`CLOSE_TIMEOUT` is set to `10000` at lib/constants.js:10.",
        "reason": "The code says something else; see `correction` and `evidence`.",
        "evidence": [
          {
            "kind": "value",
            "file": "lib/constants.js",
            "line": 10,
            "symbol": "CLOSE_TIMEOUT",
            "value": "10000",
            "precision": "precise",
            "basis": "property"
          }
        ]
      },
      {
        "claim": {
          "type": "value_of",
          "subject": "CLOSE_TIMEOUT",
          "value": "10000"
        },
        "type": "value_of",
        "checked": true,
        "verdict": "confirmed",
        "evidence": [
          {
            "kind": "value",
            "file": "lib/constants.js",
            "line": 10,
            "symbol": "CLOSE_TIMEOUT",
            "value": "10000",
            "precision": "precise",
            "basis": "property"
          }
        ]
      },
      {
        "claim": {
          "type": "changed",
          "subject": "WebSocket.ping"
        },
        "verdict": "not_checkable",
        "checked": false,
        "evidence": [],
        "reason": "This is not a valid claim: the field `base` is required. Example of changed: {\"type\":\"changed\",\"subject\":\"parseHeader\",\"base\":\"HEAD~5\"}"
      },
      {
        "claim": {
          "type": "changed",
          "subject": "CLOSE_TIMEOUT"
        },
        "verdict": "not_checkable",
        "checked": false,
        "evidence": [],
        "reason": "This is not a valid claim: the field `base` is required. Example of changed: {\"type\":\"changed\",\"subject\":\"parseHeader\",\"base\":\"HEAD~5\"}"
      }
    ]
  }
}
```

### `get_value`

Arguments:

```json
{"symbol": "CLOSE_TIMEOUT"}
```

Response (trimmed):

```json
{
  "tool": "get_value",
  "status": "complete",
  "message": "Computed from your code, no model used. Complete: 1 fact(s) about the subject, each with its file and line in repository_data.",
  "computed_without_model": true,
  "stale": true,
  "repository_data": {
    "question": "What is the value of CLOSE_TIMEOUT?",
    "answer_text": "Computed from your code, no model used.\n`CLOSE_TIMEOUT` is `10000`: property in `module.exports` (lib/constants.js:10).\n\nThe values are shown exactly as written in the code.\nCoverage: Searched: a whole-word text search for the name in the Python, JavaScript and TypeScript files of the working tree (tracked and untracked, not git-ignored), plus the indexed facts; 3 product file(s) contain it. Function-local variables are not definitions and are not listed. Values given at run time (configuration files, command-line options, the environment) are not known from the code. Index: call graph built 2026-12-25T11:01:26.879Z, HEAD 3a8b9b9."
  }
}
```

