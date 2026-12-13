import json, os, sys
import numpy as np
D = "evals/results/bench4-dx/"
sys.path.insert(0, D)
GOLD = {}
rows = []
for f in ["raw-graphjev.jsonl", "raw-harness.jsonl", "raw-direct.jsonl"]:
    if os.path.exists(D + f): rows += [json.loads(l) for l in open(D + f) if l.strip()]
gold = json.load(open(D + "gold.json"))
for r in rows: r["gold_dx"] = gold[r["id"]]
def ok(r): return not r.get("error")
V = ["graph", "jev", "harness", "direct"]
by = {v: {r["id"]: r for r in rows if r["variant"] == v and ok(r)} for v in V}
common = sorted(set.intersection(*[set(by[v]) for v in V])) if all(by[v] for v in V) else []
def t1(r): t = r.get("top3") or []; return bool(t) and t[0] == r["gold_dx"]
def t3(r): return r["gold_dx"] in (r.get("top3") or [])
def closed(r):
    v = r["variant"]
    if v in ("graph", "jev"): return bool(r.get("top3"))
    if v == "harness": return r.get("outcome") == "panel_final" and bool(r.get("top3_labels"))
    return bool(r.get("top3_labels"))
rng = np.random.default_rng(11)
def ci(x):
    x = np.asarray(x, float); b = [x[rng.integers(0, len(x), len(x))].mean() for _ in range(1000)]
    return [round(float(np.percentile(b, 2.5)), 3), round(float(np.percentile(b, 97.5)), 3)]
def summ(v, ids):
    rs = [by[v][i] for i in ids]
    if not rs: return {"n": 0}
    o = {"n": len(rs), "top1": "%d/%d" % (sum(map(t1, rs)), len(rs)), "top1_ci95": ci([t1(r) for r in rs]),
         "top3": "%d/%d" % (sum(map(t3, rs)), len(rs)), "avg_questions": round(float(np.mean([r["n_questions"] for r in rs])), 2),
         "closed_with_dx": "%d/%d" % (sum(map(closed, rs)), len(rs)), "false_urgent_alarms": "%d/%d" % (sum(1 for r in rs if r.get("urgent_flag")), len(rs)),
         "avg_latency_s": round(float(np.mean([r["latency_ms"] for r in rs])) / 1000, 1)}
    cs = [(r.get("confidence"), t1(r)) for r in rs if r.get("confidence") is not None]
    if cs:
        o["avg_conf_top1"] = round(float(np.mean([c for c, _ in cs])), 3)
        o["brier"] = round(float(np.mean([(c - k) ** 2 for c, k in cs])), 3)
        hi = [k for c, k in cs if c >= 0.9]; o["p>=0.9"] = "%d aciertos / %d casos" % (sum(hi), len(hi))
    else: o["avg_conf_top1"] = "n/d (sin score)"
    if v == "jev":
        o["top1_posterior"] = "%d/%d" % (sum(1 for r in rs if (r.get("top3_posterior") or [None])[0] == r["gold_dx"]), len(rs))
    if v == "harness":
        tk = [r["tokens"]["totalTokens"] for r in rs if r.get("tokens")]; o["avg_tokens"] = round(float(np.mean(tk))) if tk else None
        o["outcomes"] = {k: sum(1 for r in rs if r.get("outcome") == k) for k in set(r.get("outcome") for r in rs)}
    if v == "direct": o["avg_cost_usd_cli"] = round(float(np.mean([r["cost_usd_cli"] for r in rs])), 4)
    return o
out = {"n_common": len(common), "common_ids": common, "n_ok_per_variant": {v: len(by[v]) for v in V},
       "errors_or_timeouts": [{"variant": r["variant"], "id": r["id"], "error": r["error"][:120]} for r in rows if not ok(r)]}
out["common"] = {v: summ(v, common) for v in V}
out["all_ok_per_variant"] = {v: summ(v, sorted(by[v])) for v in V}
diffs = {}
for v in ["graph", "jev", "harness"]:
    if common:
        d = [int(t1(by[v][i])) - int(t1(by["direct"][i])) for i in common]
        diffs[v + "_minus_direct_top1"] = {"diff": round(float(np.mean(d)), 3), "ci95": ci(d)}
out["paired_top1_diff_vs_direct"] = diffs
json.dump(out, open(D + "metrics.json", "w"), indent=1, ensure_ascii=False); os.chmod(D + "metrics.json", 0o600)
with open(D + "results.jsonl", "w") as f:
    for r in rows: f.write(json.dumps(r, ensure_ascii=False) + "\n")
os.chmod(D + "results.jsonl", 0o600)
print(json.dumps({k: out[k] for k in ["n_common", "n_ok_per_variant", "errors_or_timeouts", "common", "paired_top1_diff_vs_direct"]}, indent=1, ensure_ascii=False))
