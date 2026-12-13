"use client";

import { useState } from "react";
import { PEDIATRIC_PROTOCOL, URGENT_GUIDANCE } from "@upa/triage-core";
import { extractFactsEs, type ObservationDraft } from "./extract-es";
import { QuestionCard, type AnswerHandlers } from "./QuestionCard";
import type { QuestionSpec } from "./question-spec";
import { MAX_TEXT_CHARS } from "@/lib/triage/schemas";
import type { Session } from "./session";

const slotLabel = (id: string) => PEDIATRIC_PROTOCOL.slots.find((s) => s.id === id)?.label ?? id;
const fmt = (v: number | boolean) => (typeof v === "boolean" ? (v ? "Sí" : "No") : String(v).replace(".", ","));

const STATUS_TEXT: Record<string, string> = {
  collecting: "… Recabando",
  confirming: "? Por confirmar",
  tripped: "⚠ Urgencia",
  ready: "✓ Listo",
};

export function ConsultPanel({
  session,
  question,
  busy,
  onText,
  onAnswer,
  onSkip,
  onGoAudit,
}: {
  session: Session;
  question: QuestionSpec | null;
  busy: boolean;
  onText: (text: string, drafts: ObservationDraft[]) => void;
  onAnswer: AnswerHandlers["onAnswer"];
  onSkip: (q: QuestionSpec) => void;
  onGoAudit: () => void;
}) {
  const [text, setText] = useState(session.demo.consultText);
  const e = session.result.evaluation;
  const base = session.state.base;
  const preview = text.trim() ? extractFactsEs(text) : [];
  const rule = e.status === "tripped" ? PEDIATRIC_PROTOCOL.rules.find((r) => r.id === e.triggeredRuleIds[0]) : undefined;
  const locked = e.status === "tripped";

  return (
    <section aria-label="Consulta del padre" className="flex min-w-0 flex-col gap-3">
      {base && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
          <b className="text-slate-900">{base.childName}</b>
          <span>{base.ageMonths} meses</span>
          <span>{String(base.weightKg).replace(".", ",")} kg</span>
          <span>Alergias: {base.allergies.length ? base.allergies.join(", ") : "ninguna conocida"}</span>
          <span>Antecedentes: {base.conditions.length ? base.conditions.join(", ") : "sin antecedentes"}</span>
        </div>
      )}

      {e.status === "tripped" && rule && (
        <div role="alert" className="flex flex-col gap-1 rounded-xl border-4 border-orange-700 bg-orange-50 p-4 text-orange-950">
          <p className="text-lg font-bold">
            <span aria-hidden="true">⚠ </span>Urgencia · Circuit Breaker disparado ({rule.id})
          </p>
          <p className="font-semibold">{rule.reason}</p>
          <p className="text-sm">{URGENT_GUIDANCE}</p>
          <p className="text-xs text-orange-900">Cita: {rule.citation}</p>
          <p className="text-xs text-orange-900">El motor cortó el interrogatorio en el acto: ninguna respuesta posterior puede apagar esta alerta.</p>
        </div>
      )}

      {e.canProceedToDiagnosis && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-4 border-blue-800 bg-blue-50 p-4 text-blue-950">
          <div>
            <p className="text-lg font-bold">
              <span aria-hidden="true">✓ </span>Triage completo · Listo para diagnóstico y firma de Pablo
            </p>
            <p className="text-sm">Ningún dato faltante puede cambiar la rama y los obligatorios están completos (C_READY_FOR_DX).</p>
          </div>
          <button type="button" onClick={onGoAudit} className="rounded-lg border-2 border-blue-900 bg-blue-900 px-3 py-2 text-sm font-bold text-white hover:bg-blue-950">
            Ir a Auditoría y Firma →
          </button>
        </div>
      )}

      {e.status === "confirming" && (
        <div role="status" className="rounded-xl border-2 border-fuchsia-800 bg-fuchsia-50 p-3 text-sm text-fuchsia-950">
          <p className="font-bold">
            <span aria-hidden="true">? </span>Hay datos por confirmar antes de decidir
          </p>
          <ul className="list-disc pl-5">
            {e.conflicts.map((c) => (
              <li key={c.slot + c.kind}>{c.explanation}</li>
            ))}
            {e.pendingFacts.map((f) => (
              <li key={f.slot}>
                {slotLabel(f.slot)}: {fmt(f.value)} (confianza baja)
              </li>
            ))}
          </ul>
        </div>
      )}

      {question && <QuestionCard q={question} onAnswer={onAnswer} onSkip={onSkip} busy={busy} />}
      {e.needsManualReview && !e.isTerminal && (
        <div role="status" className="rounded-xl border-2 border-slate-700 bg-slate-100 p-3 text-sm text-slate-900">
          <span aria-hidden="true">☰ </span>Se agotó el presupuesto de turnos sin cierre: el motor deja de preguntar y el caso pasa a revisión manual de Pablo.
        </div>
      )}
      {!question && !e.isTerminal && !e.needsManualReview && (
        <div className="rounded-xl border-2 border-dashed border-slate-500 bg-white p-3 text-sm text-slate-800">
          <span aria-hidden="true">○ </span>No quedan preguntas automáticas: hay datos que el padre no supo responder ({session.skipped.map(slotLabel).join(", ")}). El caso pasa a revisión manual de Pablo.
        </div>
      )}

      <form
        className="flex flex-col gap-2 rounded-xl border border-slate-300 bg-white p-3"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (!text.trim() || busy || locked) return;
          onText(text.trim(), preview);
          setText("");
        }}
      >
        <label htmlFor="relato" className="text-sm font-semibold text-slate-900">
          Relato libre del padre
        </label>
        <textarea
          id="relato"
          value={text}
          onChange={(ev) => setText(ev.target.value)}
          rows={2}
          maxLength={MAX_TEXT_CHARS}
          disabled={locked}
          placeholder={locked ? "Urgencia disparada: el caso queda cerrado. Usá Reiniciar para empezar otro." : "Ej.: tiene 38,5, respira rápido y no quiere tomar la teta"}
          className="rounded-lg border-2 border-slate-300 p-2 text-sm focus:border-indigo-700 focus:outline-none"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-600" aria-live="polite">
            Extractor determinístico (sin API key):{" "}
            {preview.length ? preview.map((d) => slotLabel(d.slot) + " = " + fmt(d.value)).join(" · ") : "sin hechos detectados todavía"}
          </p>
          <button type="submit" disabled={busy || locked || !text.trim()} className="rounded-lg border-2 border-indigo-800 bg-indigo-800 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">
            Enviar relato →
          </button>
        </div>
      </form>

      <section aria-label="Historial de turnos" className="rounded-xl border border-slate-300 bg-white p-3">
        <h3 className="mb-2 text-sm font-bold text-slate-900">Turnos ({session.log.length})</h3>
        <ol className="flex flex-col gap-1.5">
          {[...session.log].reverse().map((t) => (
            <li key={t.turnId} className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">
                  #{t.seq} · {t.title}
                </span>
                <span className="font-mono text-slate-600">
                  {STATUS_TEXT[t.status]} · {t.evaluationMs.toFixed(2)} ms · {t.traceHash.slice(0, 8)}
                </span>
              </div>
              {t.facts.length > 0 && (
                <p className="text-slate-700">
                  {t.facts.map((f) => slotLabel(f.slot) + " = " + fmt(f.value) + (f.source === "measured_widget" ? " (medido)" : "")).join(" · ")}
                </p>
              )}
            </li>
          ))}
        </ol>
      </section>
    </section>
  );
}
