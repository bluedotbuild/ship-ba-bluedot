import { writeFileSync } from "node:fs";
import { jevDecide, extractBankAnswersFromText } from "@upa/triage-core";
import { startSession, prepareTurn, commitTurn } from "@/components/triage/session";
import { extractFactsEs } from "@/components/triage/extract-es";
import { planNextQuestion } from "@/components/triage/question-spec";
import { generateDiagnosisProposal } from "@/lib/triage/diagnosis";
import { loadSynthetic60 } from "./cases-synth60.ts";
import type { BenchCase } from "./cases.ts";
import { slotValue, bankValue } from "./oracle.ts";

const draft = (slot: string, value: number | boolean) => ({ slot, value, confidence: 0.9, quote: null, source: "parent_text" });
const mkDemo = (c: BenchCase): any => ({ id: "lucas", title: "x", childName: "anon", ageMonths: c.age_months, weightKg: c.weight_kg, conditions: [], allergies: [], consultText: "", script: "" });

async function proposal(s: any, bank: any[]) {
  try {
    const audit = s.result.audit;
    const r = await generateDiagnosisProposal({ caseId: s.state.caseId, revision: s.state.seq, headHash: audit.traceHash, decision: audit.decision, base: s.state.base, bankAnswers: bank }, { model: null });
    return r.proposal.differentials.map((d: any) => d.id as string);
  } catch (e: any) { return null; }
}

async function runGraph(c: BenchCase) {
  const t0 = performance.now();
  let s: any = startSession(mkDemo(c), Date.now());
  let skipped: string[] = [];
  const drafts = extractFactsEs(c.story);
  s = commitTurn(s, prepareTurn(s, drafts, "text"), drafts, { kind: "text", title: "relato" }, { mode: "local" }, skipped);
  let nQ = 0, outcome = "iteration_cap";
  for (let i = 0; i < 25; i++) {
    const e = s.result.evaluation;
    if (e.status === "tripped") { outcome = "urgent"; break; }
    if (e.canProceedToDiagnosis) { outcome = "ready"; break; }
    const q = planNextQuestion(e, skipped as any);
    if (!q) { outcome = "manual_review"; break; }
    const v = slotValue(c, q.slot);
    nQ++;
    if (v === null || v === undefined) { skipped = [...skipped, q.slot]; s = commitTurn(s, prepareTurn(s, [], "skip"), [], { kind: "skip", title: q.slot }, { mode: "local" }, skipped as any); }
    else { const d = [draft(q.slot, v)]; s = commitTurn(s, prepareTurn(s, d as any, "answer"), d as any, { kind: "answer", title: q.slot }, { mode: "local" }, skipped as any); }
  }
  const e = s.result.evaluation;
  const top3 = outcome === "ready" ? await proposal(s, []) : null;
  return { variant: "graph", id: c.id, set: c.set, urgent_flag: outcome === "urgent" || e.status === "tripped", triggered: e.triggeredRuleIds, outcome, n_questions: nQ, top3, top3_label: "propuesta app (sin banco)", no_diagnosis: !top3, latency_ms: Math.round(performance.now() - t0), tokens: null };
}

async function runJev(c: BenchCase) {
  const t0 = performance.now();
  let s: any = startSession(mkDemo(c), Date.now());
  let skipped: string[] = [];
  let bank: any[] = [];
  const addBank = (list: any[]) => { bank = [...bank.filter((a) => !list.some((n) => n.questionId === a.questionId)), ...list]; };
  const drafts = extractFactsEs(c.story);
  s = commitTurn(s, prepareTurn(s, drafts, "text"), drafts, { kind: "text", title: "relato" }, { mode: "local" }, skipped);
  addBank(extractBankAnswersFromText(c.story));
  let nQ = 0, outcome = "iteration_cap", jev: any = null;
  for (let i = 0; i < 40; i++) {
    const e = s.result.evaluation; const skip = new Set(skipped);
    jev = jevDecide({
      ageMonths: c.age_months, status: e.status, triggeredRuleIds: e.triggeredRuleIds, canProceedToDiagnosis: e.canProceedToDiagnosis,
      needsManualReview: e.needsManualReview || (!e.canProceedToDiagnosis && !e.isTerminal && e.flippableSlots.every((f: any) => skip.has(f.slot)) && e.missingRequired.every((x: any) => skip.has(x))),
      safetySlots: e.isTerminal ? [] : e.flippableSlots.filter((f: any) => !skip.has(f.slot)).map((f: any) => f.slot),
      missingRequired: e.missingRequired.filter((x: any) => !skip.has(x)),
      facts: e.normalizedFacts, bankAnswers: bank,
    });
    if (jev.action === "urgent") { outcome = "urgent"; break; }
    if (jev.action === "stop") { outcome = "stop:" + jev.stopReason; break; }
    if (jev.coreSlot) {
      if (skip.has(jev.coreSlot)) { outcome = "loop_after_skip"; break; }
      nQ++;
      const v = slotValue(c, jev.coreSlot);
      if (v === null || v === undefined) { skipped = [...skipped, jev.coreSlot]; s = commitTurn(s, prepareTurn(s, [], "skip"), [], { kind: "skip", title: jev.coreSlot }, { mode: "local" }, skipped as any); }
      else { const d = [draft(jev.coreSlot, v)]; s = commitTurn(s, prepareTurn(s, d as any, "answer"), d as any, { kind: "answer", title: jev.coreSlot }, { mode: "local" }, skipped as any); }
    } else { nQ++; addBank([{ questionId: jev.questionId, answer: bankValue(c, jev.questionId), source: "pregunta" }]); }
  }
  const e = s.result.evaluation;
  const post = jev.posterior.slice(0, 3).map((p: any) => p.id as string);
  const app = e.canProceedToDiagnosis ? await proposal(s, bank) : null;
  return { variant: "jev", id: c.id, set: c.set, urgent_flag: outcome === "urgent", triggered: e.triggeredRuleIds, outcome, n_questions: nQ, top3: app, top3_posterior: post, top1_p: jev.posterior[0].probability, top3_posterior_p: jev.posterior.slice(0,3).map((p: any) => p.probability), top3_label: "propuesta app con banco", no_diagnosis: !app, latency_ms: Math.round(performance.now() - t0), tokens: null };
}

async function main() {
const cases = loadSynthetic60();
const out: any[] = [];
for (const c of cases) for (const fn of [runGraph, runJev]) {
  try { out.push(await fn(c)); } catch (err: any) { out.push({ variant: fn === runGraph ? "graph" : "jev", id: c.id, set: c.set, error: String(err?.stack ?? err).slice(0, 500) }); }
}
writeFileSync("evals/results/synth60/raw-graphjev.jsonl", out.map((o) => JSON.stringify(o)).join("\n") + "\n", { mode: 0o600 });
console.log("done", out.length, "errors", out.filter((o) => o.error).length);
console.log(out.filter((o) => o.error).slice(0, 2).map((o) => o.error).join("\n"));

}
main().catch((e) => { console.error(e); process.exit(1); });
