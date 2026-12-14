import type { FactSlotId, PatientBase, SlotObservation } from "@upa/contracts";
import {
  ageInMonthsAt,
  createCaseState,
  jevDecide,
  jevQuestion,
  JEV_QUESTION_BANK,
  PEDIATRIC_PROTOCOL,
  reduceTurn,
  sha256Hex,
  verifyCaseAuditChain,
  type AuditTurn,
  type CaseState,
  type CounterfactualEvaluation,
  type JevBankAnswer,
  type JevDecision,
  type TurnInput,
} from "@upa/triage-core";
import { extractFacts } from "@/lib/triage/extractor";
import { planQuestionForSlot } from "@/components/triage/question-spec";
import type { QuestionSpec } from "@/components/triage/question-spec";
import { TriageHttpError } from "@/lib/triage/errors";
import { sealerFromEnv, type Sealer } from "@/lib/triage/seal";
import type { PatientBaseInput, TurnInputRequest } from "@/lib/triage/schemas";
import { LLM_MAX_TURNS, PIPELINE_VERSION, stageOfTurnId, type PipelineEvent, type PipelineStage } from "./events";
import { llmStageAvailable, nextLlmQuestion, type LlmQuestion } from "./llm-stage";

/**
 * Servidor del pipeline conectado: Graph (protocolo determinístico) → Jev (ganancia de información bayesiana) →
 * LLM (preguntas nuevas, con tope). Stateless: el navegador manda el caso base + los eventos y el servidor
 * re-ejecuta todo desde cero. El veto de urgencias por reglas se evalúa en cada turno, en cualquier etapa.
 */

export type PipelineStatus = "asking" | "urgent" | "manual_review" | "ready";

export interface PipelineQuestion {
  readonly stage: PipelineStage;
  /** Slot del protocolo (etapa Graph, o Jev cuando pregunta un dato del protocolo). */
  readonly slot: FactSlotId | null;
  /** Id de la pregunta del banco (Jev) o de la pregunta nueva del LLM. */
  readonly questionId: string | null;
  readonly text: string;
  readonly help: string | null;
  /** Etapa LLM: quién la generó. */
  readonly source?: "llm" | "mock";
  /** Sello de la pregunta (etapa LLM): el navegador lo devuelve con la respuesta. */
  readonly questionSeal?: string;
  readonly bits?: number | null;
  /** Spec de la pregunta del protocolo, para pintarla con el mismo widget que /graph. */
  readonly spec?: QuestionSpec | null;
}

export interface PipelineAuditRow {
  readonly seq: number;
  readonly turnId: string;
  readonly stage: PipelineStage | "base";
  readonly traceHash: string;
  readonly previousHash: string;
  readonly status: string;
}

export interface PipelineRunResult {
  readonly version: string;
  readonly caseId: string;
  readonly revision: number;
  readonly stage: PipelineStage;
  readonly status: PipelineStatus;
  readonly question: PipelineQuestion | null;
  /** Etapa 3 en modo simulado (LLM desactivado o sin respuesta). */
  readonly llmMode: "llm" | "mock";
  readonly llmTurns: number;
  readonly llmMaxTurns: number;
  readonly evaluation: {
    readonly status: string;
    readonly triggeredRuleIds: readonly string[];
    readonly canProceedToDiagnosis: boolean;
    readonly needsManualReview: boolean;
    readonly missingRequired: readonly string[];
    readonly decisionHash: string;
    readonly normalizedFacts: readonly { slot: string; value: number | boolean }[];
  };
  readonly jev: Pick<JevDecision, "action" | "stopReason" | "reason" | "posterior" | "candidates" | "jevHash">;
  readonly bankAnswers: readonly JevBankAnswer[];
  readonly auditTrail: readonly AuditTurn[];
  readonly audit: readonly PipelineAuditRow[];
  readonly chain: { readonly ok: boolean; readonly turns: number; readonly message: string | null };
  readonly headHash: string;
  readonly headSeal: string;
  readonly sealMode: string;
  readonly transitions: readonly { seq: number; from: PipelineStage; to: PipelineStage }[];
  readonly notes: readonly string[];
  /** Preguntas y respuestas de la etapa 3 (para mostrarlas; el diagnóstico usa hechos y banco). */
  readonly llmTranscript: readonly { question: string; answer: string }[];
}

// Un solo sealer por instancia: sin UPA_AUDIT_SECRET el modo efímero genera un secreto nuevo en cada llamada.
let sealerCache: Sealer | null = null;
function pipelineSealer(): Sealer {
  return (sealerCache ??= sealerFromEnv());
}

