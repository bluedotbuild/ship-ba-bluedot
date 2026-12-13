import {
  GenerativeWidgetSpecSchema,
  SLOT_VALUE_DOMAINS,
  type FactSlotId,
  type GenerativeWidgetSpec,
  type TutorialStep,
} from "@upa/contracts";
import {
  PEDIATRIC_PROTOCOL,
  canonicalJson,
  sha256Hex,
  type CounterfactualEvaluation,
  type CounterfactualState,
  type SlotCounterfactual,
  type TriageProtocol,
} from "@upa/triage-core";

/**
 * QuestionSpec: el contrato entre el motor (qué preguntar y por qué) y cualquier frontend
 * (@upa/ui-generativa de Fede, o un fallback simple). 100 % determinístico: el LLM nunca elige el slot,
 * el motivo ni el orden; como mucho, la UI generativa puede re-redactar questionText dentro del widget pedido.
 */
export const QUESTION_SPEC_VERSION = 1 as const;

/**
 * Política explícita en 2 fases (+ 2 estados terminales):
 * - SAFETY_GATE (fase 1): mientras haya un dato faltante que pueda voltear a urgencia, un conflicto o un dato crítico
 *   pendiente de confirmar, se pregunta SOLO eso. Descartar urgencias tiene prioridad absoluta.
 * - INFO_GAIN (fase 2): despejadas las red flags, los faltantes se ordenan por ganancia de información clínica
 *   (cuánto separan los diferenciales) hasta completar lo que necesita el pediatra.
 * - TRIPPED: el circuit breaker disparó (urgencia). READY_FOR_DX: el motor habilitó el diagnóstico.
 */
export type TriagePhase = "SAFETY_GATE" | "INFO_GAIN" | "TRIPPED" | "READY_FOR_DX";

type PhaseInput = Pick<CounterfactualEvaluation, "status" | "canProceedToDiagnosis" | "flippableSlots" | "conflicts" | "missingRequired">;

export function triagePhase(e: PhaseInput): TriagePhase {
  if (e.status === "tripped") return "TRIPPED";
  if (e.canProceedToDiagnosis) return "READY_FOR_DX";
  if (e.flippableSlots.length > 0 || e.conflicts.length > 0 || e.status === "confirming") return "SAFETY_GATE";
  if (e.missingRequired.length > 0) return "INFO_GAIN";
  // Sin nada que preguntar ni permiso de diagnóstico (ej. presupuesto agotado): se trata con la cautela de la fase 1.
  return "SAFETY_GATE";
}

/**
 * Ganancia de información clínica por slot (fase 2): cuánto separa los diferenciales del borrador una vez descartadas
 * las urgencias. Tabla fija y versionada con el planner (no la decide el LLM). Mayor = se pregunta antes.
 */
export const INFO_GAIN_WEIGHTS: Partial<Record<FactSlotId, number>> = {
  temperature_c: 5, // febril vs afebril: separa infección viral/bacteriana y habilita antitérmicos
  respiratory_rate: 4, // separa vía aérea alta de baja (bronquiolitis/neumonía)
  intercostal_retractions: 3, // esfuerzo respiratorio: bronquiolitis leve vs moderada
  hours_without_urine: 2, // hidratación: cambia el plan en casa
  age_months: 1, // sale del perfil base
};

export function rankByInformationGain(slots: readonly FactSlotId[]): FactSlotId[] {
  const order = new Map(slots.map((s, i) => [s, i]));
  return [...slots].sort((a, b) => (INFO_GAIN_WEIGHTS[b] ?? 0) - (INFO_GAIN_WEIGHTS[a] ?? 0) || order.get(a)! - order.get(b)!);
}

export type QuestionReason = "confirm_conflict" | "decisive" | "conditional" | "required";

/** Cómo responde el padre: el cuerpo turnInput.kind que espera POST /api/consult. */
export type AnswerChannel = "widget" | "confirm" | "tap_counter";

