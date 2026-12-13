import { RemotePanelEngine, RemoteCaregiver } from "../../harness/src/engine/remoteEngine";
import { runCase, lastAccepted } from "../../harness/src/engine/loop";
import { loadDxCases as loadCases } from "./cases-dx.ts";
import { harnessScenario, labelToCatalog } from "./oracle.ts";
import { postJson, initOut, emit, pool } from "./common.ts";
import { existsSync, readFileSync } from "node:fs";

const OUT = "evals/results/bench4-dx/raw-harness.jsonl";
async function main() {
  const done = new Set<string>(existsSync(OUT) ? readFileSync(OUT, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r: any) => !r.error).map((r: any) => r.id) : []);
  if (!existsSync(OUT)) initOut(OUT);
  const only = process.argv[2];
  const cases = loadCases().filter((c) => c.subset && (!only || c.set === only) && !done.has(c.id));
  cases.sort((a, b) => (a.set === b.set ? 0 : a.set === "b" ? -1 : 1));
  const panelT = (req: any) => postJson("/panel", req, 120000);
  const cgT = (req: any) => postJson("/caregiver", req, 60000);
  await pool(cases, 7, async (c) => {
    const t0 = performance.now();
    const sc = harnessScenario(c) as any;
    try {
      const trace: any = await Promise.race([runCase(new RemotePanelEngine("panel", panelT), new RemoteCaregiver("custom", cgT, sc), sc), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout 6 min")), 360000))]);
      const last = lastAccepted(trace.turns);
      const dd = last?.accepted?.hypothesis.differential ?? trace.readout?.hypothesis?.differential ?? [];
      const diff = dd.map((d: any) => d.label as string);
      const disp = trace.outcome.disposition;
      emit(OUT, { variant: "harness", id: c.id, set: c.set, urgent_flag: disp === "emergency" || disp === "urgent_today", disposition: disp, outcome: trace.outcome.reason,
        n_questions: trace.turns.filter((t: any) => t.answer).length, n_screening: trace.screening.length, top3_labels: diff, top3_p: dd.map((d: any) => d.p), leader_p: trace.stats.final_leader_p, confidence: trace.stats.final_leader_p, qa: trace.turns.filter((t: any) => t.answer && t.question).map((t: any) => t.question.text + " => " + (t.answer.unsure ? "no sé" : (t.answer.code ?? t.answer.value ?? t.answer.text ?? (t.answer.codes ?? []).join(",")))), leader_p_source: last?.accepted ? "last_accepted_turn" : trace.readout ? "readout" : null, top3: diff.map((l: string) => labelToCatalog(l)),
        no_diagnosis: diff.length === 0 || trace.outcome.reason === "max_turns" || trace.outcome.reason === "fallback", latency_ms: Math.round(performance.now() - t0), tokens: trace.stats.tokens, validator_rejections: trace.stats.validator_rejections });
    } catch (e: any) { emit(OUT, { variant: "harness", id: c.id, set: c.set, error: String(e?.message ?? e).slice(0, 300), latency_ms: Math.round(performance.now() - t0) }); }
  });
  console.log("done");
}
main().catch((e) => { console.error(e); process.exit(1); });