function caseIdFor(base: PatientBaseInput, consultationId?: string): string {
  // Con consultationId (lo genera el navegador por consulta), repetir el mismo paciente es un caso nuevo.
  return "pipe-" + sha256Hex(JSON.stringify([base.childName, base.birthDate, base.weightKg, base.conditions, base.allergies, consultationId ?? null])).slice(0, 24);
}

/** Sello de una pregunta emitida en la etapa LLM, para re-ejecutar con la pregunta que vio la persona y no con otra. */
async function questionSealFor(caseId: string, questionId: string, text: string, source: string): Promise<string> {
  return pipelineSealer().seal("pipeline-question", [caseId, questionId, text, source]);
}

function deriveBase(input: PatientBaseInput, observedAt: string): PatientBase {
  const ageMonths = ageInMonthsAt(input.birthDate, observedAt);
  if (!Number.isInteger(ageMonths) || ageMonths < 0 || ageMonths > 216) {
    throw new TriageHttpError(422, "invalid_request", "birthDate da una edad fuera de 0..216 meses.", { ageMonths });
  }
  return { childName: input.childName, birthDate: input.birthDate, ageMonths, weightKg: input.weightKg, conditions: [...input.conditions], allergies: [...input.allergies] };
}

const pad = (n: number) => String(n).padStart(2, "0");

interface Cursor {
  state: CaseState;
  skipped: FactSlotId[];
  consulted: boolean;
  bank: JevBankAnswer[];
  llmTurns: number;
  llmDone: boolean;
  llmAsked: string[];
  llmTranscript: { question: string; answer: string }[];
  notes: string[];
  llmFellBack: boolean;
  observedMs: number;
  /** true desde que el pipeline entró a la etapa LLM: no vuelve a Jev aunque Jev quisiera preguntar. */
  enteredLlm: boolean;
  caseId: string;
  fixedClock: boolean;
}

function nextObservedAt(c: Cursor): string {
  const last = c.state.lastObservedAt ? Date.parse(c.state.lastObservedAt) : Number.NEGATIVE_INFINITY;
  // Con startedAt fijo, los turnos quedan en startedAt + n ms: re-ejecutar no cambia timestamps ni hashes.
  c.observedMs = c.fixedClock ? Math.max(last + 1, c.observedMs + 1) : Math.max(Date.now(), last + 1, c.observedMs + 1);
  return new Date(c.observedMs).toISOString();
}

function graphQuestion(e: CounterfactualEvaluation, skipped: readonly FactSlotId[]): FactSlotId | null {
  if (e.isTerminal || e.needsManualReview) return null;
  const skip = new Set(skipped);
  const flip = e.flippableSlots.find((f) => !skip.has(f.slot));
  if (flip) return flip.slot;
  return e.missingRequired.find((s) => !skip.has(s) && s !== "age_months") ?? null;
}

function jevFor(c: Cursor): JevDecision {
  const e = c.state.audit.length ? lastEval(c) : null;
  const ev = e!;
  const skip = new Set(c.skipped);
  return jevDecide({
    ageMonths: c.state.base?.ageMonths ?? 0,
    status: ev.status,
    triggeredRuleIds: ev.triggeredRuleIds,
    canProceedToDiagnosis: ev.canProceedToDiagnosis,
    needsManualReview: ev.needsManualReview,
    safetySlots: ev.isTerminal ? [] : ev.flippableSlots.filter((f) => !skip.has(f.slot)).map((f) => f.slot),
    missingRequired: ev.missingRequired.filter((s) => !skip.has(s)),
    facts: ev.normalizedFacts,
    bankAnswers: c.bank,
  });
}

const evals = new WeakMap<Cursor, CounterfactualEvaluation>();
function lastEval(c: Cursor): CounterfactualEvaluation {
  return evals.get(c)!;
}

function apply(c: Cursor, turnId: string, input: Omit<TurnInput, "turnId" | "observedAt" | "ranOn">, evaluation?: CounterfactualEvaluation): CounterfactualEvaluation {
  void evaluation;
  const result = reduceTurn(c.state, { ...input, turnId, observedAt: nextObservedAt(c), ranOn: "server" });
  c.state = result.state;
  evals.set(c, result.evaluation);
  return result.evaluation;
}

async function factsFor(turnInput: TurnInputRequest, turnId: string, observedAt: string, ageMonths: number | null) {
  const extraction = await extractFacts(turnInput, { turnId, observedAt, ageMonths }, { modelExtractor: null });
  return { ruleFacts: extraction.ruleFacts as readonly SlotObservation[], modelFacts: [] as readonly SlotObservation[] };
}

