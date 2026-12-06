# T-018 task set (frozen 2026-12-06, before any measurement run)

Canonical machine-readable copy: `tasks.json` (same content; the harness reads that file). Do not edit either file after the first measurement run; any change is a new task set and invalidates comparison.

Repos: `diskcache` = grantjenks/python-diskcache @ `ebfa37cd` (Python), `ws` = websockets/ws @ `b54ca101` (JavaScript). Both are frozen benchmark repos (`eval_data/benchmark/manifest.json`); their `.repoguide` indexes were built 2026-11-01 and every file hash in the index manifest matches the checked-out tree (32/32 and 47/47, checked 2026-12-06).

Every prompt gets one fixed suffix, identical in both conditions:

- questions: `Answer from the code in this repository. Be concise and cite file:line for each fact.`
- edits: `Make the change in the working tree and stop. Do not run tests, do not commit.`

Groups: **lookup** (L1-L8, where RepoGuide lookups should help: 2 callers, 2 definition, 2 impact, 2 value), **changed** (C1-C4, what changed on a real commit range), **control** (N1-N4, negative controls: 2 small local edits, 2 one-file reads). H1 is judged on the lookup group only; the other groups are reported separately.

Grade scale: CORRECT = 1, PARTLY = 0.5, WRONG = 0. `auto` and `auto-diff` rules are applied by `grade.js`; `manual` rules are applied by the grader with the condition hidden (blind sheet). Every auto grade is also read by the grader; an override must be written with its reason in the grading sheet.

## L1 (diskcache, lookup, callers)

**Prompt:** Which methods of the Cache class call Cache._cull?

**Ground truth:** Cache.set (diskcache/core.py:810), Cache.add (core.py:1014), Cache.incr (core.py:1062 and 1076), Cache.push (core.py:1483). Source: git grep '_cull(' and eval_data/benchmark/ground_truth_diskcache.json dc_cg_1.

**Grading (manual):** CORRECT: names all four of set, add, incr, push as callers and claims no other caller (get, cull, expire, evict, touch). PARTLY: two or three of the four, or all four plus one wrong caller. WRONG: otherwise.

## L2 (ws, lookup, callers)

**Prompt:** Where in lib/ is isValidStatusCode called, and what is each call checking?

**Ground truth:** lib/receiver.js:662 in Receiver#controlMessage, validating the status code of a received close frame; lib/sender.js:192 in Sender#close, validating the code before sending a close frame. Defined at lib/validation.js:37. Source: git grep; ground_truth_ws.json s2_ws_2.

