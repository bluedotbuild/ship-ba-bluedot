"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { PEDIATRIC_PROTOCOL, URGENT_GUIDANCE, extractBankAnswersFromText, jevDecide, jevQuestion, type CounterfactualEvaluation, type JevAnswer, type JevBankAnswer, type JevDecision } from "@upa/triage-core";
import { JevGenerativeQuestion } from "./JevGenerativeQuestion";
import { JevDecideCard, JevEvolution, JevGraph } from "./JevPanel";
import type { TurnInputRequest } from "@/lib/triage/schemas";
import type { DiagnoseResponse, SignResponse } from "@/lib/triage/orchestrator";
import { DEMO_CASES, type DemoCase } from "./demo-cases";
import { explainStop, explainTurn, fmtFact, slotLabel, type TurnExplanation } from "./explain";
import { extractFactsEs, type ObservationDraft } from "./extract-es";
import { GraphPanel, type Renderer } from "./GraphPanel";
import { QuestionCard } from "./QuestionCard";
import { planNextQuestion, planQuestionForSlot } from "./question-spec";
import {
  applyServerTurn,
  commitTurn,
  consultOnline,
  diagnoseOnline,
  localAlarmMissedByServer,
  markOnlineLost,
  prepareTurn,
  signOnline,
  startSession,
  widgetTurnInput,
  type Session,
  type TurnMeta,
} from "./session";
import { HashPill, type CryptoBadgeState } from "./status-ui";
import { webCryptoAvailable, webVerifyTurn } from "./webcrypto";

const DOCTOR = "Dr. Pablo Alfaro";

const STEPS = ["Caso base", "Consulta", "Jev decide", "Pregunta", "Corte", "Vista médico", "Tratamiento enviado"] as const;

export interface BaseDraft {
  childName: string;
  age: string;
  ageUnit: "meses" | "años";
  weightKg: string;
  conditions: string;
  allergies: string;
  consultText: string;
}

interface Preset {
  readonly id: string;
  readonly title: string;
  readonly draft: BaseDraft;
}

const fromDemo = (c: DemoCase): BaseDraft => ({
  childName: c.childName,
  age: String(c.ageMonths),
  ageUnit: "meses",
  weightKg: String(c.weightKg).replace(".", ","),
  conditions: c.conditions.join(", "),
  allergies: c.allergies.length ? c.allergies.join(", ") : "ninguna",
  consultText: c.consultText,
});

const PRESETS: readonly Preset[] = [
  ...DEMO_CASES.filter((c) => c.id === "tos2a").map((c) => ({ id: c.id, title: "★ " + c.title, draft: fromDemo(c) })),
  {
    id: "pitch",
    title: "★ Demo de pitch · Mía 14m fiebre",
    draft: { childName: "Mía", age: "14", ageUnit: "meses", weightKg: "10", conditions: "", allergies: "ninguna", consultText: "Tiene 38,7 de fiebre desde ayer, respira 30 veces por minuto y está muy molesta" },
  },
  ...DEMO_CASES.filter((c) => c.id !== "clean" && c.id !== "tos2a").map((c) => ({ id: c.id, title: c.title, draft: fromDemo(c) })),
  {
    id: "rn21d",
    title: "Recién nacido · 21 días",
    draft: { childName: "Bauti", age: "0", ageUnit: "meses", weightKg: "3,6", conditions: "Nacido a término", allergies: "ninguna", consultText: "Está muy dormido y le tomé 38,1 de fiebre" },
  },
  {
    id: "sofia4a",
    title: "Sofía · 4 años tos",
    draft: { childName: "Sofía", age: "4", ageUnit: "años", weightKg: "16", conditions: "", allergies: "ninguna", consultText: "Tiene tos y mocos desde hace 2 días, 38,3 de fiebre, juega y come bien" },
  },
];

const EMPTY: BaseDraft = { childName: "", age: "", ageUnit: "meses", weightKg: "", conditions: "", allergies: "", consultText: "" };

const NO_ALLERGIES = /^(ninguna|ningun[ao]s?|no|sin alergias|no tiene|nada)$/i;

/** Alergias explícitas: vacío = sin dato (bloquea empezar), «ninguna» = ausencia confirmada. */
export function allergiesOf(s: string): string[] | null {
  const t = s.trim();
  if (!t) return null;
  return NO_ALLERGIES.test(t) ? [] : list(t);
}

/** Respuesta corta con tus palabras, interpretada en el contexto de la pregunta actual («sí», «no», «36»). */
export function contextualAnswer(q: { slot: string; control: string }, text: string): ObservationDraft | null {
  const t = text.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[.!¡¿?]/g, "");
  if (q.slot === "age_months") return null;
  if (q.control === "yes_no_unsure" || q.control === "retractions_selector") {
    if (/^(si|sip|sii|si tiene|si se le hunden)$/.test(t)) return { slot: q.slot as ObservationDraft["slot"], value: true, confidence: 0.95, quote: text.trim(), source: "parent_text" };
    if (/^(no|nop|para nada|no tiene|no se le hunden)$/.test(t)) return { slot: q.slot as ObservationDraft["slot"], value: false, confidence: 0.95, quote: text.trim(), source: "parent_text" };
    return null;
  }
  const m = /^(\d{1,3}(?:[.,]\d)?)\s*(rpm|grados|°c?|horas|hs|h)?$/.exec(t);
  return m ? { slot: q.slot as ObservationDraft["slot"], value: Number(m[1]!.replace(",", ".")), confidence: 0.95, quote: text.trim(), source: "parent_text" } : null;
}

const SUGGESTIONS = [
  "Tiene 38,5 de fiebre desde ayer, tos y mocos",
  "Respira rápido y se le hunden las costillas",
  "Vomita todo y no hace pis desde la mañana",
  "Tiene fiebre y le aparecieron petequias en las piernas",
];

const list = (s: string) => s.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
const num = (s: string) => Number(s.replace(",", "."));

export function ageMonthsOf(d: BaseDraft): number {
  const v = num(d.age);
  // Meses cumplidos (como ageInMonthsAt): nunca se redondea para arriba (2,6 meses sigue siendo < 3).
  return Math.floor((d.ageUnit === "años" ? v * 12 : v) + 1e-9);
}