/** Decide etapa, estado y próxima pregunta a partir del estado actual. */
async function decide(c: Cursor): Promise<{ stage: PipelineStage; status: PipelineStatus; question: PipelineQuestion | null; jev: JevDecision }> {
  const e = lastEval(c);
  const jev = jevFor(c);
  if (e.status === "tripped") return { stage: stageOfLast(c), status: "urgent", question: null, jev };
  if (!c.consulted) {
    return { stage: "graph", status: "asking", question: { stage: "graph", slot: null, questionId: null, text: "Contanos qué le pasa", help: null }, jev };
  }
  // Etapa 1 · Graph: el protocolo determinístico pregunta lo suyo (seguridad y obligatorios) en su orden.
  const g = graphQuestion(e, c.skipped);
  if (g) {
    const slot = PEDIATRIC_PROTOCOL.slots.find((s) => s.id === g);
    return { stage: "graph", status: "asking", question: { stage: "graph", slot: g, questionId: null, text: slot?.question ?? g, help: null, spec: planQuestionForSlot(e, g) }, jev };
  }
  if (!e.canProceedToDiagnosis || e.needsManualReview) return { stage: stageOfLast(c), status: "manual_review", question: null, jev };
  // Etapa 2 · Jev: elige la próxima pregunta del banco por ganancia de información.
  // Una vez en la etapa LLM no se vuelve a Jev (el veto ya se revisó arriba).
  if (!c.enteredLlm && jev.action === "ask" && jev.questionId && !jev.coreSlot) {
    const q = jevQuestion(jev.questionId);
    const bits = jev.candidates.find((x) => x.questionId === jev.questionId)?.bits ?? null;
    return { stage: "jev", status: "asking", question: { stage: "jev", slot: null, questionId: jev.questionId, text: q?.text ?? jev.questionId, help: q?.help ?? null, bits }, jev };
  }
  if (!c.enteredLlm && jev.action === "ask" && jev.coreSlot) {
    const slot = PEDIATRIC_PROTOCOL.slots.find((s) => s.id === jev.coreSlot);
    return { stage: "jev", status: "asking", question: { stage: "jev", slot: jev.coreSlot, questionId: jev.questionId, text: slot?.question ?? jev.coreSlot, help: null, spec: planQuestionForSlot(e, jev.coreSlot) }, jev };
  }
  if (!c.enteredLlm && jev.action === "urgent") return { stage: stageOfLast(c), status: "urgent", question: null, jev };
  // Etapa 3 · LLM: preguntas nuevas hasta que corta o llega al tope.
  if (!c.llmDone && c.llmTurns < LLM_MAX_TURNS) {
    const next = await nextLlmQuestion({
      ageMonths: c.state.base?.ageMonths ?? 0,
      facts: e.normalizedFacts,
      bankAnswers: c.bank,
      transcript: c.llmTranscript,
      asked: c.llmAsked,
      turnsLeft: LLM_MAX_TURNS - c.llmTurns,
      posterior: jev.posterior.map((p) => ({ id: p.id, label: p.label, probability: p.probability })),
    });
    if (next.note && !c.notes.includes(next.note)) c.notes.push(next.note);
    if (llmStageAvailable() && next.source === "mock") c.llmFellBack = true;
    if (next.kind === "ask") {
      return {
        stage: "llm",
        status: "asking",
        question: { stage: "llm", slot: null, questionId: next.question.id, text: next.question.text, help: next.question.help, source: next.source },
        jev,
      };
    }
    c.llmDone = true;
    if (next.note) c.notes.push(next.note);
  }
  return { stage: "llm", status: "ready", question: null, jev };
}

function stageOfLast(c: Cursor): PipelineStage {
  const last = c.state.audit[c.state.audit.length - 1];
  const s = last ? stageOfTurnId(last.turnId) : "graph";
  return s === "base" ? "graph" : s;
}

export interface PipelineRunOptions {
  readonly consultationId?: string;
  readonly startedAt?: string;
}