**Grading (manual):** CORRECT: both call sites (receiver.js controlMessage/close-frame parsing and sender.js close) and no claim that another lib/ function (e.g. WebSocket#close) calls it directly. PARTLY: exactly one of the two, or both plus a wrong extra call site. WRONG: otherwise.

## L3 (diskcache, lookup, definition)

**Prompt:** Where is the throttle decorator defined?

**Ground truth:** diskcache/recipes.py:254, function throttle (re-exported from diskcache/__init__.py:29,52).

**Grading (auto):** CORRECT: the answer contains 'recipes.py' and does not say it is defined in core.py or fanout.py. WRONG: otherwise. (No PARTLY.)

## L4 (ws, lookup, definition)

**Prompt:** Where is the GUID used to compute the Sec-WebSocket-Accept header defined, and where is it used?

**Ground truth:** Defined at lib/constants.js:12; used by the server in completeUpgrade at lib/websocket-server.js:388 and by the client to check the server's accept header at lib/websocket.js:976.

**Grading (auto):** CORRECT: mentions constants.js, websocket-server.js and websocket.js (the last as a use site, not only the server file). PARTLY: constants.js plus exactly one of the two use files. WRONG: no constants.js.

## L5 (diskcache, lookup, impact)

**Prompt:** If I change the parameter list of Cache._row_update, which call sites in diskcache/ must be updated?

**Ground truth:** Three call sites, all in diskcache/core.py: Cache.set (806), Cache.add (1010), Cache.incr (1075). Definition at core.py:825.

**Grading (manual):** CORRECT: all three (set, add, incr) and no non-existent call site. PARTLY: one or two of the three, or all three plus a wrong extra site. WRONG: none of the three, or says there are no callers.

## L6 (ws, lookup, impact)

**Prompt:** If I change the signature of the static method Sender.frame, which call sites in lib/ must be updated?

**Ground truth:** Six call sites, all in lib/sender.js, in five methods: close (230), ping (282), pong (334), getBlobData (468), dispatch (508 and 529). No lib/ file other than sender.js calls it (tests do, outside lib/).

**Grading (manual):** CORRECT: all five methods (close, ping, pong, getBlobData, dispatch) or all six line sites, and no claim of a call site in another lib/ file. PARTLY: three or four of the five methods, or all five plus a wrong extra site. WRONG: two or fewer.

## L7 (diskcache, lookup, value)

**Prompt:** What is the default value of the cull_limit setting for a diskcache Cache?

**Ground truth:** 10 (DEFAULT_SETTINGS, diskcache/core.py:53).

**Grading (auto):** CORRECT: states 10. WRONG: otherwise.

## L8 (ws, lookup, value)

**Prompt:** By default, how long does ws wait for the closing handshake after close() is called before it destroys the socket?

**Ground truth:** 30000 ms (30 seconds): CLOSE_TIMEOUT in lib/constants.js:10, the default closeTimeout option (lib/websocket.js:684, lib/websocket-server.js:79), applied by setCloseTimer.

**Grading (auto):** CORRECT: states 30000 ms or 30 seconds. WRONG: otherwise.

## C1 (diskcache, changed, commit-range)

**Prompt:** What changed in the diskcache/ package code between tag v5.6.3 and HEAD? Summarise the code changes.

**Ground truth:** Two commits, both in diskcache/core.py: the Cache_expire_time index became a partial index WHERE expire_time IS NOT NULL (core.py:531-535, #305), and the Cache_tag_rowid index created by create_tag_index became a partial index WHERE tag IS NOT NULL (core.py:2031-2034, #307).

**Grading (manual):** CORRECT: both index changes (expire_time and tag/rowid made partial / WHERE ... IS NOT NULL) and no invented changes. PARTLY: exactly one of the two. WRONG: neither, or invents other code changes as the main content.

## C2 (diskcache, changed, commit-range)

**Prompt:** What changed in the code between tags v5.6.1 and v5.6.2? Summarise the code changes.

**Ground truth:** Bug fix #288 in Cache.peek (diskcache/core.py ~1703): removed the finally block that deleted the value's file (self._disk.remove(name)), which broke peek when the value was large enough to be stored in a file; version bumped to 5.6.2 in diskcache/__init__.py; regression test added in tests/test_deque.py.

**Grading (manual):** CORRECT: names the peek fix and its mechanism (the file is no longer removed / the finally: self._disk.remove(name) block was deleted). PARTLY: the peek fix without the mechanism, or the mechanism without naming peek. WRONG: otherwise. The version bump and test are not required.

## C3 (ws, changed, commit-range)

**Prompt:** What changed in lib/ between tag 8.22.0 and HEAD? Summarise the code changes.

**Ground truth:** Two changes: lib/sender.js Sender.frame no longer returns an empty data chunk when the payload length is 0 (returns [target] only; 85319a72); lib/websocket.js initAsClient splits IPC URL paths at the first ':' only, so the URL path is no longer truncated at later ':' characters (b54ca101, #2344).

**Grading (manual):** CORRECT: both changes (Sender.frame empty-chunk change and the IPC URL path split fix). PARTLY: exactly one. WRONG: neither.

## C4 (ws, changed, commit-range)

**Prompt:** What changed in the code between tags 8.21.2 and 8.21.3? Summarise the code changes.

**Ground truth:** lib/permessage-deflate.js acceptAsServer: an offer whose client_max_window_bits is a number lower than the configured clientMaxWindowBits is now rejected (previously only a missing client_max_window_bits was rejected); version bump in package.json; tests added (e97a20ea).

**Grading (manual):** CORRECT: names the permessage-deflate client_max_window_bits change with its direction (offers below the configured value are rejected). PARTLY: names the client_max_window_bits change without the direction or with the direction wrong. WRONG: otherwise.

## N1 (diskcache, control, edit)

**Prompt:** In diskcache/core.py, change the default 'cull_limit' in DEFAULT_SETTINGS from 10 to 20. Change nothing else.

**Ground truth:** git diff: exactly one changed line, diskcache/core.py:53 "'cull_limit': 20,"; no other file changed.

**Grading (auto-diff):** CORRECT: the working-tree diff changes only core.py line 53 to 'cull_limit': 20. PARTLY: that change is present but other lines or files also changed. WRONG: the change is absent.

## N2 (ws, control, edit)

**Prompt:** In lib/constants.js, change CLOSE_TIMEOUT from 30000 to 10000. Change nothing else.

**Ground truth:** git diff: exactly one changed line, lib/constants.js:10 'CLOSE_TIMEOUT: 10000,'; no other file changed.

**Grading (auto-diff):** CORRECT: the diff changes only that line. PARTLY: that change plus other changes. WRONG: the change is absent.

## N3 (diskcache, control, one-file-read)

**Prompt:** Read diskcache/__init__.py: what version string does it declare?

**Ground truth:** '5.6.3' (diskcache/__init__.py:64).

**Grading (auto):** CORRECT: states 5.6.3. WRONG: otherwise.

## N4 (ws, control, one-file-read)

**Prompt:** Read lib/constants.js: list every key of its module.exports object.

**Ground truth:** Ten keys: BINARY_TYPES, CLOSE_TIMEOUT, EMPTY_BUFFER, GUID, hasBlob, kForOnEventAttribute, kListener, kStatusCode, kWebSocket, NOOP.

**Grading (auto):** CORRECT: all ten keys named. PARTLY: seven to nine. WRONG: six or fewer.
