"""Ground truth for the S4 briefing evaluation (T-020): which units changed in a commit range.

Independent of the code under test: units come from Python's own `ast` module and the
TypeScript compiler API (scripts/briefing-eval/ts_units.js), not from RepoGuide's tree-sitter
extractor, and a unit's change class comes from comparing the two parsed versions of each
changed file, not from mapping diff hunks. Rules: eval_data/benchmark_fr/briefing_S4_prereg.md.

Usage: python scripts/briefing-eval/ground_truth.py <ranges.json> <repo-key=clone-dir>... > ground_truth.json
"""
import ast
import json
import os
import re
import subprocess
import sys

TIER1 = (".py", ".ts", ".tsx", ".js", ".jsx")
HERE = os.path.dirname(os.path.abspath(__file__))


def git(repo, *args, binary=False):
    r = subprocess.run(["git", "--no-optional-locks", "-C", repo, *args], capture_output=True, check=True)
    return r.stdout if binary else r.stdout.decode("utf-8", errors="replace")


def excluded(path):
    p = "/" + path.lower()
    return not path.endswith(TIER1) or "/dist/" in p or "/build/" in p or p.endswith(".min.js") or p.endswith(".d.ts")


def own_text(lines, start, end, child_spans):
    out = []
    for l in range(start, end + 1):
        if any(s <= l <= e for s, e in child_spans):
            continue
        t = lines[l - 1].rstrip() if l - 1 < len(lines) else ""
        if t:
            out.append(t)
    return "\n".join(out)