export async function runPipeline(patientBase: PatientBaseInput, events: readonly PipelineEvent[], opts: PipelineRunOptions = {}): Promise<PipelineRunResult> {
  const t0 = opts.startedAt ? new Date(opts.startedAt).toISOString() : new Date().toISOString();
  const base = deriveBase(patientBase, t0);
  const caseId = caseIdFor(patientBase, opts.consultationId);
  const c: Cursor = {
    state: createCaseState({ caseId, base }),
    skipped: [],
    consulted: false,
    bank: [],
    llmTurns: 0,
    llmDone: false,
    llmFellBack: false,
    llmAsked: [],
    llmTranscript: [],
    notes: [],
    observedMs: Date.parse(t0) - 1,
    enteredLlm: false,
    caseId,
    fixedClock: Boolean(opts.startedAt),
  };
  // Turno base (perfil), igual que /triage.
  const baseTurn = reduceTurn(c.state, { turnId: "p01-base", observedAt: nextObservedAt(c), base, ranOn: "server" });
  c.state = baseTurn.state;
  evals.set(c, baseTurn.evaluation);

  const transitions: { seq: number; from: PipelineStage; to: PipelineStage }[] = [];
  let current = await decide(c);
  // extractBankAnswersFromText se aplica al relato: lo hace el evento graph con texto.
  for (const [i, ev] of events.entries()) {
    if (current.status !== "asking") {
      throw new TriageHttpError(409, "invalid_request", "El pipeline ya terminó (" + current.status + "): sobra el evento " + (i + 1) + ".");
    }
    let q = current.question!;
    // Etapa LLM: usar la pregunta sellada que se le mostró a la persona (el LLM real puede generar otra al re-ejecutar).
    if (ev.kind === "llm" && q.stage === "llm" && ev.questionText && ev.questionSeal) {
      const ok = await pipelineSealer().verify("pipeline-question", [caseId, ev.questionId, ev.questionText, ev.source], ev.questionSeal);
      if (!ok) throw new TriageHttpError(409, "invalid_request", "La pregunta del evento " + (i + 1) + " no tiene un sello válido.");
      q = { ...q, questionId: ev.questionId, text: ev.questionText, source: ev.source };
    }
    const stageBefore = current.stage;
    const seq = c.state.seq + 1;
    if (ev.kind === "graph" || ev.kind === "graph_skip") {
      if (q.stage !== "graph" && !(q.stage === "jev" && q.slot)) {
        throw new TriageHttpError(409, "invalid_request", "El evento " + (i + 1) + " no corresponde a la pregunta actual (" + q.stage + ").");
      }
      const stageTag = q.stage;
      if (ev.kind === "graph_skip") {
        if (q.slot !== ev.slot) throw new TriageHttpError(409, "invalid_request", "«No sé» sobre un dato que no es la pregunta actual.");
        c.skipped.push(ev.slot as FactSlotId);
        apply(c, "p" + pad(seq) + "-" + stageTag + "-skip-" + ev.slot, {});
      } else {
        const turnId = "p" + pad(seq) + "-" + stageTag + (q.slot ? "-" + q.slot : "-relato");
        const observedAt = nextObservedAt(c);
        const facts = await factsFor(ev.turnInput, turnId, observedAt, c.state.base?.ageMonths ?? null);
        const result = reduceTurn(c.state, { ...facts, turnId, observedAt, ranOn: "server" });
        c.state = result.state;
        evals.set(c, result.evaluation);
        if (!q.slot) {
          c.consulted = true;
          if (ev.turnInput.kind === "text") {
            const { extractBankAnswersFromText } = await import("@upa/triage-core");
            c.bank.push(...extractBankAnswersFromText(ev.turnInput.text));
          }
        }
      }
    } else if (ev.kind === "jev") {
      if (q.stage !== "jev" || q.questionId !== ev.questionId || q.slot) {
        throw new TriageHttpError(409, "invalid_request", "La respuesta de Jev del evento " + (i + 1) + " no corresponde a la pregunta actual.");
      }
      c.bank = [...c.bank.filter((b) => b.questionId !== ev.questionId), { questionId: ev.questionId, answer: ev.answer, source: "pregunta" }];
      apply(c, "p" + pad(seq) + "-jev-" + ev.questionId + "-" + ev.answer, {});
    } else {
      if (q.stage !== "llm" || q.questionId !== ev.questionId) {
        throw new TriageHttpError(409, "invalid_request", "La respuesta del LLM del evento " + (i + 1) + " no corresponde a la pregunta actual.");
      }
      c.llmTurns++;
      c.llmAsked.push(ev.questionId);
      if (ev.text === null || ev.answer === null) {
        c.llmDone = true;
        apply(c, "p" + pad(seq) + "-llm-" + ev.questionId + "-sin-respuesta", {});
      } else {
        // La respuesta libre pasa por el extractor determinístico de reglas: si trae una bandera roja, el veto corta.
        const turnId = "p" + pad(seq) + "-llm-" + ev.questionId + "-" + ev.answer;
        const observedAt = nextObservedAt(c);
        const facts = await factsFor({ kind: "text", text: ev.text }, turnId, observedAt, c.state.base?.ageMonths ?? null);
        // «Sí» a una pregunta de seguridad del LLM (p. ej. «¿Tuvo convulsiones?»): el «sí» solo no dice nada,
        // así que se evalúa también el texto de la pregunta. Con «No» o «No sé» no se usa la pregunta.
        let ruleFacts = facts.ruleFacts;
        if (ev.answer === "yes") {
          const fromQuestion = await factsFor({ kind: "text", text: q.text }, turnId, observedAt, c.state.base?.ageMonths ?? null);
          const have = new Set(ruleFacts.map((f) => f.slot));
          ruleFacts = [...ruleFacts, ...fromQuestion.ruleFacts.filter((f) => !have.has(f.slot))];
        }
        const result = reduceTurn(c.state, { ...facts, ruleFacts, turnId, observedAt, ranOn: "server" });
        c.state = result.state;
        evals.set(c, result.evaluation);
        c.llmTranscript.push({ question: q.text, answer: ev.text });
        // Pregunta nueva del LLM real (id llm-N): si coincide con una pregunta del banco de Jev, su respuesta entra al banco
        // y así llega al diagnóstico. Si no coincide, queda registrada en llmTranscript.
        if (!jevQuestion(ev.questionId)) {
          const norm = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
          const match = JEV_QUESTION_BANK.find((b) => !b.coreSlot && norm(b.text) === norm(q.text));
          if (match) c.bank = [...c.bank.filter((b) => b.questionId !== match.id), { questionId: match.id, answer: ev.answer, source: "pregunta" }];
        }
        if (!jevQuestion(ev.questionId)?.coreSlot && jevQuestion(ev.questionId)) {
          c.bank = [...c.bank.filter((b) => b.questionId !== ev.questionId), { questionId: ev.questionId, answer: ev.answer, source: "pregunta" }];
        }
      }
    }
    current = await decide(c);
    if (current.stage === "llm") c.enteredLlm = true;
    if (current.stage !== stageBefore) transitions.push({ seq: c.state.seq, from: stageBefore, to: current.stage });
  }

  // Sellar la pregunta emitida en la etapa LLM para que el navegador la devuelva con la respuesta.
  let question: PipelineQuestion | null = current.question;
  if (question && question.stage === "llm" && question.questionId) {
    question = { ...question, questionSeal: await questionSealFor(caseId, question.questionId, question.text, question.source ?? "mock") };
  }
  const trail = c.state.audit;
  const verification = verifyCaseAuditChain(trail, { protocol: PEDIATRIC_PROTOCOL });
  const sealer = pipelineSealer();
  const headSeal = await sealer.seal("head", [caseId, trail.length, c.state.headHash]);
  const e = lastEval(c);
  const stageRows: PipelineAuditRow[] = trail.map((t) => ({
    seq: t.seq,
    turnId: t.turnId,
    stage: stageOfTurnId(t.turnId),
    traceHash: t.traceHash,
    previousHash: t.previousHash,
    status: t.decision.status,
  }));
  return {
    version: PIPELINE_VERSION,
    caseId,
    revision: trail.length,
    stage: current.stage,
    status: current.status,
    question,
    // "llm" solo si la etapa 3 efectivamente usó el LLM: con una key inválida cae al guion simulado y se informa así.
    llmMode: llmStageAvailable() && !c.llmFellBack ? "llm" : "mock",
    llmTurns: c.llmTurns,
    llmMaxTurns: LLM_MAX_TURNS,
    evaluation: {
      status: e.status,
      triggeredRuleIds: e.triggeredRuleIds,
      canProceedToDiagnosis: e.canProceedToDiagnosis,
      needsManualReview: e.needsManualReview,
      missingRequired: e.missingRequired,
      decisionHash: e.decisionHash,
      normalizedFacts: e.normalizedFacts,
    },
    jev: { action: current.jev.action, stopReason: current.jev.stopReason, reason: current.jev.reason, posterior: current.jev.posterior, candidates: current.jev.candidates, jevHash: current.jev.jevHash },
    bankAnswers: c.bank,
    auditTrail: trail,
    audit: stageRows,
    chain: { ok: verification.ok, turns: trail.length, message: verification.ok ? null : verification.message },
    headHash: c.state.headHash,
    headSeal,
    sealMode: sealer.mode,
    transitions,
    notes: c.notes,
    llmTranscript: c.llmTranscript,
  };
}

export type { LlmQuestion };
