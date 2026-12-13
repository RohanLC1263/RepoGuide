"""Five simulated terminal-agent sessions for the S4 briefing evaluation (T-020).

Each session clones a pinned repo into a scratch folder, marks the briefing as read, then edits
files from this script (outside VS Code, like a terminal agent), committing some edits and
leaving others staged, unstaged or untracked. The expected edits are written by hand from the
edits themselves, before the briefing code exists. Rules: eval_data/benchmark_fr/briefing_S4_prereg.md.

Usage: python scripts/briefing-eval/sessions.py <scratch-dir> <out-dir> [--index-cmd "<cmd {repo}>"]
"""
import json
import os
import shlex
import shutil
import subprocess
import sys

REPOGUIDE = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CLI = os.path.join(REPOGUIDE, "out", "changes", "changesCli.js")

BACKOFF_JS = """'use strict';

const MAX_BACKOFF_MS = 30000;

function backoffDelay(attempt) {
  const delay = 100 * 2 ** attempt;
  return Math.min(delay, MAX_BACKOFF_MS);
}

module.exports = { backoffDelay };
"""

BACKOFF_PY = '''"""Retry backoff helper."""

MAX_BACKOFF = 30.0


def backoff_delay(attempt):
    delay = 0.1 * 2 ** attempt
    return min(delay, MAX_BACKOFF)
'''

BACKOFF_TS = """export const MAX_BACKOFF_MS = 30_000;

export function backoffDelay(attempt: number): number {
    const delay = 100 * 2 ** attempt;
    return Math.min(delay, MAX_BACKOFF_MS);
}
"""


def U(file, name, cls, committed, **kw):
    return dict(type="unit", file=file, name=name, cls=cls, committed=committed, **kw)


def F(kind, file, name, before, after, committed):
    return dict(type="fact", kind=kind, file=file, name=name, before=before, after=after, committed=committed)