def py_units(text):
    try:
        tree = ast.parse(text)
    except (SyntaxError, ValueError) as e:
        return None, f"python parse error: {e}"
    lines = text.splitlines()
    units = []

    def start_of(node):
        decos = [d.lineno for d in getattr(node, "decorator_list", [])]
        return min([node.lineno] + decos)

    def fsig(fn):
        s = ("async " if isinstance(fn, ast.AsyncFunctionDef) else "") + "(" + ast.unparse(fn.args) + ")"
        if fn.returns is not None:
            s += " -> " + ast.unparse(fn.returns)
        return s

    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            units.append({"name": node.name, "kind": "function", "start": start_of(node), "end": node.end_lineno,
                          "signature": fsig(node), "children": []})
        elif isinstance(node, ast.ClassDef):
            methods = []
            for m in node.body:
                if isinstance(m, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    methods.append({"name": f"{node.name}.{m.name}", "kind": "method", "start": start_of(m),
                                    "end": m.end_lineno, "signature": fsig(m), "children": []})
            bases = ", ".join(ast.unparse(b) for b in node.bases + [k for k in node.keywords])
            units.append({"name": node.name, "kind": "class", "start": start_of(node), "end": node.end_lineno,
                          "signature": bases, "children": [(m["start"], m["end"]) for m in methods]})
            units.extend(methods)
        elif isinstance(node, (ast.Assign, ast.AnnAssign, ast.AugAssign)):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            names = []
            for t in targets:
                for n in ast.walk(t):
                    if isinstance(n, ast.Name):
                        names.append(n.id)
            for n in dict.fromkeys(names):
                units.append({"name": n, "kind": "value", "start": node.lineno, "end": node.end_lineno,
                              "signature": "", "children": []})
    for u in units:
        u["ownText"] = own_text(lines, u["start"], u["end"], u.pop("children"))
    return units, None


def ts_units(files):
    if not files:
        return {}
    r = subprocess.run(["node", os.path.join(HERE, "ts_units.js")], input=json.dumps(files).encode("utf-8"),
                       capture_output=True, check=True)
    return {f["path"]: f["units"] for f in json.loads(r.stdout.decode("utf-8"))}


def last_segment(name):
    return name.split(".")[-1]


def rename_key(u):
    seg = re.escape(last_segment(u["name"]))
    return u["kind"], re.sub(r"\s+", " ", re.sub(r"(?<![\w$])" + seg + r"(?![\w$])", "__NAME__", u["ownText"])).strip()


def pair_by_name(old_units, new_units):
    """Pair units with the same qualified name by occurrence order."""
    from collections import defaultdict
    olds, news = defaultdict(list), defaultdict(list)
    for u in old_units:
        olds[u["name"]].append(u)
    for u in new_units:
        news[u["name"]].append(u)
    pairs, removed, added = [], [], []
    for name in list(dict.fromkeys(list(olds) + list(news))):
        o, n = olds.get(name, []), news.get(name, [])
        for i in range(max(len(o), len(n))):
            if i < len(o) and i < len(n):
                pairs.append((o[i], n[i]))
            elif i < len(o):
                removed.append(o[i])
            else:
                added.append(n[i])
    return pairs, removed, added


def range_truth(repo, r):
    base, head = r["base"], r["head"]
    entries = []
    for line in git(repo, "diff", "--name-status", "-M", base, head).splitlines():
        parts = line.split("\t")
        st = parts[0][0]
        old_path = parts[1] if st != "A" else None
        new_path = parts[-1] if st != "D" else None
        if st == "A":
            old_path = None
        if (old_path is None or excluded(old_path)) and (new_path is None or excluded(new_path)):
            continue
        entries.append((st, old_path if old_path and not excluded(old_path) else None,
                        new_path if new_path and not excluded(new_path) else None))
    texts = {}
    for st, op, np in entries:
        if op:
            texts[("old", op)] = git(repo, "show", f"{base}:{op}", binary=True).decode("utf-8", errors="replace")
        if np:
            texts[("new", np)] = git(repo, "show", f"{head}:{np}", binary=True).decode("utf-8", errors="replace")
    ts_in = [{"path": f"{side}::{p}", "text": t} for (side, p), t in texts.items() if not p.endswith(".py")]
    ts_out = ts_units(ts_in)
    parse_errors = []

    def units_of(side, p):
        if p is None:
            return []
        if p.endswith(".py"):
            us, err = py_units(texts[(side, p)])
            if err:
                parse_errors.append({"file": p, "side": side, "error": err})
                return []
            return us
        return ts_out[f"{side}::{p}"]

    changes, removed_all, added_all = [], [], []
    for st, op, np in entries:
        pairs, removed, added = pair_by_name(units_of("old", op), units_of("new", np))
        for o, n in pairs:
            path_changed = op != np
            if o["ownText"] != n["ownText"]:
                changes.append({"file": np, "oldFile": op if path_changed else None, "name": n["name"], "kind": n["kind"],
                                "class": "modified", "signatureChanged": o["signature"] != n["signature"],
                                "oldLine": o["start"], "line": n["start"]})
            elif path_changed:
                changes.append({"file": np, "oldFile": op, "name": n["name"], "kind": n["kind"], "class": "moved",
                                "oldLine": o["start"], "line": n["start"]})
        removed_all += [dict(u, file=op) for u in removed]
        added_all += [dict(u, file=np) for u in added]
    # renames and cross-file moves: same kind, identical own text once the name is masked
    used = set()
    for a in added_all:
        key = rename_key(a)
        for i, rm in enumerate(removed_all):
            if i in used or rename_key(rm) != key or not key[1]:
                continue
            used.add(i)
            a["_moved"] = True
            changes.append({"file": a["file"], "oldFile": rm["file"] if rm["file"] != a["file"] else None,
                            "name": a["name"], "oldName": rm["name"] if rm["name"] != a["name"] else None,
                            "kind": a["kind"], "class": "moved", "oldLine": rm["start"], "line": a["start"]})
            break
    for a in added_all:
        if not a.get("_moved"):
            changes.append({"file": a["file"], "name": a["name"], "kind": a["kind"], "class": "added", "line": a["start"]})
    for i, rm in enumerate(removed_all):
        if i not in used:
            changes.append({"file": rm["file"], "name": rm["name"], "kind": rm["kind"], "class": "removed", "oldLine": rm["start"]})
    return {"id": r["id"], "repo": r["repo"], "base": base, "head": head, "language": r["language"],
            "files": [{"status": s, "oldFile": o, "file": n} for s, o, n in entries],
            "units": changes, "parseErrors": parse_errors}


def main():
    ranges = json.load(open(sys.argv[1], encoding="utf-8"))
    clones = dict(a.split("=", 1) for a in sys.argv[2:])
    out = [range_truth(clones[r["repo"]], r) for r in ranges]
    json.dump(out, sys.stdout, indent=1)


if __name__ == "__main__":
    main()
