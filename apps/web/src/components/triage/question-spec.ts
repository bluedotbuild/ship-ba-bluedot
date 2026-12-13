import type { FactSlotId } from "@upa/contracts";
import { PEDIATRIC_PROTOCOL, type CounterfactualEvaluation, type ProtocolSlot } from "@upa/triage-core";

/**
 * Contrato de pregunta que el motor le entrega a la librería de UI generativa (Fede).
 * El MOTOR decide qué slot preguntar y por qué; la UI solo decide cómo pintarlo (widgetHint es una sugerencia
 * del catálogo cerrado, nunca JSX libre).
 */
export type QuestionControl = "yes_no_unsure" | "temperature" | "respiratory_rate_timer" | "retractions_selector" | "number";

export interface QuestionSpec {
  readonly slot: FactSlotId;
  readonly label: string;
  readonly prompt: string;
  readonly control: QuestionControl;
  /** Kind del catálogo de widgets de @upa/ui-generativa que mejor encaja. */
  readonly widgetHint: "yes_no_unsure" | "temp_input" | "rr_timer" | "retractions_visual" | "number_input";
  readonly unit: string | null;
  /** Por qué el motor eligió ESTA pregunta. */
  readonly state: "decisive" | "conditional" | "required_missing";
  readonly ruleId: string | null;
  readonly ruleIds: readonly string[];
  readonly adverseValue: number | boolean | null;
  /** "Si … → Urgencia inmediata (REGLA)". */
  readonly ifAdverse: string;
  readonly why: string;
}

function controlFor(slot: ProtocolSlot): Pick<QuestionSpec, "control" | "widgetHint"> {
  if (slot.id === "temperature_c") return { control: "temperature", widgetHint: "temp_input" };
  if (slot.id === "respiratory_rate") return { control: "respiratory_rate_timer", widgetHint: "rr_timer" };
  if (slot.id === "intercostal_retractions") return { control: "retractions_selector", widgetHint: "retractions_visual" };
  if (slot.kind === "number") return { control: "number", widgetHint: "number_input" };
  return { control: "yes_no_unsure", widgetHint: "yes_no_unsure" };
}

const slotLabel = (id: FactSlotId) => PEDIATRIC_PROTOCOL.slots.find((s) => s.id === id)?.label ?? id;

/**
 * Próxima pregunta = flippableSlots[0] (decisivos/condicionales en orden de prioridad clínica), si no
 * missingRequired[0]. Los slots que el padre contestó «No sé» se saltean (quedan para Pablo).
 */
export function planNextQuestion(evaluation: CounterfactualEvaluation, skipped: readonly FactSlotId[]): QuestionSpec | null {
  if (evaluation.isTerminal || evaluation.needsManualReview) return null;
  const skip = new Set(skipped);
  const flip = evaluation.flippableSlots.find((f) => !skip.has(f.slot));
  return specFor(evaluation, flip?.slot ?? evaluation.missingRequired.find((s) => !skip.has(s)) ?? null);
}

/** Spec de un slot puntual (lo usa Jev cuando la pregunta de más bits es un dato del protocolo, ej. temperatura). */
export function planQuestionForSlot(evaluation: CounterfactualEvaluation, slotId: FactSlotId): QuestionSpec | null {
  if (evaluation.isTerminal || evaluation.needsManualReview) return null;
  return specFor(evaluation, slotId);
}

function specFor(evaluation: CounterfactualEvaluation, slotId: FactSlotId | null): QuestionSpec | null {
  if (!slotId) return null;
  const flip = evaluation.flippableSlots.find((f) => f.slot === slotId);
  const slot = PEDIATRIC_PROTOCOL.slots.find((s) => s.id === slotId);
  if (!slot) return null;
  const base = { slot: slot.id, label: slot.label, prompt: slot.question, unit: slot.unit, ...controlFor(slot) };
  if (flip) {
    const also = flip.alsoNeeds.map(slotLabel).join(", ");
    return {
      ...base,
      state: flip.state,
      ruleId: flip.ruleId,
      ruleIds: flip.ruleIds,
      adverseValue: flip.adverseValue,
      ifAdverse:
        flip.state === "decisive"
          ? "Si " + flip.condition + " → Urgencia inmediata (" + flip.ruleId + ")" + (flip.ruleIds.length > 1 ? "; también puede disparar " + flip.ruleIds.filter((r) => r !== flip.ruleId).join(", ") : "")
          : "Si " + flip.condition + " y además " + also + " → Urgencia (" + flip.ruleId + ")",
      why: flip.explanation,
    };
  }
  return {
    ...base,
    state: "required_missing",
    ruleId: null,
    ruleIds: [],
    adverseValue: null,
    ifAdverse: "Dato obligatorio del protocolo: no cambia la rama, pero sin él no hay cierre.",
    why: "Ningún valor de este dato dispara una regla con lo que ya sabemos, pero el protocolo lo exige para cerrar.",
  };
}