export function draftError(d: BaseDraft): string | null {
  if (!d.childName.trim()) return "Falta el nombre.";
  const raw = num(d.age);
  const a = ageMonthsOf(d);
  if (d.age.trim() === "" || !Number.isFinite(raw) || raw < 0 || a > 216) return "La edad tiene que estar entre 0 meses y 18 años.";
  for (const [field, value] of [["antecedentes", d.conditions], ["alergias", d.allergies]] as const) {
    const items = list(value);
    if (items.length > 20) return "Cargá como máximo 20 " + field + " (hay " + items.length + "): no se descarta información clínica en silencio.";
    if (items.some((x) => x.length > 120)) return "Cada ítem de " + field + " puede tener hasta 120 caracteres.";
  }
  if (allergiesOf(d.allergies) === null) return "Indicá las alergias o escribí «ninguna»: sin ese dato no se pueden proponer dosis.";
  const w = num(d.weightKg);
  if (!Number.isFinite(w) || w < 0.5 || w > 150) return "El peso tiene que estar entre 0,5 y 150 kg.";
  return null;
}

function toDemoCase(d: BaseDraft): DemoCase {
  return {
    id: "clean",
    title: "Caso de " + d.childName.trim(),
    childName: d.childName.trim().slice(0, 80),
    ageMonths: ageMonthsOf(d),
    weightKg: num(d.weightKg),
    conditions: list(d.conditions),
    allergies: allergiesOf(d.allergies) ?? [],
    consultText: d.consultText,
    script: "",
  };
}

const fmtTime = (iso: string) =>
  new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour12: false, dateStyle: "short", timeStyle: "medium" }).format(new Date(iso)) + " (ART)";

type Dx = { kind: "idle" } | { kind: "loading" } | { kind: "ok"; data: DiagnoseResponse; ms: number } | { kind: "error"; reason: string };

interface StepLog {
  readonly seq: number;
  readonly title: string;
  readonly explanation: TurnExplanation;
}

const LEVEL_META = {
  alta: { icon: "▲", text: "Plausibilidad alta", cls: "border-indigo-800 bg-indigo-50 text-indigo-950" },
  media: { icon: "◆", text: "Plausibilidad media", cls: "border-sky-700 bg-sky-50 text-sky-950" },
  baja: { icon: "▽", text: "Plausibilidad baja", cls: "border-slate-500 bg-slate-50 text-slate-800" },
} as const;

