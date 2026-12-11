"""Score briefings against the S4 ground truth and the simulated sessions (T-020).

Counting rules: eval_data/benchmark_fr/briefing_S4_prereg.md. Briefing JSON is the CLI's
`--json` output (ADR-009 `Briefing`).

Usage:
  python scripts/briefing-eval/score.py ranges <ground_truth.json> <briefing-dir>
  python scripts/briefing-eval/score.py sessions <session-out-dir>
"""
import json
import os
import re
import sys
from collections import Counter, defaultdict

TIER1 = (".py", ".ts", ".tsx", ".js", ".jsx")
UNIT_KIND_TO_CLASS = {"unit_added": "added", "unit_removed": "removed", "signature_changed": "modified",
                      "body_changed": "modified", "moved": "moved"}


def excluded(path):
    p = "/" + (path or "").lower()
    return not (path or "").endswith(TIER1) or "/dist/" in p or "/build/" in p or p.endswith(".min.js") or p.endswith(".d.ts")


def facts_of(briefing):
    return [f for g in briefing["groups"] for f in g["facts"]]


def unit_facts(briefing):
    out = []
    for f in facts_of(briefing):
        cls = UNIT_KIND_TO_CLASS.get(f["kind"])
        if cls and f.get("symbol") and not excluded(f["file"]):
            out.append(dict(f, cls=cls))
    return out


def score_ranges(gt_path, bdir):
    gt = json.load(open(gt_path, encoding="utf-8"))
    total = Counter()
    per_lang = defaultdict(Counter)
    failures = []
    for r in gt:
        path = os.path.join(bdir, f"{r['id']}.json")
        b = json.load(open(path, encoding="utf-8"))
        reported = unit_facts(b)
        rep_by_key = defaultdict(list)
        for f in reported:
            rep_by_key[(f["file"], f["symbol"])].append(f)
        c = Counter()
        for u in r["units"]:
            key = (u["file"], u["name"])
            c["gt"] += 1
            if rep_by_key[key]:
                f = rep_by_key[key].pop(0)
                if f["cls"] == u["class"]:
                    c["correct"] += 1
                    if u["class"] == "modified":
                        c["modified_both"] += 1
                        if (f["kind"] == "signature_changed") == bool(u.get("signatureChanged")):
                            c["signature_agree"] += 1
                else:
                    c["wrong_class"] += 1
                    failures.append({"range": r["id"], "type": "wrong_class", "unit": u, "reported": f["kind"]})
            else:
                c["missed"] += 1
                failures.append({"range": r["id"], "type": "missed", "unit": u})
        for key, rest in rep_by_key.items():
            for f in rest:
                c["extra"] += 1
                failures.append({"range": r["id"], "type": "extra", "file": key[0], "symbol": key[1], "kind": f["kind"],
                                 "line": f.get("line")})
        c["ranges"] += 1
        total.update(c)
        per_lang[r["language"]].update(c)
        print(f"{r['id']} {r['repo']:10} gt={c['gt']:3} correct={c['correct']:3} missed={c['missed']} "
              f"wrong_class={c['wrong_class']} extra={c['extra']}")

    def line(name, c):
        denom = c["gt"] + c["extra"]
        pct = 100.0 * c["correct"] / denom if denom else 0.0
        return (f"{name}: mapped correctly {c['correct']}/{denom} = {pct:.1f}% (ground-truth units {c['gt']}, "
                f"missed {c['missed']}, wrong class {c['wrong_class']}, extra {c['extra']}; "
                f"signature/body agreement {c['signature_agree']}/{c['modified_both']})")
    print(line("ALL", total))
    for lang, c in sorted(per_lang.items()):
        print(line(lang, c))
    json.dump(failures, open(os.path.join(bdir, "failures.json"), "w", encoding="utf-8"), indent=1)


def norm(s):
    return re.sub(r"\s+", "", str(s or ""))


def score_sessions(out_dir):
    tot = Counter()
    for sid in sorted(x[:-14] for x in os.listdir(out_dir) if x.endswith(".expected.json")):
        expected = json.load(open(os.path.join(out_dir, f"{sid}.expected.json"), encoding="utf-8"))
        b = json.load(open(os.path.join(out_dir, f"{sid}.json"), encoding="utf-8"))
        facts = facts_of(b)
        used = set()
        missed, wrong_flag = [], []
        expected_units = set()
        for e in expected:
            hit = None
            for i, f in enumerate(facts):
                if i in used:
                    continue
                if e["type"] == "unit":
                    if UNIT_KIND_TO_CLASS.get(f["kind"]) == e["cls"] and f.get("symbol") == e["name"] and f["file"] == e["file"]:
                        hit = i
                        break
                else:
                    sym = f.get("symbol") or ""
                    if f["kind"] == e["kind"] and f["file"] == e["file"] and (sym == e["name"] or sym.split(".")[-1] == e["name"]
                                                                              or e["name"] in norm(f.get("before")) + norm(f.get("after"))) \
                            and norm(e["before"]) in norm(f.get("before")) and norm(e["after"]) in norm(f.get("after")):
                        hit = i
                        break
            if e["type"] == "unit":
                expected_units.add((e["file"], e["name"]))
            if hit is None:
                missed.append(e)
                continue
            used.add(hit)
            if bool(facts[hit]["committed"]) != bool(e["committed"]):
                wrong_flag.append(e)
        false_edits = []
        for i, f in enumerate(facts):
            if i in used:
                continue
            if f["kind"] in UNIT_KIND_TO_CLASS and f.get("symbol"):
                false_edits.append(f)
            elif f["kind"] in ("value_changed", "condition_changed"):
                false_edits.append(f)
            elif f["kind"] in ("condition_added", "condition_removed", "call_added", "call_removed"):
                owner = f.get("unitSymbol") or f.get("symbol")
                if (f["file"], owner) not in expected_units:
                    false_edits.append(f)
        n_exp = len(expected)
        tot.update({"expected": n_exp, "missed": len(missed), "wrong_flag": len(wrong_flag), "false": len(false_edits)})
        print(f"{sid}: expected {n_exp}, missed {len(missed)}, wrong committed flag {len(wrong_flag)}, false edits {len(false_edits)}")
        for e in missed:
            print("   MISSED", json.dumps(e))
        for e in wrong_flag:
            print("   WRONG-FLAG", json.dumps(e))
        for f in false_edits:
            print("   FALSE", json.dumps({k: f.get(k) for k in ("kind", "file", "symbol", "unitSymbol", "before", "after", "committed")}))
    print(f"ALL: expected {tot['expected']}, missed {tot['missed']}, wrong committed flag {tot['wrong_flag']}, false edits {tot['false']}")


if __name__ == "__main__":
    if sys.argv[1] == "ranges":
        score_ranges(sys.argv[2], sys.argv[3])
    else:
        score_sessions(sys.argv[2])