export interface QuestionOption {
  readonly id: string;
  readonly label: string;
  /** null = "No sé": se responde con turnInput { kind: "unsure", slot } (no aporta evidencia: el slot sigue abierto). */
  readonly value: boolean | null;
}

export interface CounterfactualImpact {
  readonly state: CounterfactualState | "pending_confirmation";
  /** Regla que este dato puede disparar (o que sostiene el conflicto). */
  readonly ruleId: string | null;
  readonly toBranch: "B_URGENT" | null;
  /** Valor adverso que voltea la rama (ej. true, 60). */
  readonly adverseValue: number | boolean | null;
  readonly condition: string | null;
  /** Otros datos faltantes que la regla necesita (solo conditional). */
  readonly alsoNeeds: readonly FactSlotId[];
  /** Valor que el motor sostiene mientras tanto (solo confirm_conflict). */
  readonly heldValue: number | boolean | null;
  readonly explanation: string;
}

export interface QuestionSpec {
  readonly specVersion: typeof QUESTION_SPEC_VERSION;
  /** Fase de la política en la que se hace la pregunta. */
  readonly phase: "SAFETY_GATE" | "INFO_GAIN";
  readonly slot: FactSlotId;
  readonly reason: QuestionReason;
  readonly questionText: string;
  readonly helpText: string;
  readonly widgetKind: GenerativeWidgetSpec["kind"];
  /** Widget completo del catálogo cerrado de contracts (validado con GenerativeWidgetSpecSchema). */
  readonly widget: GenerativeWidgetSpec;
  readonly answerWith: AnswerChannel;
  readonly options?: readonly QuestionOption[];
  readonly unit?: string;
  readonly range?: { readonly min: number; readonly max: number; readonly step: number };
  readonly clinicalRationale: {
    readonly forParent: string;
    readonly forDoctor: string;
    readonly ruleId: string | null;
    readonly citation: string | null;
  };
  readonly counterfactualImpact: CounterfactualImpact;
  /** SHA-256 del spec canónico (sin este campo): misma evaluación → mismo hash. */
  readonly specHash: string;
}

// ───────────────────────── catálogo de presentación por slot ─────────────────────────

const YES_NO_UNSURE: readonly QuestionOption[] = [
  { id: "yes", label: "Sí", value: true },
  { id: "no", label: "No", value: false },
  { id: "unsure", label: "No sé", value: null },
];

const RESPIRATORY_WINDOW_SECONDS = 30;
/** La pregunta sigue la duración real del widget (el protocolo pide 1 minuto a mano; el timer cuenta 30 s y escala). */
const RESPIRATORY_TIMER_QUESTION = "Con el bebé tranquilo, tocá el botón cada vez que respira durante " + RESPIRATORY_WINDOW_SECONDS + " segundos. Upa calcula el resto.";

const RESPIRATORY_STEPS: readonly TutorialStep[] = [
  { title: "Esperá que esté tranquilo", body: "Mejor dormido o en brazos, sin llorar, con el pecho a la vista." },
  { title: "Tocá cada vez que respira", body: "Cada vez que el pecho o la panza sube, tocá el botón. El contador corre solo.", durationSec: 30 },
  { title: "Listo", body: "Upa calcula las respiraciones por minuto; no tenés que hacer cuentas." },
];
const TEMPERATURE_STEPS: readonly TutorialStep[] = [
  { title: "Termómetro en la axila", body: "Secale la axila, poné la punta del termómetro y bajale el brazo pegado al cuerpo." },
  { title: "Esperá el pitido", body: "Si es de mercurio, dejalo 3 minutos. Después anotá lo que marca, con decimales." },
];
const RETRACTION_STEPS: readonly TutorialStep[] = [
  { title: "Desvestilo del pecho", body: "Con el bebé tranquilo y el pecho al aire, mirá cómo respira durante 10 segundos.", durationSec: 10 },
  { title: "Mirá entre las costillas", body: "El tiraje es cuando la piel entre las costillas o arriba del esternón se hunde cada vez que toma aire." },
  { title: "Elegí la imagen que más se parece", body: "Si no estás seguro, elegí «No sé»: Upa lo trata con cautela y se lo avisa al pediatra." },
];

