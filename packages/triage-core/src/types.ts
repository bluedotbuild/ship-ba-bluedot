import type {
  Branch,
  Completeness,
  FactSlotId,
  FactValue,
  PatientBase,
  SlotObservation,
  TriageVerdict,
} from "@upa/contracts";

/** Tipos de valor que acepta un slot del protocolo. */
export type SlotKind = "number" | "boolean";

/**
 * - required: se pregunta siempre; sin él no hay cierre.
 * - screened: no es obligatorio, pero si falta y puede voltear la rama, se pregunta.
 * - reported: señal de reporte espontáneo (convulsión, cianosis…). No bloquea el cierre
 *   salvo que el padre la mencione (pasa a screened) o el caso la pida en screenSlots.
 */
export type SlotTier = "required" | "screened" | "reported";

export type ComparisonOp = "lt" | "lte" | "gt" | "gte" | "eq";

/** DSL clínico mínimo, serializable y versionado. */
export type Condition =
  | { readonly type: "comparison"; readonly slot: FactSlotId; readonly op: ComparisonOp; readonly value: number | boolean }
  | { readonly type: "age_band"; readonly minMonths: number; readonly maxMonths: number | null }
  | { readonly type: "all"; readonly of: readonly Condition[] }
  | { readonly type: "any"; readonly of: readonly Condition[] };

export interface ProtocolSlot {
  readonly id: FactSlotId;
  readonly kind: SlotKind;
  readonly tier: SlotTier;
  /** Un dato crítico con confianza baja no se acepta: exige confirmación. */
  readonly critical: boolean;
  readonly label: string;
  /** Pregunta abierta en español rioplatense. */
  readonly question: string;
  readonly unit: string | null;
}

export interface ProtocolRule {
  /** Id estable en MAYÚSCULAS (ej. RESP_RETRACTIONS). Entra al hash de decisión. */
  readonly id: string;
  /** 1 = más grave. Ordena el veredicto y los flippableSlots. */
  readonly priority: number;
  readonly branch: "B_URGENT";
  /** Texto de auditoría. Describe el hecho, no es un diagnóstico. */
  readonly reason: string;
  /** Cita clínica de la regla. */
  readonly citation: string;
  readonly when: Condition;
}

/** Umbrales que se pueden cambiar en caliente (Protocol Hot-Swap). */
export interface ProtocolThresholds {
  /** Fiebre en menores de neonatalAgeMonths: >= este valor (°C). */
  readonly feverThresholdC: number;
  /** Edad (meses, exclusivo) para la regla de fiebre del lactante pequeño. */
  readonly neonatalAgeMonths: number;
  /** Taquipnea en < 12 meses (rpm, inclusivo). 60, nunca 50. */
  readonly tachypneaUnder12mRpm: number;
  /** Taquipnea entre 12 y 59 meses (rpm, inclusivo). */
  readonly tachypnea12to60mRpm: number;
  /** Taquipnea desde 60 meses (rpm, inclusivo). */
  readonly tachypneaFrom60mRpm: number;
  /** Horas sin orinar que cuentan como deshidratación severa (inclusivo). */
  readonly anuriaHours: number;
}

export interface TriageProtocol {
  readonly id: string;
  readonly version: string;
  readonly name: string;
  readonly draftPendingClinicalReview: boolean;
  readonly thresholds: ProtocolThresholds;
  /** Orden de pregunta. */
  readonly slots: readonly ProtocolSlot[];
  /** Ordenadas por prioridad (1 primero). */
  readonly rules: readonly ProtocolRule[];
}

export interface TriageInput {
  facts: readonly SlotObservation[];
  /** Si viene, aporta age_months (con la recencia más baja posible). */
  base?: PatientBase | null;
  /** Por defecto PEDIATRIC_PROTOCOL. */
  protocol?: TriageProtocol;
  /** Default 0.75. Con menos confianza un dato crítico no se acepta. */
  confidenceThreshold?: number;
  /** Slots "reported" que este caso pide evaluar (ej. watchSlots del seguimiento). */
  screenSlots?: readonly FactSlotId[];
  turn?: number;
  turnsUsed?: number;
  turnBudget?: number;
  ranOn?: "device" | "server";
  pagerEventId?: string | null;
}