SESSIONS = [
    {
        "id": "SIM-1", "repo": "C:/Users/rohan/RepoGuideClones/ws", "sha": "b54ca101d1c6927b318f8748523e54c998cdd63e",
        "index": True,
        "steps": [
            ("mark_read",),
            ("replace", "lib/sender.js", "const RANDOM_POOL_SIZE = 8 * 1024;", "const RANDOM_POOL_SIZE = 16 * 1024;"),
            ("replace", "lib/sender.js", "  if (typeof cb === 'function') cb(err);\n\n  for",
             "  if (cb !== undefined && typeof cb === 'function') cb(err);\n\n  for"),
            ("git", "commit", "-am", "agent: bigger random pool, stricter callback check"),
            # uncommitted: rename toArrayBuffer -> toArrayBufferCopy, with its import, export and call
            ("replace", "lib/buffer-util.js", "function toArrayBuffer(buf) {", "function toArrayBufferCopy(buf) {"),
            ("replace", "lib/buffer-util.js", "  toArrayBuffer,", "  toArrayBufferCopy,"),
            ("replace", "lib/receiver.js", "const { concat, toArrayBuffer, unmask } = require('./buffer-util');",
             "const { concat, toArrayBufferCopy, unmask } = require('./buffer-util');"),
            ("replace", "lib/receiver.js", "data = toArrayBuffer(concat(fragments, messageLength));",
             "data = toArrayBufferCopy(concat(fragments, messageLength));"),
            # uncommitted: delete emitClose and inline it at its two call sites
            ("replace", "lib/stream.js", "function emitClose(stream) {\n  stream.emit('close');\n}\n\n", ""),
            ("replace", "lib/stream.js", "process.nextTick(emitClose, duplex);", "process.nextTick(() => duplex.emit('close'));", 2),
            # staged, not committed: a changed condition
            ("replace", "lib/receiver.js", "if (!isValidStatusCode(code)) {", "if (!isValidStatusCode(code) || code === 1015) {"),
            ("git", "add", "lib/receiver.js"),
            # untracked new file
            ("write", "lib/backoff.js", BACKOFF_JS),
        ],
        "expected": [
            U("lib/sender.js", "RANDOM_POOL_SIZE", "modified", True),
            F("value_changed", "lib/sender.js", "RANDOM_POOL_SIZE", "8", "16", True),
            U("lib/sender.js", "callCallbacks", "modified", True),
            F("condition_changed", "lib/sender.js", "callCallbacks", "typeof cb === 'function'", "cb !== undefined", True),
            U("lib/buffer-util.js", "toArrayBufferCopy", "moved", False, oldName="toArrayBuffer"),
            U("lib/receiver.js", "Receiver.dataMessage", "modified", False),
            U("lib/stream.js", "emitClose", "removed", False),
            U("lib/stream.js", "createWebSocketStream", "modified", False),
            U("lib/receiver.js", "Receiver.controlMessage", "modified", False),
            F("condition_changed", "lib/receiver.js", "Receiver.controlMessage", "!isValidStatusCode(code)", "code === 1015", False),
            U("lib/backoff.js", "MAX_BACKOFF_MS", "added", False),
            U("lib/backoff.js", "backoffDelay", "added", False),
        ],
    },
    {
        "id": "SIM-2", "repo": "C:/Users/rohan/RepoGuideClones/python-diskcache", "sha": "ebfa37cd99d7ef716ec452ad8af4b4276a8e2233",
        "index": False,
        "steps": [
            ("mark_read",),
            ("replace", "diskcache/core.py", "DBNAME = 'cache.db'", "DBNAME = 'cache.sqlite3'"),
            ("replace", "diskcache/core.py", "    'cull_limit': 10,", "    'cull_limit': 5,"),
            ("replace", "diskcache/core.py", "                if count == 10:", "                if count >= 10:"),
            ("git", "commit", "-am", "agent: rename db file, smaller cull limit"),
            # uncommitted: rename full_name -> qualified_name everywhere
            ("replace", "diskcache/core.py", "def full_name(func):", "def qualified_name(func):"),
            ("replace", "diskcache/core.py", "base = (full_name(func),)", "base = (qualified_name(func),)"),
            ("replace", "diskcache/djangocache.py", "from .core import ENOVAL, args_to_key, full_name",
             "from .core import ENOVAL, args_to_key, qualified_name"),
            ("replace", "diskcache/djangocache.py", "base = (full_name(func),)", "base = (qualified_name(func),)"),
            ("replace", "diskcache/recipes.py", "from .core import ENOVAL, args_to_key, full_name",
             "from .core import ENOVAL, args_to_key, qualified_name"),
            ("replace", "diskcache/recipes.py", "key = full_name(func) if name is None else name",
             "key = qualified_name(func) if name is None else name", 2),
            ("replace", "diskcache/recipes.py", "base = (full_name(func),)", "base = (qualified_name(func),)"),
            # uncommitted: delete a class
            ("replace", "diskcache/core.py", "class UnknownFileWarning(UserWarning):\n    \"\"\"Warning used by Cache.check for unknown files.\"\"\"\n\n\n", ""),
            # staged: a changed condition
            ("replace", "diskcache/core.py", "        if kwargs:\n            key += tuple(type(value)",
             "        if kwargs and typed:\n            key += tuple(type(value)"),
            ("git", "add", "diskcache/core.py"),
            ("write", "diskcache/backoff.py", BACKOFF_PY),
        ],
        "expected": [
            U("diskcache/core.py", "DBNAME", "modified", True),
            F("value_changed", "diskcache/core.py", "DBNAME", "cache.db", "cache.sqlite3", True),
            U("diskcache/core.py", "DEFAULT_SETTINGS", "modified", True),
            F("value_changed", "diskcache/core.py", "cull_limit", "10", "5", True),
            U("diskcache/core.py", "Disk._write", "modified", True),
            F("condition_changed", "diskcache/core.py", "Disk._write", "count == 10", "count >= 10", True),
            U("diskcache/core.py", "qualified_name", "moved", False, oldName="full_name"),
            U("diskcache/core.py", "Cache.memoize", "modified", False),
            U("diskcache/djangocache.py", "DjangoCache.memoize", "modified", False),
            U("diskcache/recipes.py", "throttle", "modified", False),
            U("diskcache/recipes.py", "barrier", "modified", False),
            U("diskcache/recipes.py", "memoize_stampede", "modified", False),
            U("diskcache/core.py", "UnknownFileWarning", "removed", False),
            U("diskcache/core.py", "args_to_key", "modified", False),
            F("condition_changed", "diskcache/core.py", "args_to_key", "kwargs", "kwargs and typed", False),
            U("diskcache/backoff.py", "MAX_BACKOFF", "added", False),
            U("diskcache/backoff.py", "backoff_delay", "added", False),
        ],
    },
    {
        "id": "SIM-3", "repo": "C:/Users/rohan/RepoGuideClones/tinydb", "sha": "edff96aeb2616402e9489d46e90a592c05565621",
        "index": True,
        "steps": [
            # already uncommitted when the briefing is marked as read: must NOT be reported afterwards
            ("replace", "tinydb/utils.py", "def with_typehint(baseclass: type[T]):", "def with_typehint(baseclass: type[T]):  # seen before"),
            ("mark_read",),
            ("replace", "tinydb/middlewares.py", "    WRITE_CACHE_SIZE = 1000", "    WRITE_CACHE_SIZE = 100"),
            ("replace", "tinydb/storages.py", "if base_dir and not os.path.exists(base_dir):", "if base_dir and not os.path.isdir(base_dir):"),
            ("git", "add", "tinydb/middlewares.py", "tinydb/storages.py"),
            ("git", "commit", "-m", "agent: smaller write cache, isdir check"),
            # uncommitted: rename is_sequence -> is_list_like with its four call sites
            ("replace", "tinydb/queries.py", "def is_sequence(obj):", "def is_list_like(obj):"),
            ("replace", "tinydb/queries.py", "return is_sequence(value)", "return is_list_like(value)", 4),
            # uncommitted: delete a whole file from disk (not staged)
            ("delete", "tinydb/mypy_plugin.py"),
            # uncommitted: a class attribute string changed
            ("replace", "tinydb/database.py", "    default_table_name = '_default'", "    default_table_name = '_main'"),
            ("write", "tinydb/retry.py", BACKOFF_PY),
        ],
        "expected": [
            U("tinydb/middlewares.py", "CachingMiddleware", "modified", True),
            F("value_changed", "tinydb/middlewares.py", "WRITE_CACHE_SIZE", "1000", "100", True),
            U("tinydb/storages.py", "touch", "modified", True),
            F("condition_changed", "tinydb/storages.py", "touch", "os.path.exists", "os.path.isdir", True),
            U("tinydb/queries.py", "is_list_like", "moved", False, oldName="is_sequence"),
            U("tinydb/queries.py", "Query.any", "modified", False),
            U("tinydb/queries.py", "Query.all", "modified", False),
            U("tinydb/mypy_plugin.py", "T", "removed", False),
            U("tinydb/mypy_plugin.py", "CB", "removed", False),
            U("tinydb/mypy_plugin.py", "DynamicClassDef", "removed", False),
            U("tinydb/mypy_plugin.py", "TinyDBPlugin", "removed", False),
            U("tinydb/mypy_plugin.py", "TinyDBPlugin.__init__", "removed", False),
            U("tinydb/mypy_plugin.py", "TinyDBPlugin.get_dynamic_class_hook", "removed", False),
            U("tinydb/mypy_plugin.py", "plugin", "removed", False),
            U("tinydb/database.py", "TinyDB", "modified", False),
            F("value_changed", "tinydb/database.py", "default_table_name", "_default", "_main", False),
            U("tinydb/retry.py", "MAX_BACKOFF", "added", False),
            U("tinydb/retry.py", "backoff_delay", "added", False),
        ],
    },
    {
        "id": "SIM-4", "repo": "C:/Projects/RepoGuide", "sha": "4fb30713",
        "index": False,
        "steps": [
            ("mark_read",),
            ("replace", "src/indexing/embeddingMode.ts", "const PROBE_TIMEOUT_MS = 3000;", "const PROBE_TIMEOUT_MS = 5000;"),
            ("replace", "src/indexing/embeddingMode.ts", "    if (setting === 'off') {", "    if (setting === 'off' || setting === undefined) {"),
            ("git", "commit", "-am", "agent: longer probe timeout"),
            # staged: rename a file (git mv) and update its importers
            ("git", "mv", "src/store/repoguideDirIgnore.ts", "src/store/repoguideIgnoreFile.ts"),
            ("replace", "src/indexing/indexManager.ts", "from '../store/repoguideDirIgnore';", "from '../store/repoguideIgnoreFile';"),
            ("replace", "src/mcp/mcpServer.ts", "from '../store/repoguideDirIgnore';", "from '../store/repoguideIgnoreFile';"),
            ("git", "add", "src/indexing/indexManager.ts", "src/mcp/mcpServer.ts"),
            # unstaged: rename a function and its callers
            ("replace", "src/indexing/embeddingMode.ts", "export function describeModelFreeIndex(", "export function describeIndexWithoutModel("),
            ("replace", "src/extension.ts", "import { describeModelFreeIndex, readIndexEmbeddingState,", "import { describeIndexWithoutModel, readIndexEmbeddingState,"),
            ("replace", "src/extension.ts", "${describeModelFreeIndex(getProfile().embeddingModel)}", "${describeIndexWithoutModel(getProfile().embeddingModel)}"),
            ("replace", "src/indexing/indexManager.ts", "import { decideEmbeddings, describeModelFreeIndex,", "import { decideEmbeddings, describeIndexWithoutModel,"),
            ("replace", "src/indexing/indexManager.ts", "${describeModelFreeIndex(getProfile().embeddingModel)}", "${describeIndexWithoutModel(getProfile().embeddingModel)}"),
            # unstaged: delete a function
            ("delete_function_ts", "src/indexing/embeddingMode.ts", "export function resetEmbeddingProbeCache(): void {"),
            ("write", "src/util/backoffDelay.ts", BACKOFF_TS),
        ],
        "expected": [
            U("src/indexing/embeddingMode.ts", "PROBE_TIMEOUT_MS", "modified", True),
            F("value_changed", "src/indexing/embeddingMode.ts", "PROBE_TIMEOUT_MS", "3000", "5000", True),
            U("src/indexing/embeddingMode.ts", "decideEmbeddings", "modified", True),
            F("condition_changed", "src/indexing/embeddingMode.ts", "decideEmbeddings", "setting === 'off'", "setting === undefined", True),
            U("src/store/repoguideIgnoreFile.ts", "ensureRepoguideDirIgnored", "moved", False, oldFile="src/store/repoguideDirIgnore.ts"),
            U("src/indexing/embeddingMode.ts", "describeIndexWithoutModel", "moved", False, oldName="describeModelFreeIndex"),
            U("src/extension.ts", "activate", "modified", False),
            U("src/indexing/indexManager.ts", "IndexManager.fullIndex", "modified", False),
            U("src/indexing/embeddingMode.ts", "resetEmbeddingProbeCache", "removed", False),
            U("src/util/backoffDelay.ts", "MAX_BACKOFF_MS", "added", False),
            U("src/util/backoffDelay.ts", "backoffDelay", "added", False),
        ],
    },
    {
        "id": "SIM-5", "repo": "C:/Projects/test-corpora/axios", "sha": "cb4fd743abd1c595761c8eda25d1323fc62a3b93",
        "index": False,
        "steps": [
            ("mark_read",),
            ("replace", "lib/helpers/formDataToStream.js", "const CRLF_BYTES_COUNT = 2;", "const CRLF_BYTES_COUNT = 3;"),
            ("replace", "lib/helpers/throttle.js", "    if (passed >= threshold) {", "    if (passed > threshold) {"),
            ("git", "commit", "-am", "agent: crlf count and throttle boundary"),
            ("replace", "lib/helpers/toFormData.js", "function removeBrackets(key) {", "function stripBrackets(key) {"),
            ("replace", "lib/helpers/toFormData.js", "token = removeBrackets(token);", "token = stripBrackets(token);"),
            ("replace", "lib/helpers/toFormData.js", "key = removeBrackets(key);", "key = stripBrackets(key);"),
            ("delete_function_js", "lib/helpers/sanitizeHeaderValue.js", "function trimSPorHTAB(str) {"),
            ("delete", "lib/helpers/speedometer.js"),
            ("write", "lib/helpers/retryDelay.js", BACKOFF_JS),
        ],
        "expected": [
            U("lib/helpers/formDataToStream.js", "CRLF_BYTES_COUNT", "modified", True),
            F("value_changed", "lib/helpers/formDataToStream.js", "CRLF_BYTES_COUNT", "2", "3", True),
            U("lib/helpers/throttle.js", "throttle", "modified", True),
            F("condition_changed", "lib/helpers/throttle.js", "throttle", "passed >= threshold", "passed > threshold", True),
            U("lib/helpers/toFormData.js", "stripBrackets", "moved", False, oldName="removeBrackets"),
            U("lib/helpers/toFormData.js", "renderKey", "modified", False),
            U("lib/helpers/toFormData.js", "toFormData", "modified", False),
            U("lib/helpers/sanitizeHeaderValue.js", "trimSPorHTAB", "removed", False),
            U("lib/helpers/speedometer.js", "speedometer", "removed", False),
            U("lib/helpers/retryDelay.js", "MAX_BACKOFF_MS", "added", False),
            U("lib/helpers/retryDelay.js", "backoffDelay", "added", False),
        ],
    },
]