const HELP: Partial<Record<FactSlotId, string>> = {
  temperature_c: "Anotá el número exacto que marcó el termómetro, con decimales (por ejemplo 38,4).",
  respiratory_rate: "Contar las respiraciones es la forma más fiel de saber si está haciendo esfuerzo para respirar.",
  intercostal_retractions: "Mirale el pecho sin ropa: si la piel entre las costillas se hunde al tomar aire, eso es tiraje.",
  hours_without_urine: "Contá desde el último pañal mojado o la última vez que hizo pis.",
  nonblanching_rash: "Apretá un vaso transparente contra las manchitas: si se siguen viendo a través del vidrio, no se borran.",
  cyanosis: "Mirale los labios y la lengua con buena luz.",
  seizure: "Una convulsión puede ser ponerse rígido, sacudirse o quedarse sin responder por unos segundos.",
};

/** Ejemplos visuales pre-aprobados del tiraje (texto siempre visible: deutan-safe, nunca solo color). */
const RETRACTIONS_WIDGET: GenerativeWidgetSpec = {
  kind: "retractions_visual",
  examples: [
    { id: "ret-absent", label: "Sin tiraje: el pecho sube y baja parejo", assetId: "tutorial/retractions-absent", present: false },
    { id: "ret-present", label: "Con tiraje: se le hunden las costillas al respirar", assetId: "tutorial/retractions-present-ribs", present: true },
    { id: "ret-present-sternum", label: "Con tiraje: se le hunde el hueco arriba del esternón", assetId: "tutorial/retractions-present-sternum", present: true },
  ],
  steps: [...RETRACTION_STEPS],
};

function tachypneaThreshold(protocol: TriageProtocol, ageMonths: number | null): number {
  const t = protocol.thresholds;
  if (ageMonths === null || ageMonths < 12) return t.tachypneaUnder12mRpm;
  return ageMonths < 60 ? t.tachypnea12to60mRpm : t.tachypneaFrom60mRpm;
}

interface Presentation {
  readonly widget: GenerativeWidgetSpec;
  readonly answerWith: AnswerChannel;
  readonly options?: readonly QuestionOption[];
  readonly unit?: string;
  readonly range?: { readonly min: number; readonly max: number; readonly step: number };
}

function presentation(slot: FactSlotId, reason: QuestionReason, protocol: TriageProtocol, ageMonths: number | null): Presentation {
  const domain = SLOT_VALUE_DOMAINS[slot];
  if (domain.kind === "boolean") {
    if (slot === "intercostal_retractions" && reason !== "confirm_conflict") return { widget: RETRACTIONS_WIDGET, answerWith: "widget", options: YES_NO_UNSURE };
    return {
      widget: { kind: "choice_chips", multi: false, options: YES_NO_UNSURE.map((o) => (o.value === null ? { id: o.id, label: o.label } : { id: o.id, label: o.label, slotValue: o.value })) },
      answerWith: reason === "confirm_conflict" ? "confirm" : "widget",
      options: YES_NO_UNSURE,
    };
  }
  const answerWith: AnswerChannel = reason === "confirm_conflict" ? "confirm" : "widget";
  switch (slot) {
    case "respiratory_rate":
      if (reason === "confirm_conflict") break;
      return {
        // normalMaxRpm es el máximo NORMAL (inclusivo): el corte de taquipnea del protocolo es ">= umbral".
        widget: { kind: "respiratory_timer", windowSeconds: RESPIRATORY_WINDOW_SECONDS, normalMaxRpm: tachypneaThreshold(protocol, ageMonths) - 1, steps: [...RESPIRATORY_STEPS] },
        answerWith: "tap_counter",
        unit: "rpm",
        range: { min: domain.min, max: domain.max, step: 1 },
      };
    case "temperature_c":
      return {
        widget: reason === "confirm_conflict"
          ? { kind: "number_input", unit: "°C", min: domain.min, max: domain.max, step: 0.1 }
          : { kind: "temperature_guide", method: "axilar", steps: [...TEMPERATURE_STEPS], feverThresholdC: protocol.thresholds.feverThresholdC },
        answerWith,
        unit: "°C",
        range: { min: domain.min, max: domain.max, step: 0.1 },
      };
    case "hours_without_urine":
      return { widget: { kind: "number_input", unit: "h", min: domain.min, max: domain.max, step: 1 }, answerWith, unit: "h", range: { min: domain.min, max: domain.max, step: 1 } };
    default:
      break;
  }
  if (slot === "respiratory_rate") {
    return { widget: { kind: "number_input", unit: "rpm", min: domain.min, max: domain.max, step: 1 }, answerWith, unit: "rpm", range: { min: domain.min, max: domain.max, step: 1 } };
  }
  // age_months: sale del perfil base; si llegara a faltar, texto libre (el contrato no tiene unidad "meses").
  return { widget: { kind: "free_text", placeholder: "Ej.: 8 meses", maxChars: 40 }, answerWith: "widget", unit: domain.unit, range: { min: domain.min, max: domain.max, step: 1 } };
}

