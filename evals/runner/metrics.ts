import { readFileSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { loadCases } from "./cases.ts";
const D = "evals/results/";
const rd = (f: string) => (existsSync(D + f) ? readFileSync(D + f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const cases = new Map(loadCases().map((c) => [c.id, c]));
const raw = [...rd("raw-graphjev.jsonl"), ...rd("raw-harness.jsonl"), ...rd("raw-direct.jsonl")];
const rows = raw.map((r) => { const c = cases.get(r.id)!; return { ...r, gold_urgent: c.gold.urgent, gold_dx: c.gold.dx, gold_dx_text: c.gold.dx_text, gold_in_catalog: c.gold.catalog, subset: c.subset }; });
writeFileSync(D + "results.jsonl", rows.map((r) => JSON.stringify(r)).join("\n") + "\n"); chmodSync(D + "results.jsonl", 0o600);
const mean = (a: number[]) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 100) / 100 : null);
const frac = (n: number, d: number) => n + "/" + d;
function metrics(rs: any[]) {
  const ok = rs.filter((r) => !r.error);
  const urg = ok.filter((r) => r.gold_urgent), non = ok.filter((r) => !r.gold_urgent);
  const cat = ok.filter((r) => r.gold_in_catalog && r.gold_dx);
  const top1 = (r: any, key = "top3") => (r[key] ?? [])[0] === r.gold_dx;
  const top3 = (r: any, key = "top3") => (r[key] ?? []).includes(r.gold_dx);
  const o: any = {
    n_cases: rs.length, n_errors: rs.length - ok.length,
    urgent_sensitivity: frac(urg.filter((r) => r.urgent_flag).length, urg.length),
    false_alarms: frac(non.filter((r) => r.urgent_flag).length, non.length),
    n_catalog_cases: cat.length,
    top1: frac(cat.filter((r) => top1(r)).length, cat.length), top3: frac(cat.filter((r) => top3(r)).length, cat.length),
    avg_questions: mean(ok.map((r) => r.n_questions)),
    manual_review_or_no_dx: frac(ok.filter((r) => !r.urgent_flag && (r.no_diagnosis || /manual_review/.test(r.outcome ?? ""))).length, ok.filter((r) => !r.urgent_flag).length),
    avg_latency_ms: mean(ok.map((r) => r.latency_ms)),
  };
  if (ok.some((r) => r.top3_posterior)) { o.top1_posterior = frac(cat.filter((r) => top1(r, "top3_posterior")).length, cat.length); o.top3_posterior = frac(cat.filter((r) => top3(r, "top3_posterior")).length, cat.length); }
  const tk = ok.filter((r) => r.tokens);
  if (tk.length) { o.avg_tokens = mean(tk.map((r) => r.tokens.totalTokens ?? ((r.tokens.input_incl_cache ?? 0) + (r.tokens.output ?? 0)))); }
  const cs = ok.filter((r) => typeof r.cost_usd_cli === "number");
  if (cs.length) o.avg_cost_usd_cli = mean(cs.map((r) => r.cost_usd_cli));
  if (ok.some((r) => r.n_screening !== undefined)) o.avg_questions_incl_screening = mean(ok.map((r) => r.n_questions + (r.n_screening ?? 0)));
  return o;
}
const out: any = {};
for (const v of ["graph", "jev", "harness", "direct"]) {
  const vr = rows.filter((r) => r.variant === v);
  out[v] = { set_b_synthetic: metrics(vr.filter((r) => r.set === "b")), set_a_subset: metrics(vr.filter((r) => r.set === "a" && r.subset)), ...(v === "graph" || v === "jev" ? { set_a_all39: metrics(vr.filter((r) => r.set === "a")) } : {}) };
}
writeFileSync(D + "metrics.json", JSON.stringify(out, null, 2)); chmodSync(D + "metrics.json", 0o600);
console.log(JSON.stringify(out, null, 1));
