import type { DecisionPayloadV2 } from "./hash";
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
  /** Bradipnea / apnea a cualquier edad: <= este valor (rpm, inclusivo). FR = 0 nunca completa un caso como normal. */
  readonly bradypneaRpm: number;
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

export type SlotResolutionStatus = "accepted" | "pending_confirmation" | "conflict" | "missing";

/**
 * - same_turn_conflict: dos extractores dieron valores distintos en el mismo turno → confirmación obligatoria.
 * - model_downgrade_blocked: el modelo (o un conflicto) intentó apagar una alerta ya disparada → la alerta se mantiene.
 */
export type SlotConflictKind = "same_turn_conflict" | "model_downgrade_blocked";

export interface SlotConflict {
  readonly slot: FactSlotId;
  readonly kind: SlotConflictKind;
  /** Ordenados. */
  readonly observationIds: readonly string[];
  /** Valores en disputa, ordenados. */
  readonly values: readonly (number | boolean)[];
  /** Valor que el motor sostiene mientras tanto (el más peligroso o la alerta vigente). */
  readonly heldValue: number | boolean;
  readonly explanation: string;
}

export interface SlotResolution {
  readonly slot: FactSlotId;
  readonly status: SlotResolutionStatus;
  /** Observación vigente (aceptada, pendiente o la sostenida en conflicto). */
  readonly winner: SlotObservation | null;
  /** Resto de observaciones válidas del slot (perdieron por recencia, duplicados o veto). Ordenadas. */
  readonly supersededIds: readonly string[];
  /** Observaciones con tipo inválido o de slots que el protocolo no define. */
  readonly rejectedIds: readonly string[];
}

export type TriageStatus = TriageVerdict["status"];

/**
 * Estado contrafactual de un slot faltante:
 * - decisive: con un valor adverso, este dato solo alcanza para disparar una regla.
 * - conditional: puede disparar una regla, pero solo junto con otros datos que también faltan (alsoNeeds).
 * - pruned: ningún valor de este dato puede contribuir a ninguna regla con los datos actuales.
 * - not_asked: «No interrogado» (señal de reporte espontáneo no pedida, o el breaker ya disparó). Nunca «descartado».
 * - required_missing: obligatorio por protocolo; no voltea la rama pero sin él no hay cierre.
 */
export type CounterfactualState = "decisive" | "conditional" | "pruned" | "not_asked" | "required_missing";

export type NotAskedReason = "not_screened" | "breaker_tripped";

export interface SlotCounterfactual {
  readonly slot: FactSlotId;
  readonly state: CounterfactualState;
  readonly required: boolean;
  /** Regla de mayor prioridad que este dato puede activar (decisive / conditional / not_asked por not_screened). */
  readonly ruleId: string | null;
  readonly ruleIds: readonly string[];
  readonly notAskedReason: NotAskedReason | null;
  /** Valor adverso concreto que dispara la regla (ej. true, 60). */
  readonly adverseValue: number | boolean | null;
  /** Condición sobre el slot, ej. "respiratory_rate ≥ 60". */
  readonly condition: string | null;
  /** Otros datos faltantes que la regla necesita (solo conditional). */
  readonly alsoNeeds: readonly FactSlotId[];
  readonly priority: number | null;
  readonly explanation: string;
}

export interface FlippableSlotInsight extends SlotCounterfactual {
  readonly state: "decisive" | "conditional";
  readonly ruleId: string;
  readonly toBranch: "B_URGENT";
  readonly priority: number;
  readonly adverseValue: number | boolean;
  readonly condition: string;
}

export interface PrunedSlotInsight extends SlotCounterfactual {
  readonly state: "pruned";
}

export interface NotAskedSlotInsight extends SlotCounterfactual {
  readonly state: "not_asked";
  readonly notAskedReason: NotAskedReason;
}

export type GraphStatus =
  | "triggered"
  | "evaluated_clear"
  | "decisive"
  | "conditional"
  | "pruned"
  | "not_asked"
  | "required_missing"
  | "pending_confirmation"
  | "open";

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
  /** Datos sin aceptar que esperan confirmación (confianza baja o conflicto), ordenados por slot. */
  readonly pendingFacts: readonly NormalizedFact[];
  /** Mismas observaciones de entrada con accepted recalculado por el motor. */
  readonly observations: readonly SlotObservation[];
  readonly resolutions: readonly SlotResolution[];
  readonly conflicts: readonly SlotConflict[];
  readonly missingRequired: readonly FactSlotId[];
  /** En orden de prioridad clínica. */
  readonly flippableSlotIds: readonly FactSlotId[];
  /** El interrogatorio terminó: tripped (urgencia) o ready. */
  readonly isTerminal: boolean;
  /**
   * ÚNICO permiso para pedir diagnóstico al LLM:
   * status === "ready" && branch === "C_READY_FOR_DX" && completeness.isComplete && conflicts.length === 0.
   */
  readonly canProceedToDiagnosis: boolean;
  /** Se agotó el presupuesto de turnos sin cierre → revisión manual de Pablo. */
  readonly needsManualReview: boolean;
  /** Completeness del contrato (isComplete = flippable vacío && requeridos llenos). */
  readonly completeness: Completeness;
  readonly decisionPayload: DecisionPayloadV2;
  readonly decisionHash: string;
}

export interface CounterfactualEvaluation extends TriageEvaluation {
  /** Un registro por slot faltante o pendiente, en el orden del protocolo. */
  readonly counterfactuals: readonly SlotCounterfactual[];
  /** decisive + conditional y rastreados, en orden de prioridad. */
  readonly flippableSlots: readonly FlippableSlotInsight[];
  readonly prunedSlots: readonly PrunedSlotInsight[];
  /** «No interrogados»: posibles señales que no se preguntaron. Nunca se presentan como descartadas. */
  readonly notAskedSlots: readonly NotAskedSlotInsight[];
  readonly decisionGraph: DecisionGraph;
  /** Tiempo real de evaluación completa (consolidación + reglas + contrafactuales + grafo + hash). */
  readonly evaluationMs: number;
}
