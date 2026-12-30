# RepoGuide

RepoGuide reads your repository on your own machine and reports what changed and what the code says, to you on the command line and to a coding assistant over MCP.

**Know what your AI changed, in plain words, with the facts checked against your code.**

> **Status: Preview v0.1.** Command-line briefing and MCP fact tools. Built and tried on Windows only.

## Known limits

| | What | Measured |
|---|---|---|
| **Works** | Briefing: what changed, unit by unit | 430 of 438 changed units mapped correctly after fixes on the same set; 409 of 438 on the first run, below the 95% target. 4 of 40 sampled callers were wrong |
| **Works** | `get_value`: what a constant or default is set to | 27 of 27 right and 8 of 8 `cannot_determine`, after one false value in the first run was fixed |
| **Works, misses things** | `check_claims`: is this statement true of the code? | 0 of 205 false claims confirmed, but only 44 of those came from a real assistant; 640 of 775 true real claims confirmed (82.6%, target 90%) |
| **Works, misses things** | `get_callers` and impact | 0 false callers on 22 symbols; 53 of 119 call sites found (44.5%, target 90%), none of those in tests |
| **Experimental** | VS Code extension and chat | Written answers need Ollama; 17 of 36 delivered answers were correct |
| **Does not exist yet** | Plain-language explanations of a change, claims in free text, re-indexing while the MCP server runs, a published VS Code extension | |