export interface NormalizedFact {
  readonly slot: FactSlotId;
  readonly value: number | boolean;
}

export type SlotResolutionStatus = "accepted" | "pending_confirmation" | "missing";

export interface SlotResolution {
  readonly slot: FactSlotId;
  readonly status: SlotResolutionStatus;
  /** La observación más reciente con tipo válido (aceptada o pendiente). */
  readonly winner: SlotObservation | null;
  /** Observaciones válidas más viejas que perdieron por recencia. */
  readonly supersededIds: readonly string[];
  /** Observaciones con tipo inválido o de slots que el protocolo no define. */
  readonly rejectedIds: readonly string[];
}

export type TriageStatus = TriageVerdict["status"];

export interface FlippableSlotInsight {
  readonly slot: FactSlotId;
  /** Regla de mayor prioridad que este dato puede activar. */
  readonly ruleId: string;
  readonly ruleIds: readonly string[];
  readonly toBranch: "B_URGENT";
  readonly priority: number;
  /** Valor adverso concreto que dispara la regla (ej. true, 60). */
  readonly adverseValue: number | boolean;
  /** Condición sobre el slot, ej. "respiratory_rate ≥ 60". */
  readonly condition: string;
  /** true si con ese valor la regla dispara ya; false si además faltan otros datos. */
  readonly decisive: boolean;
  readonly alsoNeeds: readonly FactSlotId[];
  readonly required: boolean;
  /** Ej. "Si \`intercostal_retractions = true\`, escala a \`B_URGENT\` por regla \`RESP_RETRACTIONS\`". */
  readonly explanation: string;
}

export type PruneReason = "breaker_tripped" | "cannot_flip" | "not_screened";

export interface PrunedSlotInsight {
  readonly slot: FactSlotId;
  readonly reason: PruneReason;
  readonly required: boolean;
  /** Regla que podría activar si se evaluara (solo not_screened). */
  readonly ruleId: string | null;
  readonly explanation: string;
}

export type GraphStatus = "triggered" | "evaluated_clear" | "flippable" | "pruned";

export interface DecisionGraphNode {
  readonly id: string;
  readonly kind: "slot" | "rule" | "verdict";
  readonly label: string;
  readonly status: GraphStatus;
  readonly slot: FactSlotId | null;
  readonly ruleId: string | null;
  readonly value: FactValue | null;
  readonly detail: string | null;
}

export interface DecisionGraphEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly status: GraphStatus;
}

/** Serializable (JSON) y listo para pintar el Split-Screen. */
export interface DecisionGraph {
  readonly protocolVersion: string;
  readonly nodes: readonly DecisionGraphNode[];
  readonly edges: readonly DecisionGraphEdge[];
}

export interface TriageEvaluation {
  readonly verdict: TriageVerdict;
  readonly status: TriageStatus;
  readonly branch: Branch | null;
  readonly triggeredRuleIds: readonly string[];
  readonly normalizedFacts: readonly NormalizedFact[];
  /** Mismas observaciones de entrada con accepted recalculado por el motor. */
  readonly observations: readonly SlotObservation[];
  readonly resolutions: readonly SlotResolution[];
  readonly missingRequired: readonly FactSlotId[];
  readonly flippableSlotIds: readonly FactSlotId[];
  /** tripped, o requeridos completos sin flippableSlots ni confirmaciones pendientes. */
  readonly isComplete: boolean;
  /** Completeness del contrato (isComplete = flippable vacío && requeridos llenos). */
  readonly completeness: Completeness;
  readonly decisionHash: string;
}

export interface CounterfactualEvaluation extends TriageEvaluation {
  readonly flippableSlots: readonly FlippableSlotInsight[];
  readonly prunedSlots: readonly PrunedSlotInsight[];
  readonly decisionGraph: DecisionGraph;
  /** Tiempo real de evaluación completa (consolidación + reglas + contrafactuales + grafo + hash). */
  readonly evaluationMs: number;
}
