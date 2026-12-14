"use client";
import { ByokField } from "@/components/byok/ByokField";
import { getByokKey, onByokChange } from "@/components/byok/byok-client";

import { useEffect, useMemo, useState } from "react";
import { jevQuestion, URGENT_GUIDANCE, type BankQuestion, type JevAnswer } from "@upa/triage-core";
import { DEMO_CASES, birthDateFor, type DemoCase } from "@/components/triage/demo-cases";
import { JevGenerativeQuestion } from "@/components/triage/JevGenerativeQuestion";
import { QuestionCard } from "@/components/triage/QuestionCard";
import { HashPill } from "@/components/triage/status-ui";
import { diagnoseOnline, signOnline, type OnlineLink } from "@/components/triage/session";
import type { DiagnoseResponse, SignResponse } from "@/lib/triage/orchestrator";
import type { PatientBaseInput, TurnInputRequest } from "@/lib/triage/schemas";
import type { ObservationDraft } from "@/components/triage/extract-es";
import type { PipelineEvent, PipelineStage } from "@/lib/pipeline/events";
import type { PipelineRunResult } from "@/lib/pipeline/server";

/**
 * /pipeline: las tres técnicas del pitch conectadas en un solo flujo.
 * 1 · Graph (protocolo determinístico) → 2 · Jev (inferencia bayesiana) → 3 · LLM (preguntas nuevas, simulado si el LLM está apagado).
 * El servidor re-ejecuta todo en cada paso (/api/pipeline/run) y devuelve la cadena de auditoría con la etapa de cada turno.
 */

const STAGES: readonly { id: PipelineStage; icon: string; title: string; body: string }[] = [
  { id: "graph", icon: "🌳", title: "1 · Graph", body: "Protocolo del médico: preguntas fijas y veto de urgencias por reglas." },
  { id: "jev", icon: "🧠", title: "2 · Jev", body: "Elige la siguiente pregunta por inferencia bayesiana (ganancia de información)." },
  { id: "llm", icon: "💬", title: "3 · LLM", body: "Cuando no quedan preguntas del protocolo ni de Jev, hace preguntas nuevas y da el diagnóstico." },
];

const STAGE_LABEL: Record<PipelineStage | "base", string> = { base: "◌ Base", graph: "🌳 Graph", jev: "🧠 Jev", llm: "💬 LLM" };

const CASES: readonly DemoCase[] = DEMO_CASES.filter((c) => c.id !== "clean");

const EXTRA_CASES = [
  { id: "rn21d", title: "Recién nacido · 21 días", childName: "Bauti", ageMonths: 0.7, weightKg: 3.6, consultText: "Está muy dormido y le tomé 38,1 de fiebre" },
] as const;

type Run = PipelineRunResult;

interface Consultation { readonly consultationId: string; readonly startedAt: string }

function newConsultation(): Consultation {
  const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now()) + "-" + Math.random().toString(36).slice(2);
  return { consultationId: id, startedAt: new Date().toISOString() };
}

