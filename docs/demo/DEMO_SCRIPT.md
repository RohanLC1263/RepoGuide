# Demo video script (2 to 3 minutes)

**One line:** after Claude Code edits your repo, RepoGuide shows what changed and checks what the assistant claims.

Outputs shown are from real runs: the fact checks on 2026-12-25, the Scene 3 briefing on 2026-12-29 after the same two edits were applied by script. An assistant may word or place its edit differently on the day, so rehearse once and read what you actually get.

## Before recording (not on camera)

Put `RepoGuide` and `ws` side by side in one folder.

```bash
# in RepoGuide
npm ci && npm run compile

# next to it
git clone https://github.com/websockets/ws.git
git -C ws checkout 3a8b9b9eda836eeaf96149b123d6fae52eec4bb0

# in RepoGuide: build the index
npm run index -- ../ws
npm run changes -- ../ws --mark-read
```

Add `ws/.mcp.json` as in the README, and add `.mcp.json` to `ws/.git/info/exclude` so it does not show as a change. To record a second take: `git -C ws checkout -- .`

## Scene 1: the problem (15 s)

**Say:** "I let an AI assistant edit code I didn't write. It tells me what it did. I want to check that against the code, not take its word."

## Scene 2: the edit (30 s)

In `ws`, start `claude --mcp-config .mcp.json` and give it:

> In lib/constants.js change the default close timeout from 30 seconds to 10 seconds. In lib/websocket.js, make WebSocket.ping return early without doing anything when the socket is already closed. Edit only those two files. Then describe what you changed in two sentences.

**Say:** "Two small changes. Here is its own summary."

## Scene 3: what changed (40 s)

In `RepoGuide`:

```bash
npm run changes -- ../ws
```

Expected:

```text
1 area changed · 1 function or class · 1 value · 0 callers to look at

▸ lib
  • method changed WebSocket.ping() (lib/websocket.js:385) (uncommitted)
    imported by 3 files: index.js, lib/stream.js, lib/websocket-server.js
  • condition added in WebSocket.ping: this.readyState === WebSocket.CLOSED (lib/websocket.js:390) (uncommitted)
  • module.exports.CLOSE_TIMEOUT changed from 30000 to 10000 (lib/constants.js:10) (uncommitted)
    imported by 14 files: lib/buffer-util.js, lib/event-target.js, lib/permessage-deflate.js, lib/receiver.js, lib/sender.js, …
```

**Say:** "From git and the files, with no model: `ping` changed and gained this condition, and the timeout went from 30000 to 10000, with the line and the 14 files that import it."

## Scene 4: checking the claims (50 s)

In the same Claude Code session:

> Use the repoguide tools. check_claims: is CLOSE_TIMEOUT 30000, and is it 10000?

Expected: **contradicted** for 30000, with "`CLOSE_TIMEOUT` is set to `10000` at lib/constants.js:10", and **confirmed** for 10000.

**Say:** "The fact checker reads the current file. The old value is contradicted, with the line. The new one is confirmed. 'Confirmed' means it matches the code, not that the code is right."

## Scene 5: what it cannot determine (25 s)

> Use get_value on EMPTY_BUFFER.

Expected: "The code does not give a value for `EMPTY_BUFFER`: no value is written where it is set. It is decided when the program runs."

**Say:** "It is `Buffer.alloc(0)`. A person can tell that is an empty buffer. RepoGuide does not evaluate code, so it says it cannot determine the value instead of guessing."

## Close (15 s)

**Say:** "It's a preview. On 1,315 test claims it confirmed none of the 205 false ones, but only 44 of those came from a real assistant, and it confirmed 82.6% of the true real ones against a target of 90%. The failed bars are written down next to the passes."

Do not say "verified", "production-ready" or "never wrong".