Small sets, graded by scripts and AI sessions, not by an outside person. All results and failed targets: [docs/RESULTS.md](docs/RESULTS.md). More detail: [Limits](#limits).

## Quick start (about 10 minutes)

You need Git, Node.js 22.5 or later, and, for part 2, Claude Code or another MCP client. No model and no VS Code are needed.

```bash
git clone https://github.com/RohanLC1263/RepoGuide.git
cd RepoGuide
npm ci
npm run compile
npm run demo
```

`npm run demo` takes a few seconds. It indexes a small bundled repository, makes a scripted edit, prints the briefing and checks three statements about the code: one confirmed, one contradicted, one it cannot determine. It works on a temporary copy and deletes it.

`npm ci` prints deprecation and audit warnings. On one Windows 11 laptop, clone to the end of the demo took 42 s with a warm npm cache. With an empty cache `npm ci` alone took 313 s.

### 1. See what changed in a repository

```bash
npm run changes -- ../your-repo --base HEAD~5     # the last 5 commits plus uncommitted work
npm run changes -- ../your-repo --mark-read       # "I have seen this"
npm run changes -- ../your-repo                   # only what happened since
```

### 2. Give your assistant the fact tools

Build the index once. It goes in `your-repo/.repoguide/`, which ignores itself in git.

```bash
npm run index -- ../your-repo
```

No model is needed. If Ollama is running with `nomic-embed-text` and answers in time, the index also gets local embeddings, which takes longer; the fact tools do not need them. Add `--verbose` to see the indexer's log.

Then save this as `.mcp.json` in the root of **your** repository, with real absolute paths (forward slashes work on Windows):

```json
{
  "mcpServers": {
    "repoguide": {
      "command": "node",
      "args": [
        "/absolute/path/to/RepoGuide/out/mcp/mcpServer.js",
        "--workspaceRoot", "/absolute/path/to/your-repo",
        "--repoguideDir", "/absolute/path/to/your-repo/.repoguide"
      ],
      "env": { "REPOGUIDE_EMBEDDINGS": "off" }
    }
  }
}
```

The file holds paths from your machine, so do not commit it. This config was last tested on 2026-12-30 with Claude Code on Windows. Then, in your repository:

```bash
claude --mcp-config .mcp.json
```

Ask, for example: *"Using the repoguide tools: what changed since HEAD~5, what calls `<a function>`, what is the value of `<a constant>`, does the code use Redis, and check these claims."*

| Tool | Answers |
|---|---|
| `get_changes` | What changed since a commit or date, with affected callers |
| `get_callers` | Who calls this function, with file and line |
| `get_value` | What this constant or default is set to, or `cannot_determine` |
| `check_existence` | `found`, `partly_found` or `not_found` by text search, with what was searched |
| `check_claims` | A verdict per structured claim: `confirmed`, `contradicted`, `cannot_determine`, … |

The index is built once and the server loads it at startup. After larger edits, rebuild it and restart the client; results say `stale: true` when a file they name has changed since indexing. All 16 tools are described in [docs/DETAILS.md](docs/DETAILS.md#mcp-server-for-coding-agents).

## Demo: real output

Run on [`websockets/ws`](https://github.com/websockets/ws) at `3a8b9b9`. Claude Code was asked to cut the default close timeout from 30 to 10 seconds and to make `ping()` return early on a closed socket. The briefing afterwards:

```text
Changes from 3a8b9b9 to now, including uncommitted work · 14:21
1 area changed · 1 function or class · 1 value · 0 callers to look at

▸ lib
  • method changed WebSocket.ping() (lib/websocket.js:385) (uncommitted)
    imported by 3 files: index.js, lib/stream.js, lib/websocket-server.js
  • condition added in WebSocket.ping: this.readyState === WebSocket.CLOSED (lib/websocket.js:390) (uncommitted)
  • module.exports.CLOSE_TIMEOUT changed from 30000 to 10000 (lib/constants.js:10) (uncommitted)
    imported by 14 files: lib/buffer-util.js, lib/event-target.js, lib/permessage-deflate.js, lib/receiver.js, lib/sender.js, …
```

If the assistant still claims the old value, the fact checker contradicts it with the line:

```json
{ "claim": { "type": "value_of", "subject": "CLOSE_TIMEOUT", "value": "30000" },
  "checked": false, "verdict": "contradicted",
  "correction": "`CLOSE_TIMEOUT` is set to `10000` at lib/constants.js:10." }
```

And when the code does not say, it says that:

```text
The code does not give a value for `EMPTY_BUFFER`: no value is written where it is set. It is decided when the program runs.
```

More real responses: [docs/demo/MCP_TRANSCRIPT.md](docs/demo/MCP_TRANSCRIPT.md). Video script: [docs/demo/DEMO_SCRIPT.md](docs/demo/DEMO_SCRIPT.md).

## How it works

RepoGuide parses your files with tree-sitter and records functions, classes, values, conditions and calls. The briefing compares the old version from git with the new one on disk, unit by unit. The MCP tools answer from that index and from text searches of the working tree, and no language model writes or chooses these answers. When a call cannot be resolved or a value is computed at run time, the answer says so. "Checked" means only that a structured claim matched the code with a precise basis, not that the code is correct or behaves that way when it runs.

## Limits

Numbers in `#` are rows in the [issue ledger](docs/ISSUE_LEDGER.md).

**The briefing**
- In an exported JavaScript or TypeScript object literal such as `module.exports = {…}`, only changed literal values are reported. Added or removed properties and computed values such as `Buffer.alloc(0)` are not (#163, #135).
- Callers matched only by name can be wrong: 4 of 40 sampled (#136).
- Facts (values, conditions, calls) are for TypeScript, JavaScript and Python; other languages are reported by unit only.
- Slow on large change sets, mostly from searching for callers (#137).

**The fact tools**
- Direct callers only, and calls from tests are largely missing from the call graph (#148).
- "Is X used?" is a text search: other wordings are not found, and absent features often show as "partly found" (#142, #145).
- `check_claims` takes structured claims, not sentences, and leaves many true claims undecided (#159). It does not contradict `changed` claims (#161).
- Value lookup covers Python, JavaScript and TypeScript, and can answer about the wrong subject (#149).

**Setup and scope**
- No automatic re-index while the server runs.
- Not measured on large codebases. Tried on Windows only.
- `npm audit` still reports 25 affected packages, 2 of them production dependencies; which ones and why: [docs/SECURITY_NOTES.md](docs/SECURITY_NOTES.md) (#168).
- The VS Code extension and its chat are experimental, older and weaker (17 of 36 delivered answers correct; [docs/RESULTS.md](docs/RESULTS.md)). Written answers need Ollama; without it the chat says what to install and still answers questions such as "who calls X". To try it from source, use Ctrl+F5, not F5 ([docs/DETAILS.md](docs/DETAILS.md#from-source-development--f5-launch), #173).
- Ollama's `qwen2.5-coder:3b`, the extension's default planning model, is under the non-commercial [Qwen Research License](https://huggingface.co/Qwen/Qwen2.5-Coder-3B). The preview's command line and fact tools do not use it.

## Privacy

The briefing and the fact tools make no network calls on computed answers. `ask_repoguide` and the extension send text to Ollama on your machine, and the extension downloads public model files on first use. Details: [docs/DETAILS.md](docs/DETAILS.md#privacy). Your MCP client (for example Claude Code) sends what it reads, including tool results, to its own provider.

## More

- [docs/RESULTS.md](docs/RESULTS.md): measured results and failed bars
- [docs/DETAILS.md](docs/DETAILS.md): extension, chat, settings, full MCP reference, development
- [LICENSE](LICENSE): MIT