async function postRun(patientBase: PatientBaseInput, events: readonly PipelineEvent[], consultation: Consultation | null): Promise<{ ok: true; data: Run } | { ok: false; reason: string }> {
  try {
    const res = await fetch("/api/pipeline/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ patientBase, events, ...(consultation ?? {}) }) });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json) return { ok: false, reason: json?.error?.message ?? "No se pudo correr el pipeline (HTTP " + res.status + ")." };
    return { ok: true, data: json as Run };
  } catch {
    return { ok: false, reason: "Sin conexión con el servidor." };
  }
}

function StageBar({ run }: { run: Run | null }) {
  const order: PipelineStage[] = ["graph", "jev", "llm"];
  const idx = run ? order.indexOf(run.stage) : -1;
  const finished = !!run && run.status !== "asking";
  return (
    <ol aria-label="Etapas del pipeline" className="grid gap-2 sm:grid-cols-3">
      {STAGES.map((s, i) => {
        const state = !run ? "todo" : i < idx || (finished && i <= idx) ? "done" : i === idx ? "current" : "todo";
        const stateText = state === "done" ? "completa" : state === "current" ? "etapa actual" : "pendiente";
        return (
          <li
            key={s.id}
            aria-current={state === "current" ? "step" : undefined}
            data-stage={s.id}
            data-state={state}
            className={
              "flex min-w-0 flex-col gap-1 rounded-xl border-2 p-3 " +
              (state === "current" ? "border-indigo-800 bg-indigo-800 text-white" : state === "done" ? "border-blue-800 bg-blue-50 text-blue-950" : "border-slate-300 bg-white text-slate-600")
            }
          >
            <span className="flex items-center gap-2 font-bold">
              <span aria-hidden="true">{s.icon}</span>
              {s.title}
              <span className="ml-auto text-xs font-semibold">
                <span aria-hidden="true">{state === "done" ? "✓ " : state === "current" ? "● " : "○ "}</span>
                {stateText}
              </span>
            </span>
            <span className="text-xs">{s.body}</span>
          </li>
        );
      })}
    </ol>
  );
}

function LlmAnswer({ text, busy, onAnswer }: { text: string; busy: boolean; onAnswer: (answer: JevAnswer, reply: string) => void }) {
  const [free, setFree] = useState("");
  const btn = "rounded-lg border-2 px-3 py-1.5 text-sm font-semibold disabled:opacity-50";
  return (
    <section aria-label="Pregunta del LLM" className="flex flex-col gap-2 rounded-xl border-2 border-indigo-800 bg-white p-4">
      <p className="text-lg font-bold text-slate-900">{text}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => onAnswer("yes", "sí")} className={btn + " border-indigo-800 bg-indigo-800 text-white"}>Sí</button>
        <button type="button" disabled={busy} onClick={() => onAnswer("no", "no")} className={btn + " border-slate-500 bg-white text-slate-900"}>No</button>
        <button type="button" disabled={busy} onClick={() => onAnswer("unsure", "no sé")} className={btn + " border-slate-500 bg-white text-slate-900"}>No sé</button>
      </div>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const t = free.trim();
          if (!t || busy) return;
          setFree("");
          onAnswer("unsure", t);
        }}
      >
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-semibold text-slate-700">
          O respondé con tus palabras (el veto de urgencias revisa lo que escribís)
          <input value={free} onChange={(e) => setFree(e.target.value)} maxLength={300} className="w-full min-w-0 rounded-lg border-2 border-slate-300 p-2 text-sm font-normal" />
        </label>
        <button type="submit" disabled={busy || !free.trim()} className={btn + " self-end border-indigo-800 bg-white text-indigo-900"}>Enviar</button>
      </form>
    </section>
  );
}

