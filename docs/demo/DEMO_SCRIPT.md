# Demo video script (2 to 3 minutes)

**One line:** after an assistant edits your repo, RepoGuide shows what changed and checks what the assistant claims.

The main version is one command, `npm run demo`. It uses a small bundled repository and a scripted edit, so the output is the same every time. Only the clock time, the timestamps, the working tree id and the seconds differ. A longer version with a real assistant on a real repository is at the end.

## Before recording (not on camera)

```bash
npm ci
npm run demo      # builds RepoGuide the first time; run it once so the recording has no build step
```

Use a terminal at least 110 characters wide. Record with `npm run -s demo`, which hides npm's own two lines. You need Node.js 22.5 or later and Git; no model, no network and no VS Code.

## Scene 1: the problem (15 s)

**Say:** "I let an AI assistant edit code I didn't write. It tells me what it did. I want to check that against the code, not take its word."

## Scene 2: index and edit (30 s)

```bash
npm run -s demo
```

Expected:

```text
RepoGuide demo: what did the assistant change, and is what it says true?

== 1. Index a small repository (no model, no network) ======================

  demo-repo: 11 units, 62 facts

== 2. An assistant edits two files (scripted here) =========================

  lib/connection.js
    +    if (this.closed) {
    +      return;
    +    }
  lib/constants.js
    -  CLOSE_TIMEOUT: 30000,
    +  CLOSE_TIMEOUT: 10000,
```

**Say:** "This is a small bundled repository. The edit is scripted so you can run the same thing: a timeout goes from 30 to 10 seconds, and `ping` returns early on a closed connection."

## Scene 3: what changed (40 s)

Expected:

```text
== 3. What changed: npm run changes ========================================

  Changes from e6d4c1f to now, including uncommitted work · 16:03
    base: since commit e6d4c1f
    snapshot: base e6d4c1fc7248, head e6d4c1fc7248, working tree a8977e95bcc0, taken 2026-12-30T10:33:34.456Z
  1 area changed · 1 function or class · 1 value · 1 caller to look at

  ▸ lib
    • method changed Connection.ping() (lib/connection.js:12) (uncommitted)
      could be affected: 1 callers of Connection.ping (1 by name only)
        - startHeartbeat lib/heartbeat.js:6 [by name]
      imported by 1 file: index.js
    • condition added in Connection.ping: this.closed (lib/connection.js:13) (uncommitted)
    • module.exports.CLOSE_TIMEOUT changed from 30000 to 10000 (lib/constants.js:4) (uncommitted)
      imported by 2 files: lib/connection.js, lib/heartbeat.js

  How this was checked:
    4 file versions parsed (new side from disk, old side from git); no model was used.
    callers: program graph built 2026-12-30T10:33:34.274Z.
    took 0.7 s
```

**Say:** "From git and the files, with no model: `ping` changed and gained this condition, the timeout went from 30000 to 10000, and the heartbeat calls `ping`. 'By name' means that caller was matched by name only, so check it."

## Scene 4: checking the claims (50 s)

Expected:

```text
== 4. Is what the assistant says true? MCP tool check_claims ===============

  "CLOSE_TIMEOUT is now 10000"
    CONFIRMED  Matches lib/constants.js:4.

  "CLOSE_TIMEOUT is still 30000"
    CONTRADICTED  `CLOSE_TIMEOUT` is set to `10000` at lib/constants.js:4.

  "EMPTY_BUFFER is 0"
    CANNOT DETERMINE  `EMPTY_BUFFER` is computed when the program runs at lib/constants.js:6.

"Confirmed" means the statement matches the code, not that the code is right.
```

**Say:** "These are three statements an assistant could make. The checker reads the current files. The new value is confirmed, and the old one is contradicted with the line. The last one is computed when the program runs, so it says it cannot determine it instead of guessing. The quotes are my wording; what the tool receives is a structured claim."

## Close (15 s)

**Say:** "It's a preview. On 1,315 test claims it confirmed none of the 205 false ones, but only 44 of those came from a real assistant, and it confirmed 82.6% of the true real ones against a target of 90%. The failed bars are written down next to the passes."

Do not say "verified", "production-ready" or "never wrong".

## Longer version: a real assistant on a real repository

An assistant may word or place its edit differently on the day, so rehearse once and read what you actually get. Put `RepoGuide` and `ws` side by side in one folder.

```bash
# next to RepoGuide
git clone https://github.com/websockets/ws.git
git -C ws checkout 3a8b9b9eda836eeaf96149b123d6fae52eec4bb0

# in RepoGuide
npm run index -- ../ws
npm run changes -- ../ws --mark-read
```

Add `ws/.mcp.json` as in the [README](../../README.md#2-give-your-assistant-the-fact-tools), and add `.mcp.json` to `ws/.git/info/exclude` so it does not show as a change. To record a second take: `git -C ws checkout -- .`

1. In `ws`, start `claude --mcp-config .mcp.json` and give it:

   > In lib/constants.js change the default close timeout from 30 seconds to 10 seconds. In lib/websocket.js, make WebSocket.ping return early without doing anything when the socket is already closed. Edit only those two files. Then describe what you changed in two sentences.

2. In `RepoGuide`, run `npm run changes -- ../ws`. Expected, after the header lines:

   ```text
   1 area changed · 1 function or class · 1 value · 0 callers to look at

   ▸ lib
     • method changed WebSocket.ping() (lib/websocket.js:385) (uncommitted)
       imported by 3 files: index.js, lib/stream.js, lib/websocket-server.js
     • condition added in WebSocket.ping: this.readyState === WebSocket.CLOSED (lib/websocket.js:390) (uncommitted)
     • module.exports.CLOSE_TIMEOUT changed from 30000 to 10000 (lib/constants.js:10) (uncommitted)
       imported by 14 files: lib/buffer-util.js, lib/event-target.js, lib/permessage-deflate.js, lib/receiver.js, lib/sender.js, …
   ```

3. In the same Claude Code session:

   > Use the repoguide tools. check_claims: is CLOSE_TIMEOUT 30000, and is it 10000?

   Expected: **contradicted** for 30000, with "`CLOSE_TIMEOUT` is set to `10000` at lib/constants.js:10", and **confirmed** for 10000.

4. Then:

   > Use get_value on EMPTY_BUFFER.

   Expected: "The code does not give a value for `EMPTY_BUFFER`: no value is written where it is set. It is decided when the program runs."
