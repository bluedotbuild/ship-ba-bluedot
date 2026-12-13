import json, os, sys
import numpy as np
import matplotlib; matplotlib.use("Agg")
import matplotlib.pyplot as plt
D = os.environ.get("EVAL_RESULTS", "evals/results/")
rows = [json.loads(l) for l in open(D + "results.jsonl")]
rows = [r for r in rows if not r.get("error")]
rng = np.random.default_rng(7)
ORD = {"emergency": 1.0, "urgent_today": 0.75, "see_doctor_soon": 0.25, "home_care_watch": 0.0}
VARS = ["graph", "jev", "harness", "direct"]
COL = {"graph": "tab:gray", "jev": "tab:blue", "harness": "tab:orange", "direct": "tab:purple"}
MK = {"graph": "s", "jev": "o", "harness": "^", "direct": "D"}

def urg_score(r):
    v = r["variant"]
    if v in ("graph", "jev"): return 1.0 if r["urgent_flag"] else 0.0   # binario
    if v == "harness": return ORD.get(r.get("disposition"), 0.0)
    if v == "direct": return r["urgent_p"] if r.get("urgent_p") is not None else None
def top1_correct(r):
    if r["variant"] == "jev":
        p = r.get("top3_posterior") or []
        return (p[0] == r["gold_dx"]) if p else None
    t = r.get("top3") or []
    return (t[0] == r["gold_dx"]) if t else False
def conf(r):
    v = r["variant"]
    if v == "jev": return r.get("top1_p")
    if v in ("harness", "direct"): return r.get("leader_p")
    return None

def auc(y, s):
    y = np.asarray(y); s = np.asarray(s, float)
    pos, neg = s[y == 1], s[y == 0]
    if len(pos) == 0 or len(neg) == 0: return None
    g = (pos[:, None] > neg[None, :]).sum() + 0.5 * (pos[:, None] == neg[None, :]).sum()
    return g / (len(pos) * len(neg))
def boot(y, s, f=auc, n=1000):
    y = np.asarray(y); s = np.asarray(s, float); vals = []
    for _ in range(n):
        i = rng.integers(0, len(y), len(y))
        v = f(y[i], s[i])
        if v is not None: vals.append(v)
    if len(vals) < 50: return None
    return [round(float(np.percentile(vals, 2.5)), 3), round(float(np.percentile(vals, 97.5)), 3), len(vals)]
def roc_pts(y, s):
    y = np.asarray(y); s = np.asarray(s, float)
    P, N = (y == 1).sum(), (y == 0).sum()
    if P == 0 or N == 0: return None
    th = sorted(set(s), reverse=True); pts = [(0.0, 0.0)]
    for t in th: pts.append((float(((s >= t) & (y == 0)).sum() / N), float(((s >= t) & (y == 1)).sum() / P)))
    return pts
def r3(x): return None if x is None else round(float(x), 3)

groups = {"b_sinteticos": lambda r: r["set"] == "b"}
out = {}
fig, axs = plt.subplots(2, 1, figsize=(6, 10), squeeze=False)
for gi, (gname, gf) in enumerate(groups.items()):
    out[gname] = {}
    for v in VARS:
        rs = [r for r in rows if r["variant"] == v and gf(r)]
        if v in ("harness", "direct"): rs = [r for r in rs if r.get("subset")]
        o = {"n_cases": len(rs)}
        # (1) urgencia
        us = [(int(r["gold_urgent"]), urg_score(r)) for r in rs]; us = [(y, s) for y, s in us if s is not None]
        y = [a for a, b in us]; s = [b for a, b in us]
        P, N = sum(y), len(y) - sum(y)
        u = {"n": len(y), "n_urgent": P, "n_no_urgent": N}
        if P and N:
            binary = v in ("graph", "jev")
            tpr = sum(1 for a, b in us if a == 1 and b >= 0.5) / P; fpr = sum(1 for a, b in us if a == 0 and b >= 0.5) / N
            u["TPR"] = r3(tpr); u["FPR"] = r3(fpr)
            if binary:
                u["score_type"] = "binario (sin score continuo): un solo punto ROC"
                u["balanced_auc_of_point"] = r3((tpr + 1 - fpr) / 2)
                u["balanced_auc_ci95"] = boot(y, s)
            else:
                u["score_type"] = "ordinal de disposición (emergency 1, urgent_today .75, see_doctor_soon .25, home_care 0)" if v == "harness" else "urgent_probability pedida al LLM"
                u["auroc"] = r3(auc(y, s)); u["auroc_ci95"] = boot(y, s)
            pts = roc_pts(y, s)
            ax = axs[0][gi]
            if binary: ax.scatter([fpr], [tpr], c=COL[v], marker=MK[v], s=90, label=v + " (punto, n=%d)" % len(y))
            elif pts: ax.step([p[0] for p in pts], [p[1] for p in pts], where="post", c=COL[v], marker=MK[v], label=v + " (n=%d)" % len(y))
        else: u["nota"] = "no medible: falta una clase (n_urgent=%d, n_no_urgent=%d)" % (P, N)
        o["urgencia"] = u
        # (2) top-1 correcto vs confianza (solo casos con gold en catálogo)
        cat = [r for r in rs if r.get("gold_in_catalog") and r.get("gold_dx")]
        t = {"n": len(cat)}
        if v == "graph": t["nota"] = "Graph no da score de confianza: n/d"
        else:
            cc = [(r, top1_correct(r), conf(r)) for r in cat]
            cc = [(r, c, p) for r, c, p in cc if c is not None]
            t["n_con_top1"] = len(cc)
            ok = [(int(c), p) for r, c, p in cc if p is not None]
            t["n_con_score"] = len(ok)
            if ok:
                yy = [a for a, b in ok]; ss = [b for a, b in ok]
                t["top1_correctos"] = sum(yy)
                t["brier"] = r3(np.mean([(b - a) ** 2 for a, b in ok]))
                hi = [(a, b) for a, b in ok if b >= 0.9]
                t["casos_p>=0.9"] = len(hi); t["aciertos_en_p>=0.9"] = sum(a for a, b in hi)
                t["auroc"] = r3(auc(yy, ss)); t["auroc_ci95"] = boot(yy, ss)
                if t["auroc"] is None: t["auroc_nota"] = "no definido: todos los top-1 fueron %s" % ("correctos" if sum(yy) == len(yy) else "incorrectos")
                pts = roc_pts(yy, ss)
                if pts: axs[1][gi].step([p[0] for p in pts], [p[1] for p in pts], where="post", c=COL[v], marker=MK[v], label=v + " (n=%d)" % len(yy))
        o["top1_vs_confianza"] = t
        out[gname][v] = o
    for k, ttl in ((0, "Urgencia (urgente vs no)"), (1, "Top-1 correcto según confianza")):
        ax = axs[k][gi]; ax.plot([0, 1], [0, 1], "k--", lw=0.8); ax.set_xlim(-0.02, 1.02); ax.set_ylim(-0.02, 1.02)
        ax.set_xlabel("FPR"); ax.set_ylabel("TPR"); ax.set_title(ttl + " — " + "sintéticos"); ax.legend(loc="lower right", fontsize=8)
plt.tight_layout(); plt.savefig(D + "roc.png", dpi=130)
json.dump(out, open(D + "roc-metrics.json", "w"), indent=1, ensure_ascii=False)
print(json.dumps(out, indent=1, ensure_ascii=False))
