"""Select the S4 briefing commit ranges by the rule in eval_data/benchmark_fr/briefing_S4_prereg.md.

Deterministic: no randomness beyond the fixed hash order sha256("T-020|" + sha).
Usage: python scripts/briefing-eval/select_ranges.py > eval_data/benchmark_fr/briefing_S4_ranges.json
"""
import hashlib
import json
import subprocess
import sys

REPOS = [
    # key, clone dir (local), pinned head, language label
    ("ws", "C:/Users/rohan/RepoGuideClones/ws", "b54ca101d1c6927b318f8748523e54c998cdd63e", "javascript"),
    ("diskcache", "C:/Users/rohan/RepoGuideClones/python-diskcache", "ebfa37cd99d7ef716ec452ad8af4b4276a8e2233", "python"),
    ("repoguide", "C:/Projects/RepoGuide", "4fb30713", "typescript"),
]
TIER1 = (".py", ".ts", ".tsx", ".js", ".jsx")


def git(repo, *args):
    return subprocess.run(["git", "--no-optional-locks", "-C", repo, *args], capture_output=True, text=True,
                          encoding="utf-8", errors="replace", check=True).stdout


def order_key(sha):
    return hashlib.sha256(("T-020|" + sha).encode()).hexdigest()


def stats(repo, base, head):
    """Tier-1 files changed, tier-1 lines changed, statuses, total files, between base and head."""
    ns = git(repo, "diff", "--name-status", "-M", base, head).splitlines()
    total = len(ns)
    statuses = []
    tier1_files = 0
    for line in ns:
        parts = line.split("\t")
        status, paths = parts[0], parts[1:]
        if any(p.endswith(TIER1) for p in paths):
            tier1_files += 1
            statuses.append(status[0])
    lines = 0
    for line in git(repo, "diff", "--numstat", "-M", base, head).splitlines():
        a, d, p = line.split("\t", 2)
        if a == "-":
            continue
        if any(x.endswith(TIER1) for x in p.replace("{", " ").replace("}", " ").replace(" => ", " ").split()) or p.endswith(TIER1):
            lines += int(a) + int(d)
    return {"tier1Files": tier1_files, "tier1Lines": lines, "statuses": sorted(set(statuses)), "totalFiles": total}


def bucket(s):
    if s["tier1Files"] == 1 and s["tier1Lines"] <= 20:
        return "small"
    if s["tier1Files"] <= 5 and s["tier1Lines"] <= 200:
        return "medium"
    if s["tier1Files"] <= 50 and s["tier1Lines"] <= 3000:
        return "large"
    return None  # excluded: too large for a hand spot-check


def main():
    out = []
    pools = {}
    for key, repo, head, lang in REPOS:
        head = git(repo, "rev-parse", head).strip()
        first_parent = git(repo, "rev-list", "--first-parent", head).split()
        merges = set(git(repo, "rev-list", "--merges", head).split())
        cands = []
        for i, sha in enumerate(first_parent):
            if sha in merges or i + 1 >= len(first_parent):
                continue
            parent = first_parent[i + 1]
            s = stats(repo, parent, sha)
            if s["tier1Files"] == 0 or s["totalFiles"] > 2000:
                continue
            s.update({"repo": key, "base": parent, "head": sha, "kind": "commit", "bucket": bucket(s), "language": lang})
            if s["bucket"]:
                cands.append(s)
        cands.sort(key=lambda c: order_key(c["head"]))
        pools[key] = cands
        picked = []
        for b, n in (("small", 3), ("medium", 3), ("large", 2)):
            picked += [c for c in cands if c["bucket"] == b][:n]
        # two multi-commit ranges: end commit in hash order, base = 5 first-parent commits earlier
        multi = 0
        for sha in sorted(first_parent, key=order_key):
            i = first_parent.index(sha)
            if i + 5 >= len(first_parent):
                continue
            base = first_parent[i + 5]
            s = stats(repo, base, sha)
            b = bucket(s)
            if s["tier1Files"] == 0 or b is None or any(p["head"] == sha for p in picked):
                continue
            s.update({"repo": key, "base": base, "head": sha, "kind": "range5", "bucket": b, "language": lang})
            picked.append(s)
            multi += 1
            if multi == 2:
                break
        out += picked
    # coverage requirements across the whole set: a rename, a deletion, a multi-file change
    for status in ("R", "D"):
        if not any(status in r["statuses"] for r in out):
            for key in ("ws", "diskcache", "repoguide"):
                repl = next((c for c in pools[key] if status in c["statuses"] and c not in out), None)
                if repl:
                    idx = max(i for i, r in enumerate(out) if r["repo"] == key and r["bucket"] == "small" and r["kind"] == "commit")
                    repl = dict(repl, replacedFor=status)
                    out[idx] = repl
                    break
    assert any(r["tier1Files"] >= 2 for r in out), "no multi-file range"
    for n, r in enumerate(out, 1):
        r["id"] = f"S4-{n:02d}"
    json.dump(out, sys.stdout, indent=1)


if __name__ == "__main__":
    main()