export function PipelineDemo() {
  const [caseId, setCaseId] = useState<string>(CASES[0]?.id ?? "tos2a");
  const [run, setRun] = useState<Run | null>(null);
  const [byok, setByok] = useState(false);
  useEffect(() => {
    const sync = () => setByok(!!getByokKey());
    sync();
    return onByokChange(sync);
  }, []);
  const [events, setEvents] = useState<PipelineEvent[]>([]);
  const [base, setBase] = useState<PatientBaseInput | null>(null);
  const [consultation, setConsultation] = useState<Consultation | null>(null);
  const [relato, setRelato] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dx, setDx] = useState<DiagnoseResponse | null>(null);
  const [dxError, setDxError] = useState<string | null>(null);
  const [selectedDx, setSelectedDx] = useState<string | null>(null);
  const [signature, setSignature] = useState<SignResponse | null>(null);

  const chosen = useMemo(() => {
    const extra = EXTRA_CASES.find((c) => c.id === caseId);
    if (extra) return extra;
    const c = CASES.find((x) => x.id === caseId) ?? CASES[0]!;
    return { id: c.id, title: c.title, childName: c.childName, ageMonths: c.ageMonths, weightKg: c.weightKg, consultText: c.consultText };
  }, [caseId]);

  const start = async () => {
    setBusy(true);
    setError(null);
    setDx(null);
    setDxError(null);
    setSignature(null);
    setSelectedDx(null);
    const pb: PatientBaseInput = { childName: chosen.childName, birthDate: birthDateFor(Math.floor(chosen.ageMonths), Date.now()), weightKg: chosen.weightKg, conditions: [], allergies: [] };
    setBase(pb);
    setEvents([]);
    setRelato(chosen.consultText);
    const cons = newConsultation();
    setConsultation(cons);
    const r = await postRun(pb, [], cons);
    if (r.ok) setRun(r.data);
    else setError(r.reason);
    setBusy(false);
  };

  const send = async (ev: PipelineEvent) => {
    if (!base || busy) return;
    setBusy(true);
    setError(null);
    const next = [...events, ev];
    const r = await postRun(base, next, consultation);
    if (r.ok) {
      setEvents(next);
      setRun(r.data);
    } else setError(r.reason);
    setBusy(false);
  };

  const link: OnlineLink | null = run
    ? { caseId: run.caseId, revision: run.revision, auditTrail: run.auditTrail, headHash: run.headHash, headSeal: run.headSeal, sealMode: run.sealMode }
    : null;

  useEffect(() => {
    if (!run || run.status !== "ready" || !link || dx || dxError) return;
    let alive = true;
    void diagnoseOnline(link, [...run.bankAnswers]).then((res) => {
      if (!alive) return;
      if (res.ok) setDx(res.data);
      else setDxError(res.message ? res.reason + " · " + res.message : res.reason);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run?.status, run?.revision]);

  const sign = async () => {
    if (!link || !dx || !selectedDx || signature) return;
    const plan = dx.proposal.plans.find((p) => p.diagnosisId === selectedDx);
    if (!plan) return;
    setBusy(true);
    const res = await signOnline(link, dx, { selectedDiagnosisId: selectedDx, selectedTreatmentId: plan.treatmentId, clinicianName: "Dr. Pablo Alfaro" });
    if (res.ok) setSignature(res.data);
    else setError("No se pudo firmar: " + res.reason + (res.message ? " · " + res.message : ""));
    setBusy(false);
  };

  const q = run?.question ?? null;
  const llmSimulated = run?.llmMode === "mock";

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-6 sm:px-6">
      <header className="flex flex-col gap-2">
        <p className="text-sm font-semibold text-slate-600"><a href="/" className="underline">Upa Harness</a> · pipeline conectado</p>
        <h1 className="text-2xl font-bold text-slate-900 sm:text-3xl">Graph → Jev → LLM, en un solo flujo</h1>
        <p className="max-w-3xl text-slate-700">
          Primero pregunta el protocolo del médico (Graph). Cuando no le quedan preguntas, Jev elige las siguientes por inferencia bayesiana.
          Recién después, el LLM hace preguntas nuevas hasta que corta y da el diagnóstico. El veto de urgencias por reglas se revisa en cada turno y ninguna etapa lo puede anular.
        </p>
      </header>

      <ByokField />

      <StageBar run={run} />

      {run && (
        <p role="status" className="w-fit rounded-full border-2 border-slate-600 bg-white px-3 py-1 text-sm font-semibold text-slate-900">
          {llmSimulated ? "⚙ Etapa LLM: modo simulado (sin key)" : byok ? "🔑 Etapa LLM: LLM real con tu key" : "🤖 Etapa LLM: LLM real"}
        </p>
      )}

      {run && run.notes.length > 0 && (
        <p role="status" className="rounded-lg border-2 border-slate-600 bg-slate-50 p-2 text-sm font-semibold text-slate-900">⚙ {run.notes.join(" ")}</p>
      )}

      {error && <p role="alert" className="rounded-lg border-2 border-orange-700 bg-orange-50 p-2 text-sm font-semibold text-orange-950">⚠ {error}</p>}

      {!run ? (
        <section aria-labelledby="caso-title" className="flex flex-col gap-3 rounded-xl border-2 border-indigo-800 bg-white p-4">
          <h2 id="caso-title" className="text-lg font-bold text-slate-900">Elegí un caso simulado</h2>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Casos simulados">
            {[...CASES.map((c) => ({ id: c.id as string, title: c.title })), ...EXTRA_CASES.map((c) => ({ id: c.id as string, title: c.title }))].map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={caseId === c.id}
                onClick={() => setCaseId(c.id)}
                className={"rounded-full border-2 px-3 py-1 text-sm font-semibold " + (caseId === c.id ? "border-indigo-800 bg-indigo-800 text-white" : "border-slate-400 bg-white text-slate-800")}
              >
                {caseId === c.id ? "● " : "○ "}
                {c.title}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => void start()} disabled={busy} className="w-fit rounded-lg border-2 border-indigo-800 bg-indigo-800 px-4 py-2 font-semibold text-white disabled:opacity-50">
            ▶ Empezar pipeline
          </button>
        </section>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-3">
            {run.status === "asking" && q && !q.slot && q.questionId === null && q.stage === "graph" && (
              <form
                className="flex flex-col gap-2 rounded-xl border-2 border-indigo-800 bg-white p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (relato.trim()) void send({ kind: "graph", turnInput: { kind: "text", text: relato.trim() } });
                }}
              >
                <label className="flex flex-col gap-1 font-semibold text-slate-900">
                  <span><span aria-hidden="true">🌳 </span>Etapa 1 · Contanos qué le pasa</span>
                  <textarea value={relato} onChange={(e) => setRelato(e.target.value)} rows={3} maxLength={1000} className="w-full min-w-0 rounded-lg border-2 border-slate-300 p-2 font-normal" />
                </label>
                <button type="submit" disabled={busy || !relato.trim()} className="w-fit rounded-lg border-2 border-indigo-800 bg-indigo-800 px-4 py-2 font-semibold text-white disabled:opacity-50">Enviar relato</button>
              </form>
            )}

            {run.status === "asking" && q?.slot && q.spec && (
              <div className="flex flex-col gap-1">
                <p className="text-sm font-bold text-slate-900"><span aria-hidden="true">{q.stage === "graph" ? "🌳" : "🧠"} </span>Etapa {q.stage === "graph" ? "1 · Graph" : "2 · Jev"} · pregunta del protocolo</p>
                <QuestionCard
                  q={q.spec}
                  busy={busy}
                  onAnswer={(drafts: ObservationDraft[], _title: string, wire?: TurnInputRequest) => {
                    const d = drafts[0];
                    const input: TurnInputRequest | null = wire ?? (d && d.slot !== "age_months" ? { kind: "widget", slot: d.slot, value: d.value } : null);
                    if (input) void send({ kind: "graph", turnInput: input });
                  }}
                  onSkip={(spec) => void send({ kind: "graph_skip", slot: spec.slot })}
                />
              </div>
            )}

            {run.status === "asking" && q?.stage === "jev" && !q.slot && q.questionId && jevQuestion(q.questionId) && (
              <div className="flex flex-col gap-1">
                <p className="text-sm font-bold text-slate-900">
                  <span aria-hidden="true">🧠 </span>Etapa 2 · Jev elige esta pregunta{typeof q.bits === "number" ? " · " + q.bits.toFixed(2).replace(".", ",") + " bits" : ""}
                </p>
                <JevGenerativeQuestion
                  q={jevQuestion(q.questionId) as BankQuestion}
                  ageMonths={26}
                  step={run.bankAnswers.length + 1}
                  busy={busy}
                  onAnswer={(a: JevAnswer) => void send({ kind: "jev", questionId: q.questionId!, answer: a })}
                />
              </div>
            )}

            {run.status === "asking" && q?.stage === "llm" && q.questionId && (
              <div className="flex flex-col gap-1">
                <p className="text-sm font-bold text-slate-900">
                  <span aria-hidden="true">💬 </span>Etapa 3 · {q.source === "llm" ? "Pregunta nueva del LLM" : "Pregunta nueva (modo simulado)"} · {run.llmTurns + 1} de hasta {run.llmMaxTurns}
                </p>
                <LlmAnswer text={q.text} busy={busy} onAnswer={(answer, text) => void send({ kind: "llm", questionId: q.questionId!, text, answer, source: q.source ?? "mock", questionText: q.text, ...(q.questionSeal ? { questionSeal: q.questionSeal } : {}) })} />
              </div>
            )}

            {run.status === "urgent" && (
              <section role="alert" className="rounded-xl border-4 border-orange-700 bg-orange-50 p-4 text-orange-950">
                <p className="text-lg font-bold"><span aria-hidden="true">⚠ </span>Urgencia: el veto por reglas cortó el pipeline en la etapa {STAGE_LABEL[run.stage]}</p>
                <p className="text-sm">Reglas disparadas: {run.evaluation.triggeredRuleIds.join(", ")}. {URGENT_GUIDANCE}</p>
              </section>
            )}

            {run.status === "manual_review" && (
              <section className="rounded-xl border-2 border-slate-600 bg-white p-4">
                <p className="font-bold text-slate-900"><span aria-hidden="true">👤 </span>Revisión manual del pediatra</p>
                <p className="text-sm text-slate-700">Faltan datos obligatorios o de seguridad: el caso no pasa a diagnóstico automático.</p>
              </section>
            )}

            {run.status === "ready" && (
              <section aria-labelledby="dx-title" className="flex flex-col gap-2 rounded-xl border-2 border-indigo-800 bg-white p-4">
                <h2 id="dx-title" className="text-lg font-bold text-slate-900"><span aria-hidden="true">🩺 </span>Diagnóstico propuesto · vista médico</h2>
                {dxError && <p role="alert" className="text-sm font-semibold text-orange-900">⚠ {dxError}</p>}
                {!dx && !dxError && <p className="text-sm text-slate-600">Armando la propuesta…</p>}
                {dx && (
                  <>
                    <p className="w-fit rounded-full border-2 border-slate-500 px-2 py-0.5 text-xs font-semibold text-slate-800">
                      {dx.mode === "llm" ? "🤖 Diagnóstico con LLM real" : "⚙ Diagnóstico simulado: ranking determinístico de Jev (LLM desactivado)"}
                    </p>
                    <ul className="flex flex-col gap-2">
                      {dx.proposal.differentials.map((d) => (
                        <li key={d.id}>
                          <button
                            type="button"
                            aria-pressed={selectedDx === d.id}
                            disabled={!!signature}
                            onClick={() => setSelectedDx(d.id)}
                            className={"w-full rounded-lg border-2 p-2 text-left text-sm " + (selectedDx === d.id ? "border-indigo-800 bg-indigo-50" : "border-slate-300 bg-white")}
                          >
                            <span aria-hidden="true">{selectedDx === d.id ? "● " : "○ "}</span>
                            <b>{d.rank}. {d.label}</b>
                            <span className="block text-slate-700">{d.reasoning}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    {!signature ? (
                      <button type="button" onClick={() => void sign()} disabled={!selectedDx || busy} className="w-fit rounded-lg border-2 border-indigo-800 bg-indigo-800 px-4 py-2 font-semibold text-white disabled:opacity-50">
                        ✎ Firmar como Dr. Pablo Alfaro
                      </button>
                    ) : (
                      <div className="flex flex-col gap-1 rounded-lg border-2 border-blue-800 bg-blue-50 p-3 text-sm text-blue-950">
                        <p className="font-bold"><span aria-hidden="true">✓ </span>Firmado y sellado (HMAC) por {signature.clinicianName}</p>
                        <HashPill label="signatureHash" hash={signature.signatureHash} />
                        <HashPill label="traceHash" hash={signature.headHash} />
                        <HashPill label="proposalHash" hash={signature.proposalHash} />
                      </div>
                    )}
                  </>
                )}
              </section>
            )}

            <button
              type="button"
              onClick={() => {
                setRun(null);
                setEvents([]);
                setDx(null);
                setDxError(null);
                setSignature(null);
              }}
              className="w-fit rounded-lg border-2 border-slate-500 px-3 py-1 text-sm font-semibold text-slate-900"
            >
              ↺ Nuevo caso
            </button>
          </div>

          <aside aria-label="Auditoría del pipeline" className="flex min-w-0 flex-col gap-2 rounded-xl border-2 border-slate-400 bg-white p-4">
            <h2 className="font-bold text-slate-900"><span aria-hidden="true">🔗 </span>Cadena de auditoría SHA-256</h2>
            <p role="status" className="w-fit rounded-full border-2 border-slate-600 px-2 py-0.5 text-xs font-semibold text-slate-900">
              {run.chain.ok ? "✓ Cadena íntegra" : "⚠ Cadena rota"} · {run.chain.turns} turnos
            </p>
            <ol className="flex flex-col gap-1 text-xs">
              {run.audit.map((a) => (
                <li key={a.seq} className="flex min-w-0 flex-wrap items-center gap-2 rounded border border-slate-200 px-2 py-1">
                  <span className="font-mono">{a.seq}</span>
                  <span className="rounded-full border border-slate-400 px-1.5 font-semibold">{STAGE_LABEL[a.stage]}</span>
                  <span className="min-w-0 break-all font-mono text-slate-700">{a.turnId}</span>
                  {a.status === "tripped" && <span className="font-bold text-orange-900"><span aria-hidden="true">⚠ </span>urgencia</span>}
                  <span className="ml-auto font-mono text-slate-500">{a.traceHash.slice(0, 10)}…</span>
                </li>
              ))}
            </ol>
            <p className="text-xs text-slate-600">Cada turno guarda qué etapa lo preguntó dentro de su identificador, que entra al hash: cambiar la etapa rompe la cadena.</p>
            {run.jev.posterior.length > 0 && (
              <div className="text-xs text-slate-700">
                <p className="font-bold text-slate-900"><span aria-hidden="true">🧠 </span>Posterior de Jev</p>
                <ul>{run.jev.posterior.slice(0, 3).map((p) => <li key={p.id}>{p.label}: {Math.round(p.probability * 100)} %</li>)}</ul>
              </div>
            )}
          </aside>
        </div>
      )}
      <p className="text-xs text-slate-600">Casos simulados. No es un dispositivo médico y no reemplaza la consulta con un profesional.</p>
    </main>
  );
}