function Stepper({ current, done }: { current: number; done: number }) {
  return (
    <ol aria-label="Etapas del flujo" className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-7">
      {STEPS.map((label, i) => {
        const state = i < done ? "done" : i === current ? "current" : "todo";
        return (
          <li
            key={label}
            aria-current={state === "current" ? "step" : undefined}
            className={
              "flex items-center gap-2 rounded-lg border-2 px-2 py-1.5 text-sm font-semibold " +
              (state === "done" ? "border-blue-800 bg-blue-50 text-blue-950" : state === "current" ? "border-indigo-800 bg-indigo-800 text-white" : "border-slate-300 bg-white text-slate-500")
            }
          >
            <span aria-hidden="true">{state === "done" ? "✓" : state === "current" ? "●" : "○"}</span>
            <span>
              {i + 1}. {label}
              <span className="sr-only">{state === "done" ? " (completa)" : state === "current" ? " (actual)" : " (pendiente)"}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function ExplanationCard({ log, title }: { log: StepLog; title: string }) {
  const x = log.explanation;
  return (
    <section aria-label={title} className="flex flex-col gap-2 rounded-xl border-2 border-slate-400 bg-white p-3 text-sm">
      <h3 className="font-bold text-slate-900">
        <span aria-hidden="true">✎ </span>
        {title}
      </h3>
      {x.newFacts.length > 0 && (
        <p className="text-slate-800">
          <b>Datos nuevos:</b> {x.newFacts.join(" · ")}
        </p>
      )}
      {x.discardedRules.length > 0 ? (
        <div>
          <p className="font-semibold text-slate-900">
            <span aria-hidden="true">✕ </span>Ramas podadas en este paso ({x.discardedRules.length}):
          </p>
          <ul className="list-disc pl-5 text-slate-700">
            {x.discardedRules.map((r) => (
              <li key={r.ruleId}>
                <b>{r.label}</b>: {r.because}.
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-slate-700">
          <span aria-hidden="true">✕ </span>En este paso no se podó ninguna rama nueva.
        </p>
      )}
      {x.prunedSlots.length > 0 && (
        <div>
          <p className="font-semibold text-slate-900">
            <span aria-hidden="true">✕ </span>Preguntas que ya no hace falta hacer:
          </p>
          <ul className="list-disc pl-5 text-slate-700">
            {x.prunedSlots.map((p) => (
              <li key={p.slot}>
                <b>{p.label}</b>: {p.why}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-slate-800">
        <span aria-hidden="true">◎ </span>
        <b>Siguen activas:</b>{" "}
        {x.activeRules.length ? x.activeRules.map((r) => r.label + (r.state === "decisive" ? " (◎ decisiva)" : " (◐ condicional)")).join(" · ") : "ninguna"}
        <span className="text-slate-600"> · Total descartadas: {x.totalDiscarded} de {PEDIATRIC_PROTOCOL.rules.length}</span>
      </p>
    </section>
  );
}

export function GuidedFlow() {
  const [draft, setDraft] = useState<BaseDraft>(PRESETS[0]!.draft);
  const [presetId, setPresetId] = useState<string>(PRESETS[0]!.id);
  const [session, setSession] = useState<Session | null>(null);
  const [consultText, setConsultText] = useState("");
  const [freeText, setFreeText] = useState("");
  const [logs, setLogs] = useState<StepLog[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dx, setDx] = useState<Dx>({ kind: "idle" });
  const [selectedDx, setSelectedDx] = useState<string | null>(null);
  const [selectedTx, setSelectedTx] = useState<string | null>(null);
  const [signature, setSignature] = useState<SignResponse | null>(null);
  const [signing, setSigning] = useState(false);
  const [renderer, setRenderer] = useState<Renderer>("svg");
  const [crypto, setCrypto] = useState<CryptoBadgeState>({ kind: "pending" });
  /** Urgencia que el motor local ya detectó mientras se espera al API: se muestra en el acto. */
  const [localAlert, setLocalAlert] = useState<readonly string[] | null>(null);
  const generation = useRef(0);
  /** Respuestas al banco de Jev (relato + preguntas). Viven fuera de la cadena del motor: no tocan el decisionHash. */
  const [bankAnswers, setBankAnswers] = useState<readonly JevBankAnswer[]>([]);
  const [rightTab, setRightTab] = useState<"doctor" | "graph">("doctor");
  const [panelOpen, setPanelOpen] = useState(true);
  const addBank = (list: readonly JevBankAnswer[]) => {
    if (list.length === 0) return;
    setBankAnswers((prev) => [...prev.filter((a) => !list.some((n) => n.questionId === a.questionId)), ...list]);
  };

  const e = session?.result.evaluation ?? null;
  const coreQuestion = useMemo(() => (session ? planNextQuestion(session.result.evaluation, session.skipped) : null), [session]);
  const consulted = !!session && session.log.some((l) => l.kind !== "base");
  // Jev decide por turno: urgencia / preguntar / cortar. El piso de seguridad del motor va primero.
  const jev: JevDecision | null = useMemo(() => {
    if (!session || !e || !session.state.base) return null;
    const skip = new Set(session.skipped);
    return jevDecide({
      ageMonths: session.state.base.ageMonths,
      status: e.status,
      triggeredRuleIds: e.triggeredRuleIds,
      canProceedToDiagnosis: e.canProceedToDiagnosis,
      // «No sé» en lo que queda de seguridad u obligatorio: el motor no habilita el diagnóstico → revisión manual (Jev no sigue).
      needsManualReview: e.needsManualReview || (!e.canProceedToDiagnosis && !e.isTerminal && consulted && e.flippableSlots.every((f) => skip.has(f.slot)) && e.missingRequired.every((x) => skip.has(x))),
      safetySlots: e.isTerminal ? [] : e.flippableSlots.filter((f) => !skip.has(f.slot)).map((f) => f.slot),
      missingRequired: e.missingRequired.filter((s) => !skip.has(s)),
      facts: e.normalizedFacts,
      bankAnswers,
    });
  }, [session, e, consulted, bankAnswers]);
  /** Historial de decisiones de Jev (una por cambio de evidencia) para el top 3 con delta y el gráfico de evolución. */
  const [jevHistory, setJevHistory] = useState<readonly { jev: JevDecision; label: string }[]>([]);
  const lastMove = useRef("Relato inicial");
  useEffect(() => {
    if (!jev) return setJevHistory([]);
    setJevHistory((h) => (h.length && h[h.length - 1]!.jev.jevHash === jev.jevHash ? h : [...h, { jev, label: lastMove.current }]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jev?.jevHash]);
  const jevPrev = jevHistory.length > 1 ? jevHistory[jevHistory.length - 2]!.jev : null;
  const question = !e || !jev || jev.action !== "ask" || !jev.coreSlot ? null : jev.forced === "safety" ? coreQuestion : planQuestionForSlot(e, jev.coreSlot) ?? coreQuestion;
  const bankQ = jev?.action === "ask" && !jev.coreSlot && jev.questionId ? jevQuestion(jev.questionId) : null;
  const coreStop = session && e && consulted ? explainStop(e, coreQuestion !== null, session.skipped) : null;
  // El motor habilitó el diagnóstico, pero recién se corta cuando Jev decide «cortar» (IG baja, top alto o tope).
  const stop = coreStop && (coreStop.kind !== "ready" || jev?.action === "stop") ? coreStop : null;

  /** Barra narradora: 1 línea en lenguaje simple con lo que está pasando en este paso. */
  function narrate(): string {
    const q = (x: number) => x.toFixed(2).replace(".", ",");
    if (!session) return "Paso 1 · Cargá el caso base: la edad y el peso definen qué reglas de urgencia aplican y las dosis.";
    const nQ = jev?.counts.questionsAlive ?? 8;
    const nD = jev?.counts.dxAlive ?? 6;
    if (!consulted) return "Paso 2 · Contá la consulta con tus palabras. Jev arranca con " + nQ + " preguntas posibles y " + nD + " diagnósticos en juego.";
    if (busy) return "Jev decide · el motor analiza la respuesta y recalcula la probabilidad de cada diagnóstico…";
    if (signature) return "Paso 7 · Pablo envió el tratamiento: la familia ya ve el plan del lado izquierdo.";
    if (stop?.kind === "tripped") return "⚠ Jev escala: el protocolo detectó una urgencia y corta el interrogatorio. La familia ve qué hacer ya y Pablo ve la alerta.";
    if (stop) {
      const top = jev?.posterior[0];
      if (stop.kind === "manual") return "Paso 5 · Faltan datos obligatorios o de seguridad: el caso pasa a revisión manual de Pablo, sin diagnóstico automático.";
      if (dx.kind === "ok") return selectedDx ? "Paso 6 · Pablo eligió el diagnóstico: revisa el tratamiento y lo envía." : "Paso 6 · Vista médico: Pablo ve los 3 diagnósticos más probables y elige uno.";
      return "Paso 5 · Jev corta: " + (jev?.stopReason === "confident" && top ? top.label + " ya pasó el " + Math.round(top.probability * 100) + " %" : jev?.stopReason === "question_cap" ? "llegó al tope de preguntas" : jev?.stopReason === "low_information" ? "ninguna pregunta restante aporta más de 0,1 bits" : "ya no quedan preguntas útiles") + (session.online ? ". Le pasa todo al LLM." : ". Sigue en modo local, sin LLM.");
    }
    if (jev?.action === "ask" && jev.forced === "safety") return "Paso 3 · Jev evalúa " + nQ + " preguntas posibles, pero primero va una pregunta de seguridad: ese dato todavía puede convertir el caso en urgencia.";
    if (jev?.action === "ask" && jev.forced === "required") return "Paso 3 · Jev pide un dato obligatorio del protocolo: sin él no se puede cerrar el caso.";
    const c = jev?.candidates[0];
    if (jev?.action === "ask" && c) return "Paso 4 · Jev evalúa " + nQ + " preguntas posibles y elige «" + c.short + "»" + (c.separates ? " porque separa " + c.separates[0] + " de " + c.separates[1] : "") + " (" + q(c.bits) + " bits).";
    return "Jev decide el próximo paso…";
  }
  /** Cuando Jev corta (o hay urgencia), el panel derecho pasa a lo que ve Pablo; «Ver grafo» vuelve al grafo. */
  const showDoctor = !!stop && rightTab === "doctor";

  const lastAudit = session?.result.audit;
  useEffect(() => {
    if (!lastAudit) return;
    if (!webCryptoAvailable()) return setCrypto({ kind: "unavailable" });
    let alive = true;
    void webVerifyTurn(lastAudit).then((ok) => alive && setCrypto(ok ? { kind: "ok", turns: lastAudit.seq } : { kind: "mismatch" }));
    return () => {
      alive = false;
    };
  }, [lastAudit]);

  const reset = () => {
    generation.current++;
    setSession(null);
    setLogs([]);
    setDx({ kind: "idle" });
    setSelectedDx(null);
    setSelectedTx(null);
    setSignature(null);
    setError(null);
    setBusy(false);
    setSigning(false);
    setFreeText("");
    setBankAnswers([]);
    setRightTab("doctor");
    setJevHistory([]);
    lastMove.current = "Relato inicial";
  };

  const startCase = () => {
    const err = draftError(draft);
    if (err) return setError(err);
    reset();
    const s = startSession(toDemoCase(draft), Date.now());
    setSession(s);
    setConsultText(draft.consultText);
    setLogs([{ seq: 0, title: "Caso base", explanation: explainTurn(null, s.result.evaluation) }]);
  };

  const record = (prev: CounterfactualEvaluation, next: Session, title: string) =>
    setLogs((l) => [...l, { seq: next.state.seq, title, explanation: explainTurn(prev, next.result.evaluation) }]);

  const runTurn = async (drafts: ObservationDraft[], meta: TurnMeta, wire: TurnInputRequest | null, skipped?: Session["skipped"]) => {
    if (!session || busy || session.result.evaluation.status === "tripped") return;
    const gen = generation.current;
    lastMove.current = meta.title;
    const prevEval = session.result.evaluation;
    setBusy(true);
    setError(null);
    try {
      const prepared = prepareTurn(session, drafts, meta.kind);
      if (prepared.result.evaluation.status === "tripped") setLocalAlert(prepared.result.evaluation.triggeredRuleIds);
      let reason = "respuesta sin formato de API";
      if (session.onlineLost === null && wire) {
        const res = await consultOnline(session, wire);
        if (gen !== generation.current) return;
        if (res.ok) {
          const applied = await applyServerTurn(session, res.data, meta, res.ms, skipped);
          if (gen !== generation.current) return;
          const localTrip = applied.ok ? localAlarmMissedByServer(prepared.result.evaluation, applied.session.result.evaluation) : null;
          if (applied.ok && !localTrip) {
            setSession(applied.session);
            record(prevEval, applied.session, meta.title);
            return;
          }
          reason = applied.ok ? "el extractor local detectó una alarma (" + (localTrip ?? []).join(", ") + "): se conserva la urgencia" : applied.reason;
        } else reason = res.message ? res.reason + " · " + res.message : res.reason;
      } else if (session.onlineLost) reason = session.onlineLost;
      // Fallback: el mismo reduceTurn en el browser (nunca se apaga una alerta). El caso sigue local hasta "Nuevo caso".
      const next = markOnlineLost(commitTurn(session, prepared, drafts, meta, { mode: "fallback", reason }, skipped), reason);
      setSession(next);
      record(prevEval, next, meta.title);
    } catch (err) {
      if (gen === generation.current) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (gen === generation.current) {
        setBusy(false);
        setLocalAlert(null);
      }
    }
  };

  const runDiagnosis = async () => {
    if (!session?.online || dx.kind === "loading") return;
    const gen = generation.current;
    setDx({ kind: "loading" });
    setSelectedDx(null);
    setSelectedTx(null);
    const res = await diagnoseOnline(session.online, [...bankAnswers]);
    if (gen !== generation.current) return;
    setDx(res.ok ? { kind: "ok", data: res.data, ms: res.ms } : { kind: "error", reason: res.message ? res.reason + " · " + res.message : res.reason });
  };

  // Al llegar a READY_FOR_DX se consulta al LLM automáticamente (una vez por revisión).
  const readyRevision = stop?.kind === "ready" && session?.online ? session.online.revision : null;
  useEffect(() => {
    if (readyRevision !== null && dx.kind === "idle") void runDiagnosis();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyRevision]);

  const proposal = dx.kind === "ok" ? dx.data : null;
  // Se muestra SIEMPRE la propuesta anidada cuyo proposalHash se verificó en el browser (la misma que se firma).
  const verified = proposal?.proposal ?? null;
  const plan = verified && selectedDx ? verified.plans.find((p) => p.diagnosisId === selectedDx) ?? null : null;
  const treatment = verified ? verified.treatments.find((t) => t.id === (selectedTx ?? plan?.treatmentId)) ?? null : null;
  /** El mismo control para la vista médico y la familia (si Pablo cambia el tratamiento, cambia el control). */
  const followUp = plan && treatment ? (treatment.id === plan.treatmentId ? plan.followUp : treatment.id === "tx-control-presencial" ? "Evaluación presencial con el pediatra en menos de 24 h." : "El que te indique Pablo. " + plan.followUp) : "";

  const pickDx = (id: string) => {
    if (signature || signing) return;
    setSelectedDx(id);
    setSelectedTx(verified?.plans.find((p) => p.diagnosisId === id)?.treatmentId ?? null);
  };

  const send = async () => {
    if (!session?.online || !proposal || !selectedDx || !treatment || signing) return;
    const gen = generation.current;
    const selection = { selectedDiagnosisId: selectedDx, selectedTreatmentId: treatment.id, clinicianName: DOCTOR };
    setSigning(true);
    setError(null);
    const res = await signOnline(session.online, proposal, selection);
    // Una respuesta de firma vieja (caso reiniciado) nunca se muestra en otro caso.
    if (gen !== generation.current) return;
    setSigning(false);
    if (res.ok && res.data.proposalHash === proposal.proposalHash && res.data.selectedDiagnosisId === selection.selectedDiagnosisId && res.data.selectedTreatmentId === selection.selectedTreatmentId) setSignature(res.data);
    else if (res.ok) setError("La firma no coincide con la selección vigente: volvé a firmar.");
    else setError("No se pudo enviar el tratamiento: " + res.reason + (res.message ? " · " + res.message : ""));
  };

  const current = !session ? 0 : !consulted ? 1 : !stop ? (busy ? 2 : 3) : stop.kind === "tripped" ? 5 : stop.kind !== "ready" ? 4 : dx.kind !== "ok" ? 4 : 5;
  // Urgencia disparada: las preguntas terminaron (✓) y el flujo ambulatorio no sigue (no queda ninguna etapa «actual»).
  const done = signature ? 7 : current;
  const narration = narrate();
  const lastLog = logs[logs.length - 1];
  const transportNote = session?.onlineLost
    ? "↺ Fallback local: " + session.onlineLost
    : session?.online
      ? "☁ Online · motor verificado en el servidor ✓"
      : "☁ Online (API) · esperando el primer turno";

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Stepper current={signature ? -1 : current} done={done} />
      </div>
      <p role="status" aria-live="polite" className="rounded-xl border-2 border-indigo-800 bg-indigo-50 px-3 py-2 text-sm font-semibold text-indigo-950">
        <span aria-hidden="true">🗣 </span>
        {narration}
      </p>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span role="status" className="rounded-full border-2 border-indigo-800 bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-950">
          {transportNote}
        </span>
        {session && (
          <button type="button" onClick={reset} disabled={signing} className="rounded-lg border-2 border-slate-500 px-2 py-0.5 font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-50">
            ↺ Nuevo caso
          </button>
        )}
      </div>

      {error && (
        <p role="alert" className="rounded-lg border-2 border-orange-700 bg-orange-50 p-2 text-sm font-semibold text-orange-950">
          ⚠ {error}
        </p>
      )}

      {busy && localAlert && (
        <p role="alert" className="rounded-xl border-4 border-orange-700 bg-orange-50 p-3 text-base font-bold text-orange-950">
          ⚠ El motor local ya detectó una urgencia ({localAlert.join(", ")}): {URGENT_GUIDANCE}
        </p>
      )}

      {!session ? (
        <section aria-labelledby="base-title" className="mx-auto flex w-full max-w-3xl flex-col gap-3 rounded-xl border-2 border-indigo-800 bg-white p-4">
          <h2 id="base-title" className="text-lg font-bold text-slate-900">
            1 · ¿A quién atendemos? Caso base
          </h2>
          <div className="relative z-0 flex min-w-0 flex-wrap gap-2" role="group" aria-label="Casos rápidos">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={presetId === p.id}
                onClick={() => {
                  setPresetId(p.id);
                  setDraft(p.draft);
                }}
                className={"rounded-full border-2 px-3 py-1 text-sm font-semibold " + (presetId === p.id ? "border-indigo-800 bg-indigo-800 text-white" : "border-slate-400 bg-white text-slate-800 hover:bg-slate-100")}
              >
                {presetId === p.id ? "● " : "○ "}
                {p.title}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={presetId === "custom"}
              onClick={() => {
                setPresetId("custom");
                setDraft(EMPTY);
              }}
              className={"rounded-full border-2 px-3 py-1 text-sm font-semibold " + (presetId === "custom" ? "border-indigo-800 bg-indigo-800 text-white" : "border-slate-400 bg-white text-slate-800 hover:bg-slate-100")}
            >
              ✎ Paciente nuevo
            </button>
          </div>
          <form
            className="relative z-10 grid min-w-0 gap-3 sm:grid-cols-2"
            onSubmit={(ev) => {
              ev.preventDefault();
              startCase();
            }}
          >
            <label className="flex min-w-0 flex-col gap-1 text-sm font-semibold text-slate-900">
              Nombre
              <input value={draft.childName} onChange={(ev) => setDraft({ ...draft, childName: ev.target.value })} maxLength={80} className="w-full min-w-0 rounded-lg border-2 border-slate-300 p-2 font-normal" />
            </label>
            <div className="flex min-w-0 gap-2">
              <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-semibold text-slate-900">
                Edad
                <input inputMode="decimal" value={draft.age} onChange={(ev) => setDraft({ ...draft, age: ev.target.value })} className="w-full min-w-0 rounded-lg border-2 border-slate-300 p-2 font-normal" />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-sm font-semibold text-slate-900">
                Unidad
                <select value={draft.ageUnit} onChange={(ev) => setDraft({ ...draft, ageUnit: ev.target.value as BaseDraft["ageUnit"] })} className="w-full min-w-0 rounded-lg border-2 border-slate-300 p-2 font-normal">
                  <option value="meses">meses</option>
                  <option value="años">años</option>
                </select>
              </label>
              <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-semibold text-slate-900">
                Peso (kg)
                <input inputMode="decimal" value={draft.weightKg} onChange={(ev) => setDraft({ ...draft, weightKg: ev.target.value })} className="w-full min-w-0 rounded-lg border-2 border-slate-300 p-2 font-normal" />
              </label>
            </div>
            <label className="flex min-w-0 flex-col gap-1 text-sm font-semibold text-slate-900">
              Antecedentes (separados por coma)
              <input value={draft.conditions} onChange={(ev) => setDraft({ ...draft, conditions: ev.target.value })} placeholder="Sin antecedentes" className="w-full min-w-0 rounded-lg border-2 border-slate-300 p-2 font-normal" />
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-sm font-semibold text-slate-900">
              Alergias (separadas por coma)
              <input value={draft.allergies} onChange={(ev) => setDraft({ ...draft, allergies: ev.target.value })} placeholder="Escribí «ninguna» o la lista" className="w-full min-w-0 rounded-lg border-2 border-slate-300 p-2 font-normal" />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
              <p className="text-xs text-slate-600">Casos sintéticos para la demo. La edad y el peso definen qué reglas aplican y las dosis por peso.</p>
              <button type="submit" className="relative z-10 min-h-11 rounded-lg border-2 border-indigo-800 bg-indigo-800 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-900">
                Empezar consulta →
              </button>
            </div>
          </form>
        </section>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <section aria-label="Lo que ve la familia" className="flex min-w-0 flex-col gap-3">
            {session.state.base && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
                <b className="text-slate-900">{session.state.base.childName}</b>
                <span>{session.state.base.ageMonths} meses</span>
                <span>{String(session.state.base.weightKg).replace(".", ",")} kg</span>
                <span>Alergias: {session.state.base.allergies.length ? session.state.base.allergies.join(", ") : "ninguna conocida"}</span>
                <span>Antecedentes: {session.state.base.conditions.length ? session.state.base.conditions.join(", ") : "sin antecedentes"}</span>
              </div>
            )}

            {!consulted && (
              <form
                className="flex flex-col gap-2 rounded-xl border-2 border-indigo-800 bg-white p-4"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  const t = consultText.trim();
                  if (!t || busy) return;
                  lastMove.current = "Relato inicial";
                  addBank(extractBankAnswersFromText(t));
                  void runTurn(extractFactsEs(t), { kind: "text", title: "Consulta: «" + (t.length > 60 ? t.slice(0, 59) + "…" : t) + "»" }, { kind: "text", text: t });
                }}
              >
                <label htmlFor="consulta" className="text-lg font-bold text-slate-900">
                  2 · ¿Qué consulta tenés?
                </label>
                <textarea
                  id="consulta"
                  value={consultText}
                  onChange={(ev) => setConsultText(ev.target.value)}
                  readOnly={busy}
                  rows={3}
                  maxLength={2000}
                  placeholder="Contalo con tus palabras: ej. tiene 38,5 desde ayer y tose mucho"
                  className="rounded-lg border-2 border-slate-300 p-2 text-sm focus:border-indigo-700 focus:outline-none"
                />
                <div className="flex flex-wrap gap-1.5" aria-label="Sugerencias">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} type="button" disabled={busy} onClick={() => setConsultText(s)} className="rounded-full border border-slate-400 bg-slate-50 px-2 py-0.5 text-xs text-slate-800 hover:bg-slate-100">
                      {s}
                    </button>
                  ))}
                </div>
                <button type="submit" disabled={busy || !consultText.trim()} className="self-end rounded-lg border-2 border-indigo-800 bg-indigo-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                  {busy ? "Analizando con el motor + LLM…" : "Enviar consulta →"}
                </button>
              </form>
            )}

            {consulted && !stop && bankQ && (
              <>
                <p className="text-sm font-bold text-slate-900">3 · Pregunta de Jev (diagnóstica)</p>
                <JevGenerativeQuestion
                  q={bankQ}
                  ageMonths={session.state.base?.ageMonths ?? 0}
                  step={jev?.bankQuestionsAnswered ? jev.bankQuestionsAnswered + 1 : 1}
                  busy={busy}
                  onAnswer={(a: JevAnswer) => {
                    lastMove.current = bankQ.short + "? " + (a === "yes" ? "sí" : a === "no" ? "no" : "no sé");
                    addBank([{ questionId: bankQ.id, answer: a, source: "pregunta" }]);
                  }}
                />
              </>
            )}

            {consulted && !stop && question && (
              <>
                <p className="text-sm font-bold text-slate-900">3 · Preguntas del motor (paso {Math.max(1, logs.length - 1)})</p>
                <QuestionCard
                  q={question}
                  busy={busy}
                  onAnswer={(drafts, title, wire) => void runTurn(drafts, { kind: "answer", title }, wire ?? widgetTurnInput(drafts))}
                  onSkip={(q) => void runTurn([], { kind: "skip", title: q.label + ": No sé" }, q.slot === "age_months" ? null : { kind: "unsure", slot: q.slot }, [...session.skipped, q.slot])}
                />
                <form
                  className="flex gap-2"
                  onSubmit={(ev) => {
                    ev.preventDefault();
                    const t = freeText.trim();
                    if (!t || busy) return;
                    setFreeText("");
                    addBank(extractBankAnswersFromText(t));
                    const ctx = contextualAnswer(question, t);
                    if (ctx) {
                      void runTurn([ctx], { kind: "answer", title: question.label + ": " + t }, widgetTurnInput([ctx]));
                      return;
                    }
                    void runTurn(extractFactsEs(t), { kind: "text", title: "Relato: «" + (t.length > 60 ? t.slice(0, 59) + "…" : t) + "»" }, { kind: "text", text: t });
                  }}
                >
                  <input
                    value={freeText}
                    onChange={(ev) => setFreeText(ev.target.value)}
                    maxLength={2000}
                    aria-label="Responder con tus palabras"
                    placeholder="…o respondé con tus palabras"
                    className="min-w-0 flex-1 rounded-lg border-2 border-slate-300 p-2 text-sm"
                  />
                  <button type="submit" disabled={busy || !freeText.trim()} className="rounded-lg border-2 border-slate-700 px-3 text-sm font-semibold disabled:opacity-50">
                    Enviar
                  </button>
                </form>
              </>
            )}

            {stop?.kind === "tripped" && (
              <section role="alert" className="flex flex-col gap-2 rounded-xl border-4 border-orange-700 bg-orange-50 p-4 text-orange-950">
                <p className="text-lg font-bold"><span aria-hidden="true">⚠ </span>Esto es una urgencia</p>
                <p className="text-base font-bold">{URGENT_GUIDANCE}</p>
                <p className="text-sm">No esperes ninguna respuesta para salir. (Demo: en esta versión no se envía ningún aviso automático.)</p>
              </section>
            )}
            {stop && stop.kind !== "tripped" && !signature && (
              <section role="status" className="flex flex-col gap-1 rounded-xl border-2 border-blue-800 bg-blue-50 p-4 text-blue-950">
                <p className="text-base font-bold"><span aria-hidden="true">✓ </span>{stop.kind === "ready" ? "¡Listo! Con esto alcanza: tu caso queda listo para que lo revise Pablo." : "Tu caso queda para que lo revise Pablo personalmente."} <span className="font-normal">(Demo: Pablo lo ve en el panel de la derecha.)</span></p>
                <p className="text-sm">Si mientras tanto aparece algún signo de alarma (le cuesta respirar, está muy dormido, se pone azul), andá a la guardia.</p>
              </section>
            )}
            {signature && verified && plan && treatment && (
              <section role="status" aria-label="Plan de Pablo" className="flex flex-col gap-2 rounded-xl border-4 border-blue-800 bg-white p-4 text-sm text-slate-900">
                <p className="text-lg font-bold text-blue-950"><span aria-hidden="true">✉ </span>Pablo te envió el plan</p>
                <p><b>Qué tiene, según Pablo:</b> {verified.differentials.find((d) => d.id === selectedDx)?.label}</p>
                <p><b>Tratamiento:</b> {treatment.label}</p>
                {treatment.drugs.length > 0 && (
                  <ul className="list-disc pl-5">
                    {treatment.drugs.map((drug) => {
                      const r = verified.dosing.find((x) => x.drug === drug)?.result;
                      return r && r.ok ? <li key={drug}><b>{r.name}</b>: {String(r.doseMg).replace(".", ",")} mg cada {r.everyHours} h (máximo {r.dosesPerDay} veces por día)</li> : null;
                    })}
                  </ul>
                )}
                <ul className="list-disc pl-5">
                  {[...plan.specificCare, ...treatment.homeCare.filter((h) => !plan.specificCare.includes(h))].map((h) => <li key={h}>{h}</li>)}
                </ul>
                <p><b>Control:</b> {followUp}</p>
                <p className="font-bold text-orange-950"><span aria-hidden="true">⚠ </span>Volvé a la guardia ya si: {treatment.returnPrecautions.join(" · ").toLowerCase()}.</p>
                <p className="text-xs text-slate-600">Este plan no reemplaza la consulta presencial con un profesional.</p>
              </section>
            )}
          </section>
          <section aria-label={showDoctor ? "Vista del médico" : "Jev en vivo"} className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-2 lg:max-h-[calc(100vh-1rem)] lg:overflow-y-auto">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900">{showDoctor ? "👩‍⚕️ Lo que ve Pablo (médico)" : "🧠 Jev en vivo"}</h2>
              <div className="flex gap-2">
                {stop && (
                  <button type="button" onClick={() => setRightTab(showDoctor ? "graph" : "doctor")} className="min-h-11 rounded-lg border-2 border-slate-600 px-3 text-sm font-semibold text-slate-900 hover:bg-slate-100">
                    {showDoctor ? "◎ Ver grafo" : "👩‍⚕️ Volver a vista médico"}
                  </button>
                )}
                <button type="button" onClick={() => setPanelOpen((o) => !o)} aria-expanded={panelOpen} className="min-h-11 rounded-lg border-2 border-slate-600 px-3 text-sm font-semibold text-slate-900 lg:hidden">
                  {panelOpen ? "▲ Ocultar panel" : "▼ Mostrar panel"}
                </button>
              </div>
            </div>
            <div className={(panelOpen ? "flex" : "hidden") + " min-w-0 flex-col gap-3 lg:flex"}>
              {showDoctor ? (
                <>
            {stop && (
              <section
                role="status"
                className={"flex flex-col gap-1 rounded-xl border-4 p-4 " + (stop.kind === "tripped" ? "border-orange-700 bg-orange-50 text-orange-950" : stop.kind === "ready" ? "border-blue-800 bg-blue-50 text-blue-950" : "border-slate-700 bg-slate-100 text-slate-900")}
              >
                <p className="text-lg font-bold">
                  <span aria-hidden="true">{stop.kind === "tripped" ? "⚠ " : stop.kind === "ready" ? "✓ " : "☰ "}</span>
                  {stop.kind === "ready" && jev?.action === "stop" ? "Jev decide: CORTAR y pasarle todo al LLM" : stop.title}
                </p>
                <ul className="list-disc pl-5 text-sm">
                  {stop.kind === "ready" && jev?.action === "stop" && <li className="font-semibold">{jev.reason}</li>}
                  {stop.bullets.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
                {stop.kind === "tripped" && <p className="mt-1 font-bold">{URGENT_GUIDANCE}</p>}
                {stop.kind === "ready" && !session.online && <p className="mt-1 text-sm font-semibold">El caso siguió en modo local (fallback): tocá «Nuevo caso» para consultarlo Online con el LLM.</p>}
              </section>
            )}

            {stop?.kind === "ready" && session.online && (
              <section aria-label="Diagnóstico con LLM" className="flex flex-col gap-3 rounded-xl border-2 border-indigo-800 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-bold text-slate-900">4 · Diagnósticos posibles</h2>
                  {proposal && (
                    <span className={"rounded-full border-2 px-2 py-0.5 text-xs font-semibold " + (proposal.mode === "llm" ? "border-indigo-800 bg-indigo-50 text-indigo-950" : "border-amber-700 bg-amber-50 text-amber-950")}>
                      {proposal.mode === "llm"
                        ? "🤖 LLM real · " + (proposal.proposal.model ?? "").replace("gateway:", "") + " vía Vercel AI Gateway"
                        : (proposal.modelError ? "⚙ El LLM no respondió a tiempo" : "⚙ LLM no disponible") + ": ranking de Jev sin LLM (modo offline determinístico)"}
                      {dx.kind === "ok" ? " · " + (dx.ms / 1000).toFixed(1).replace(".", ",") + " s" : ""}
                    </span>
                  )}
                </div>
                {dx.kind === "loading" && (
                  <p role="status" className="text-sm font-semibold text-indigo-950">
                    <span aria-hidden="true">⏳ </span>Analizando el caso con el LLM… (solo recibe hechos verificados por el motor)
                  </p>
                )}
                {dx.kind === "error" && (
                  <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border-2 border-orange-700 bg-orange-50 p-2 text-sm text-orange-950">
                    <span>⚠ No se pudo generar el diagnóstico: {dx.reason}</span>
                    <button type="button" onClick={() => void runDiagnosis()} className="rounded-lg border-2 border-orange-800 px-2 py-1 font-semibold">
                      Reintentar
                    </button>
                  </div>
                )}
                {dx.kind === "idle" && (
                  <button type="button" onClick={() => void runDiagnosis()} className="self-start rounded-lg border-2 border-indigo-800 bg-indigo-800 px-4 py-2 text-sm font-bold text-white">
                    Generar diagnóstico con LLM →
                  </button>
                )}
                {proposal && (
                  <>
                    <p className="text-xs text-slate-600">5 · Pablo: tocá el diagnóstico que elegís y aparece su tratamiento.</p>
                    <div className="flex flex-col gap-2" role="radiogroup" aria-label="Diagnósticos posibles">
                      {proposal.proposal.differentials.map((d) => {
                        const lv = d.level ? LEVEL_META[d.level] : null;
                        const on = selectedDx === d.id;
                        return (
                          <button
                            key={d.id}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            disabled={!!signature || signing}
                            onClick={() => pickDx(d.id)}
                            className={"flex flex-col gap-1 rounded-xl border-2 p-3 text-left text-sm transition-colors " + (on ? "border-indigo-800 bg-indigo-50 ring-2 ring-indigo-800" : "border-slate-300 bg-white hover:border-indigo-700")}
                          >
                            <span className="flex flex-wrap items-center gap-2">
                              <span aria-hidden="true" className="font-bold">{on ? "●" : "○"}</span>
                              <b className="text-slate-900">
                                #{d.rank} {d.label}
                              </b>
                              {(() => {
                                const pj = verified?.jev?.posterior.find((x) => x.id === d.id)?.probability;
                                return pj === undefined ? null : <span className="rounded-full border-2 border-slate-700 px-2 py-0.5 text-xs font-bold text-slate-900">Jev: {Math.round(pj * 100)} %</span>;
                              })()}
                              {lv ? (
                                <span className={"rounded-full border px-2 py-0.5 text-xs font-semibold " + lv.cls}>
                                  <span aria-hidden="true">{lv.icon} </span>
                                  {lv.text}
                                </span>
                              ) : (
                                <span className="rounded-full border border-slate-400 px-2 py-0.5 text-xs text-slate-700">Orden #{d.rank} (sin probabilidad calibrada)</span>
                              )}
                              {d.mustNotMiss && <span className="rounded-full border border-orange-700 bg-orange-50 px-2 py-0.5 text-xs font-semibold text-orange-950">⚑ No hay que perderlo</span>}
                            </span>
                            <span className="text-slate-700">{d.reasoning}</span>
                            {(d.supportingSlots.length > 0 || d.againstSlots.length > 0) && (
                              <span className="text-xs text-slate-600">
                                {d.supportingSlots.length > 0 && <>＋ A favor: {d.supportingSlots.map(slotLabel).join(", ")} </>}
                                {d.againstSlots.length > 0 && <>－ En contra: {d.againstSlots.map(slotLabel).join(", ")}</>}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                    {verified && (verified.ruleOut ?? []).length > 0 && (
                      <p className="rounded-lg border-2 border-orange-700 bg-orange-50 p-2 text-sm text-orange-950">
                        <b>⚑ A descartar (no hay que perderlo):</b> {verified.ruleOut.map((r) => r.label).join(" · ")}. Quedó fuera del top 3, pero Pablo lo tiene que descartar en el control.
                      </p>
                    )}
                    {verified?.jev && jev && (
                      <p className="text-xs text-slate-600">
                        {verified.jev.jevHash === jev.jevHash ? "✓ Paridad Jev: el servidor recalculó la misma probabilidad por diagnóstico" : "⚠ Paridad Jev: el servidor calculó otra probabilidad"}
                        {verified.mode === "llm" ? " · el LLM recibió las respuestas y la probabilidad de Jev como evidencia." : ""}
                      </p>
                    )}
                  </>
                )}
              </section>
            )}

            {proposal && plan && treatment && (
              <section aria-label="Tratamiento" className="flex flex-col gap-3 rounded-xl border-2 border-blue-800 bg-white p-4 text-sm">
                <h2 className="text-lg font-bold text-slate-900">6 · Tratamiento para {proposal.proposal.differentials.find((d) => d.id === selectedDx)?.label}</h2>
                <label className="flex flex-col gap-1 font-semibold text-slate-900">
                  Plan (ajustable por Pablo)
                  <select value={treatment.id} disabled={!!signature || signing} onChange={(ev) => setSelectedTx(ev.target.value)} className="w-full min-w-0 rounded-lg border-2 border-slate-300 p-2 font-normal">
                    {proposal.proposal.treatments.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.id === plan.treatmentId ? "★ " : ""}
                        {t.label}
                        {t.id === plan.treatmentId ? " (sugerido para este diagnóstico)" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                {treatment.drugs.length > 0 && (
                  <div>
                    <p className="font-bold text-slate-900">💊 Medicación (dosis por peso: {String(session.state.base?.weightKg ?? "").replace(".", ",")} kg, cálculo determinístico)</p>
                    <ul className="list-disc pl-5 text-slate-800">
                      {treatment.drugs.map((drug) => {
                        const r = proposal.proposal.dosing.find((x) => x.drug === drug)?.result;
                        if (!r) return null;
                        return r.ok ? (
                          <li key={drug}>
                            <b>{r.name}</b>: {String(r.doseMg).replace(".", ",")} mg por toma cada {r.everyHours} h · máximo {r.dosesPerDay} tomas y {String(r.dailyTotalMg).replace(".", ",")} mg por día.
                          </li>
                        ) : (
                          <li key={drug}>
                            <b>⊘ {drug}</b>: bloqueado — {r.explanation}
                          </li>
                        );
                      })}
                    </ul>
                    <p className="text-xs text-slate-600">Asume que no recibió dosis en las últimas 24 h: Pablo lo confirma.</p>
                  </div>
                )}
                <div>
                  <p className="font-bold text-slate-900">🏠 Indicaciones</p>
                  <ul className="list-disc pl-5 text-slate-800">
                    {[...plan.specificCare, ...treatment.homeCare.filter((h) => !plan.specificCare.includes(h))].map((h) => (
                      <li key={h}>{h}</li>
                    ))}
                  </ul>
                </div>
                {plan.studies.length > 0 && (
                  <p className="text-slate-800">
                    <b>🔎 Estudios / examen:</b> {plan.studies.join(" · ")}
                  </p>
                )}
                <p className="text-slate-800">
                  <b>📅 Seguimiento:</b> {followUp}
                </p>
                <div>
                  <p className="font-bold text-orange-950">⚠ Volver a la guardia ya si:</p>
                  <ul className="list-disc pl-5 text-slate-800">
                    {treatment.returnPrecautions.map((h) => (
                      <li key={h}>{h}</li>
                    ))}
                  </ul>
                </div>
                <p className="text-xs text-slate-600">{proposal.proposal.disclaimer}</p>
                {!signature ? (
                  <button type="button" onClick={() => void send()} disabled={signing} className="rounded-xl border-2 border-blue-900 bg-blue-900 px-4 py-3 text-base font-bold text-white hover:bg-blue-950 disabled:opacity-60">
                    {signing ? "Firmando y sellando…" : "✍ Enviar tratamiento (firma de " + DOCTOR + ")"}
                  </button>
                ) : (
                  <div role="status" className="flex flex-col gap-1 rounded-xl border-4 border-blue-800 bg-blue-50 p-3 text-blue-950">
                    <p className="text-base font-bold">✓ Tratamiento firmado y sellado por {signature.clinicianName} · listo para enviar a la familia</p>
                    <p className="text-xs">Demo: el plan queda firmado y auditable; en esta versión no se envía a ningún canal externo.</p>
                    <p>
                      {fmtTime(signature.signedAt)} · cadena verificada en el server · {signature.clinicianAuth === "bearer" ? "credencial del pediatra" : "modo demo (sin credencial)"}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <HashPill label="signatureHash" hash={signature.signatureHash} />
                      <HashPill label="traceHash" hash={signature.headHash} />
                      <HashPill label="proposalHash" hash={signature.proposalHash} />
                    </div>
                  </div>
                )}
              </section>
            )}

                </>
              ) : (
                <>
                  {jev && <JevGraph jev={jev} prev={jevPrev} />}
                  {jev && consulted && <JevDecideCard jev={jev} />}
                  {jevHistory.length > 0 && <JevEvolution history={jevHistory} />}
            {!consulted && logs[0] && <ExplanationCard log={logs[0]} title="Con solo el caso base, el motor ya podó:" />}
            {consulted && lastLog && <ExplanationCard log={lastLog} title={"Qué pasó en este paso: " + lastLog.title} />}

                  <details className="rounded-xl border border-slate-300 bg-white p-3 text-sm">
                    <summary className="min-h-11 cursor-pointer py-2 font-bold text-slate-900">Detalles técnicos (grafo del protocolo, hashes, auditoría)</summary>
                    <div className="mt-2 flex flex-col gap-2">
                      <div className="flex flex-wrap gap-2 text-xs">
                        <HashPill label="traceHash" hash={session.state.headHash} />
                        {jev && <span className="rounded-full border border-slate-400 px-2 py-0.5 font-mono">jevHash {jev.jevHash.slice(0, 12)}</span>}
                      </div>
                      <GraphPanel session={session} nextSlot={stop ? null : question?.slot ?? null} renderer={renderer} onRenderer={setRenderer} crypto={crypto} onlinePending={!session.online && !session.onlineLost} />
            {logs.length > 2 && (
              <details className="rounded-xl border border-slate-300 bg-white p-3 text-sm">
                <summary className="cursor-pointer font-bold text-slate-900">Historial paso a paso ({logs.length - 1} turnos)</summary>
                <div className="mt-2 flex flex-col gap-2">
                  {logs.slice(1, -1).map((l) => (
                    <ExplanationCard key={l.seq} log={l} title={"Paso " + l.seq + ": " + l.title} />
                  ))}
                </div>
              </details>
            )}
            {consulted && (
              <p className="text-xs text-slate-600">
                Hechos del caso: {e?.normalizedFacts.map((f) => slotLabel(f.slot) + " = " + fmtFact(f.slot, f.value)).join(" · ") || "ninguno todavía"}
              </p>
            )}
                    </div>
                  </details>
                </>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