def git(repo, *args):
    subprocess.run(["git", "-C", repo, *args], check=True, capture_output=True)


def delete_function(path, header, closer):
    """Remove the block starting at `header` up to the first line equal to `closer`, plus one blank line after it."""
    text = open(path, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in text else "\n"
    lines = text.split(nl)
    start = next(i for i, l in enumerate(lines) if l.startswith(header))
    # include a JSDoc block directly above
    s = start
    if s > 0 and lines[s - 1].strip() == "*/":
        while not lines[s - 1].lstrip().startswith("/**"):
            s -= 1
        s -= 1
    end = next(i for i in range(start, len(lines)) if lines[i] == closer)
    if end + 1 < len(lines) and lines[end + 1].strip() == "":
        end += 1
    del lines[s:end + 1]
    open(path, "w", encoding="utf-8", newline="").write(nl.join(lines))


def apply(repo, step, run_cli):
    op = step[0]
    if op == "mark_read":
        run_cli(["--mark-read"])
    elif op == "replace":
        path, old, new = os.path.join(repo, step[1]), step[2], step[3]
        count = step[4] if len(step) > 4 else 1
        text = open(path, encoding="utf-8", newline="").read()
        nl = "\r\n" if "\r\n" in text else "\n"
        old, new = old.replace("\n", nl), new.replace("\n", nl)
        assert text.count(old) == count, (step, text.count(old))
        open(path, "w", encoding="utf-8", newline="").write(text.replace(old, new))
    elif op == "write":
        path = os.path.join(repo, step[1])
        os.makedirs(os.path.dirname(path), exist_ok=True)
        open(path, "w", encoding="utf-8", newline="\n").write(step[2])
    elif op == "delete":
        os.remove(os.path.join(repo, step[1]))
    elif op in ("delete_function_ts", "delete_function_js"):
        delete_function(os.path.join(repo, step[1]), step[2], "}")
    elif op == "git":
        git(repo, *step[1:])
    else:
        raise ValueError(op)


def main():
    scratch, out_dir = sys.argv[1], sys.argv[2]
    index_cmd = None
    if "--index-cmd" in sys.argv:
        index_cmd = sys.argv[sys.argv.index("--index-cmd") + 1]
    os.makedirs(out_dir, exist_ok=True)
    for s in SESSIONS:
        repo = os.path.join(scratch, s["id"])
        if os.path.exists(repo):
            shutil.rmtree(repo)
        subprocess.run(["git", "clone", "-q", "--no-checkout", s["repo"], repo], check=True)
        # line-ending setting before the checkout, or the first commit rewrites every file
        git(repo, "config", "core.autocrlf", "false")
        git(repo, "checkout", "-q", "-B", "session", s["sha"])
        git(repo, "config", "user.email", "agent@example.invalid")
        git(repo, "config", "user.name", "Simulated agent")
        if s["index"] and index_cmd:
            subprocess.run(shlex.split(index_cmd.replace("{repo}", repo.replace("\\", "/"))), check=True)

        def run_cli(extra):
            r = subprocess.run(["node", CLI, repo, *extra], capture_output=True, text=True, encoding="utf-8")
            if r.returncode != 0:
                raise RuntimeError(r.stderr)
            return r.stdout

        for step in s["steps"]:
            apply(repo, step, run_cli)
        js = run_cli(["--base", "last", "--json"])
        txt = run_cli(["--base", "last"])
        open(os.path.join(out_dir, f"{s['id']}.json"), "w", encoding="utf-8").write(js)
        open(os.path.join(out_dir, f"{s['id']}.txt"), "w", encoding="utf-8").write(txt)
        json.dump(s["expected"], open(os.path.join(out_dir, f"{s['id']}.expected.json"), "w", encoding="utf-8"), indent=1)
        print(s["id"], "done")


if __name__ == "__main__":
    main()
