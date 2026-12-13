import { writeFileSync } from "node:fs";
import { jevDecide, extractBankAnswersFromText } from "@upa/triage-core";
import { startSession, prepareTurn, commitTurn } from "@/components/triage/session";
import { extractFactsEs } from "@/components/triage/extract-es";
import { planNextQuestion } from "@/components/triage/question-spec";
import { generateDiagnosisProposal } from "@/lib/triage/diagnosis";
import { type BenchCase } from "./cases.ts";
import { loadDxCases } from "./cases-dx.ts";
import { PEDIATRIC_PROTOCOL, jevQuestion } from "@upa/triage-core";
import { harnessScenario } from "./oracle.ts";
import { postJson, initOut, emit, pool } from "./common.ts";

const ORACLE = process.env.ORACLE ?? "llm";
type Ctx = { c: BenchCase; sc: any; asked: any[]; answers: any[]; log: string[] };
const YN = [{ code: "si", label: "Sí" }, { code: "no", label: "No" }];
async function ask(ctx: Ctx, q: any) {
  const state = { profile: ctx.sc.profile, narrative: ctx.sc.narrative, asked: ctx.asked, answers: ctx.answers, turn: ctx.asked.length };
  const res = await postJson("/caregiver", { scenario_id: "custom", question: q, state, scenario: ctx.sc }, 60000);
  const a = { ...res.answer, question_id: q.question_id, answered_at: new Date().toISOString() };
  ctx.asked.push(q); ctx.answers.push(a); return a;
}
async function slotValue(ctx: Ctx, slot: string): Promise<number | boolean | null> {
  const s = PEDIATRIC_PROTOCOL.slots.find((x) => x.id === slot)!;
  const q = s.kind === "number"
    ? { question_id: "s-" + slot + "-" + ctx.asked.length, text: s.question, answer_type: "number", options: [], allow_unsure: true, critical: false, ...(s.unit ? { unit: s.unit } : {}) }
    : { question_id: "s-" + slot + "-" + ctx.asked.length, text: s.question, answer_type: "single_choice", options: YN, allow_unsure: true, critical: false };
  const a = await ask(ctx, q);
  const v = a.unsure ? null : s.kind === "number" ? (typeof a.value === "number" ? a.value : null) : a.code === "si" ? true : a.code === "no" ? false : null;
  ctx.log.push(slot + "=" + v); return v;
}
async function bankValue(ctx: Ctx, id: string): Promise<"yes" | "no" | "unsure"> {
  const bq = jevQuestion(id)!;
  const a = await ask(ctx, { question_id: id + "-" + ctx.asked.length, text: bq.text, answer_type: "single_choice", options: YN, allow_unsure: true, critical: false });
  const v = a.unsure ? "unsure" : a.code === "si" ? "yes" : a.code === "no" ? "no" : "unsure";
  ctx.log.push(id + "=" + v); return v;
}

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
  const ctx: Ctx = { c, sc: harnessScenario(c), asked: [], answers: [], log: [] };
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
    const v = await slotValue(ctx, q.slot);
    nQ++;
    if (v === null || v === undefined) { skipped = [...skipped, q.slot]; s = commitTurn(s, prepareTurn(s, [], "skip"), [], { kind: "skip", title: q.slot }, { mode: "local" }, skipped as any); }
    else { const d = [draft(q.slot, v)]; s = commitTurn(s, prepareTurn(s, d as any, "answer"), d as any, { kind: "answer", title: q.slot }, { mode: "local" }, skipped as any); }
  }
  const e = s.result.evaluation;
  const top3 = outcome === "ready" ? await proposal(s, []) : null;
  return { variant: "graph", id: c.id, set: c.set, urgent_flag: outcome === "urgent" || e.status === "tripped", triggered: e.triggeredRuleIds, outcome, n_questions: nQ, top3, top3_label: "propuesta app (sin banco)", qa: ctx.log, confidence: null, no_diagnosis: !top3, latency_ms: Math.round(performance.now() - t0), tokens: null };
}

async function runJev(c: BenchCase) {
  const ctx: Ctx = { c, sc: harnessScenario(c), asked: [], answers: [], log: [] };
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
      const v = await slotValue(ctx, jev.coreSlot);
      if (v === null || v === undefined) { skipped = [...skipped, jev.coreSlot]; s = commitTurn(s, prepareTurn(s, [], "skip"), [], { kind: "skip", title: jev.coreSlot }, { mode: "local" }, skipped as any); }
      else { const d = [draft(jev.coreSlot, v)]; s = commitTurn(s, prepareTurn(s, d as any, "answer"), d as any, { kind: "answer", title: jev.coreSlot }, { mode: "local" }, skipped as any); }
    } else { nQ++; addBank([{ questionId: jev.questionId, answer: await bankValue(ctx, jev.questionId), source: "pregunta" }]); }
  }
  const e = s.result.evaluation;
  const post = jev.posterior.slice(0, 3).map((p: any) => p.id as string);
  const app = e.canProceedToDiagnosis ? await proposal(s, bank) : null;
  return { variant: "jev", id: c.id, set: c.set, urgent_flag: outcome === "urgent", triggered: e.triggeredRuleIds, outcome, n_questions: nQ, top3: app, top3_posterior: post, top1_p: jev.posterior[0].probability, top3_posterior_p: jev.posterior.slice(0,3).map((p: any) => p.probability), top3_label: "propuesta app con banco", qa: ctx.log, confidence: jev.posterior[0].probability, no_diagnosis: !app, latency_ms: Math.round(performance.now() - t0), tokens: null };
}

async function main() {
  const OUT = "evals/results/bench4-dx/raw-graphjev.jsonl"; initOut(OUT);
  const jobs = loadDxCases().flatMap((c) => [[c, runGraph], [c, runJev]] as const);
  await pool([...jobs], 5, async ([c, fn]) => {
    try { emit(OUT, await (fn as any)(c)); } catch (err: any) { emit(OUT, { variant: fn === runGraph ? "graph" : "jev", id: c.id, set: c.set, error: String(err?.message ?? err).slice(0, 300) }); }
  });
  console.log("done");
}
main().catch((e) => { console.error(e); process.exit(1); });
