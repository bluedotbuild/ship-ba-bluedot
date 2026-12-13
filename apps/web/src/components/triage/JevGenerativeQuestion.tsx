"use client";

import "@upa/ui-generativa/styles.css";
import { Component, useMemo, type ReactNode } from "react";
import { SpecView, buildTemplateSpec, type QuestionNode } from "@upa/ui-generativa/web";
import type { BankQuestion, JevAnswer } from "@upa/triage-core";
import { BankQuestionCard } from "./JevPanel";

/** Si el componente de Fede no puede renderizar el nodo, la demo cae a los botones simples (nunca una pantalla rota). */
class Fallback extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    console.warn("[Jev → UI generativa] uso los botones simples:", e);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Nodo del árbol de @upa/ui-generativa (Fede) para una pregunta del banco de Jev: Sí / No / No sé. */
export function jevNode(q: BankQuestion, ageMonths: number): QuestionNode {
  return {
    node_id: q.id,
    protocol_ref: "jev-policy-v1",
    canonical_text: q.text,
    i18n: { "es-AR": { text: q.text, options: { yes: "Sí", no: "No" } } },
    answer_type: "single_choice",
    options: [{ code: "yes" }, { code: "no" }],
    allow_unsure: true,
    critical: false,
    respondent: "caregiver",
    child_age_months: Math.max(0, Math.floor(ageMonths)),
    help: { rephrase_seed: q.help },
  } as QuestionNode;
}

/** La pregunta que eligió Jev, renderizada con la UI generativa de Fede (plantilla validada, sin LLM). */
export function JevGenerativeQuestion({ q, ageMonths, step, busy, onAnswer }: { q: BankQuestion; ageMonths: number; step: number; busy: boolean; onAnswer: (a: JevAnswer) => void }) {
  const node = useMemo(() => jevNode(q, ageMonths), [q, ageMonths]);
  const spec = useMemo(() => buildTemplateSpec(node, "es-AR", "standard"), [node]);
  const fallback = <BankQuestionCard q={q} busy={busy} onAnswer={onAnswer} />;
  return (
    <Fallback key={q.id} fallback={fallback}>
      <section aria-label="Pregunta de Jev" data-ui="ui-generativa" className="flex flex-col gap-2 rounded-xl border-2 border-indigo-800 bg-white p-4">
        <SpecView
          key={q.id}
          node={node}
          locale="es-AR"
          profile="standard"
          spec={spec}
          progress={{ current: step, total: 8 }}
          disabled={busy}
          onAnswer={(a) => onAnswer(a.code === "yes" ? "yes" : a.code === "no" ? "no" : "unsure")}
        />
        <p className="text-xs text-slate-600">{q.help} · Componente de UI generativa (Fede) elegido por Jev.</p>
      </section>
    </Fallback>
  );
}