// ───────────────────────── selección determinística ─────────────────────────

interface Target {
  readonly slot: FactSlotId;
  readonly reason: QuestionReason;
  readonly impact: CounterfactualImpact;
}

function impactFrom(cf: SlotCounterfactual | undefined, fallback: string): CounterfactualImpact {
  if (!cf) return { state: "required_missing", ruleId: null, toBranch: null, adverseValue: null, condition: null, alsoNeeds: [], heldValue: null, explanation: fallback };
  return {
    state: cf.state,
    ruleId: cf.ruleId,
    toBranch: cf.state === "decisive" || cf.state === "conditional" ? "B_URGENT" : null,
    adverseValue: cf.adverseValue,
    condition: cf.condition,
    alsoNeeds: [...cf.alsoNeeds],
    heldValue: null,
    explanation: cf.explanation,
  };
}

/**
 * Orden fijo: (1) confirmar conflictos y datos críticos de baja confianza, (2) el slot faltante que solo voltea
 * la rama a urgencia (decisive, por prioridad clínica), (3) el que la voltea combinado (conditional), (4) requeridos.
 */
function selectTarget(e: CounterfactualEvaluation): Target | null {
  const conflict = e.conflicts[0];
  if (conflict) {
    return {
      slot: conflict.slot,
      reason: "confirm_conflict",
      impact: {
        state: "pending_confirmation", ruleId: null, toBranch: null, adverseValue: null, condition: null, alsoNeeds: [],
        heldValue: conflict.heldValue, explanation: conflict.explanation,
      },
    };
  }
  const pending = e.pendingFacts[0];
  if (pending) {
    return {
      slot: pending.slot,
      reason: "confirm_conflict",
      impact: {
        state: "pending_confirmation", ruleId: null, toBranch: null, adverseValue: null, condition: null, alsoNeeds: [],
        heldValue: pending.value, explanation: "Dato crítico con confianza baja: el motor no lo acepta hasta que el padre lo confirme.",
      },
    };
  }
  const flippable = e.flippableSlots.find((f) => f.state === "decisive") ?? e.flippableSlots[0];
  if (flippable) return { slot: flippable.slot, reason: flippable.state, impact: impactFrom(flippable, flippable.explanation) };
  const required = rankByInformationGain(e.missingRequired)[0];
  if (required) {
    return { slot: required, reason: "required", impact: impactFrom(e.counterfactuals.find((c) => c.slot === required), "Dato obligatorio del protocolo: sin él no hay cierre.") };
  }
  return null;
}

function forParent(reason: QuestionReason, label: string): string {
  switch (reason) {
    case "confirm_conflict":
      return "Necesitamos confirmar este dato antes de seguir: lo que nos contaste no es del todo claro y es importante.";
    case "decisive":
      return "Esta respuesta, sola, puede cambiar lo que te recomendamos hacer. Por eso te la preguntamos primero.";
    case "conditional":
      return "Esta respuesta, junto con otras, puede cambiar lo que te recomendamos hacer.";
    case "required":
      return "Para que el pediatra pueda revisar el caso necesitamos saber: " + label.toLowerCase() + ".";
  }
}

function questionText(reason: QuestionReason, slotQuestion: string, label: string, held: number | boolean | null): string {
  if (reason !== "confirm_conflict") return slotQuestion;
  if (typeof held === "boolean") return "Queremos estar seguros: " + slotQuestion.charAt(0).toLowerCase() + slotQuestion.slice(1);
  return "Queremos estar seguros del dato de " + label.toLowerCase() + (held !== null ? " (anotamos " + String(held).replace(".", ",") + ")" : "") + ". " + slotQuestion;
}

export interface PlanOptions {
  readonly protocol?: TriageProtocol;
  readonly ageMonths?: number | null;
}

/**
 * Próxima pregunta a partir de una evaluación de reduceTurn. null si no hay nada que preguntar: urgencia disparada,
 * caso listo para el pediatra o presupuesto de turnos agotado (revisión manual).
 */
export function planNextQuestion(evaluation: CounterfactualEvaluation, options: PlanOptions = {}): QuestionSpec | null {
  if (evaluation.status === "tripped" || evaluation.canProceedToDiagnosis || evaluation.needsManualReview) return null;
  const target = selectTarget(evaluation);
  if (!target) return null;
  const protocol = options.protocol ?? PEDIATRIC_PROTOCOL;
  const slotDef = protocol.slots.find((s) => s.id === target.slot);
  if (!slotDef) throw new Error("planNextQuestion: el protocolo no define el slot " + target.slot);
  const rule = target.impact.ruleId ? protocol.rules.find((r) => r.id === target.impact.ruleId) ?? null : null;
  const view = presentation(target.slot, target.reason, protocol, options.ageMonths ?? null);
  const widget = GenerativeWidgetSpecSchema.parse(view.widget);

  const forDoctor =
    target.reason === "confirm_conflict"
      ? "Confirmación obligatoria de " + target.slot + " (valor sostenido: " + String(target.impact.heldValue) + "). " + target.impact.explanation
      : target.reason === "required"
        ? "Slot requerido faltante: " + target.slot + "."
        : "Slot " + target.reason + ": " + target.slot + (target.impact.condition ? " — si " + target.impact.condition : "") +
          " → " + (target.impact.ruleId ?? "?") + " (B_URGENT)" + (target.impact.alsoNeeds.length ? "; también requiere " + target.impact.alsoNeeds.join(", ") : "") + ".";

  const phase = triagePhase(evaluation);
  const body = {
    specVersion: QUESTION_SPEC_VERSION,
    phase: phase === "INFO_GAIN" ? ("INFO_GAIN" as const) : ("SAFETY_GATE" as const),
    slot: target.slot,
    reason: target.reason,
    questionText: view.answerWith === "tap_counter" ? RESPIRATORY_TIMER_QUESTION : questionText(target.reason, slotDef.question, slotDef.label, target.impact.heldValue),
    helpText: HELP[target.slot] ?? "Si no estás seguro, elegí «No sé»: el pediatra lo va a tener en cuenta.",
    widgetKind: widget.kind,
    widget,
    answerWith: view.answerWith,
    ...(view.options ? { options: view.options } : {}),
    ...(view.unit ? { unit: view.unit } : {}),
    ...(view.range ? { range: view.range } : {}),
    clinicalRationale: { forParent: forParent(target.reason, slotDef.label), forDoctor, ruleId: rule?.id ?? null, citation: rule?.citation ?? null },
    counterfactualImpact: target.impact,
  };
  return { ...body, specHash: sha256Hex(canonicalJson(body)) };
}
