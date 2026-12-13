import type { Branch, FactSlotId } from "@upa/contracts";
import { canonicalJson } from "./canonical";
import { sha256Hex } from "./sha256";

export const DECISION_SCHEMA_VERSION = 2 as const;
/** Entra al hash: si cambia la lógica del motor, cambia el hash aunque los hechos sean idénticos. */
export const ENGINE_VERSION = "@upa/triage-core@0.2.0";

export type DecisionStatus = "collecting" | "confirming" | "tripped" | "ready";

export interface DecisionFact {
  readonly slot: FactSlotId;
  readonly value: number | boolean;
}

/**
 * Payload semántico completo de una decisión. Dos decisiones distintas (ej. collecting vs confirming) jamás
 * comparten payload. Excluye timestamps, proveedor, latencias, ids, confianza y prosa: nube y browser offline
 * sobre los mismos hechos producen el mismo SHA-256 bit a bit.
 */
export interface DecisionPayloadV2 {
  readonly schemaVersion: typeof DECISION_SCHEMA_VERSION;
  readonly engineVersion: string;
  /** SHA-256 del protocolo completo (slots, reglas, umbrales, citas), no solo id@version. */
  readonly protocolSha256: string;
  readonly confidenceThreshold: number;
  readonly screenSlots: readonly FactSlotId[];
  readonly status: DecisionStatus;
  readonly branch: Branch | null;
  readonly normalizedFacts: readonly DecisionFact[];
  readonly pendingFacts: readonly DecisionFact[];
  readonly conflictSlots: readonly FactSlotId[];
  readonly missingRequired: readonly FactSlotId[];
  readonly flippableSlots: readonly FactSlotId[];
  readonly triggeredRuleIds: readonly string[];
  readonly potentialRuleId: string | null;
  /** Completeness.isComplete (flippable vacío && requeridos llenos). */
  readonly isComplete: boolean;
  readonly isTerminal: boolean;
  readonly canProceedToDiagnosis: boolean;
  /** Presupuesto de turnos agotado sin cierre → revisión manual. */
  readonly needsManualReview: boolean;
}

const HEX64 = /^[0-9a-f]{64}$/;

function sortedUnique<T extends string>(values: readonly T[], field: string): T[] {
  const out = [...values].sort();
  for (let i = 1; i < out.length; i++) {
    if (out[i] === out[i - 1]) throw new Error("DecisionPayloadV2: valor repetido en " + field + ": " + out[i]);
  }
  return out;
}

function sortedFacts(facts: readonly DecisionFact[], field: string): DecisionFact[] {
  const out = facts.map((f) => ({ slot: f.slot, value: f.value })).sort((a, b) => (a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : 0));
  for (let i = 1; i < out.length; i++) {
    if (out[i]!.slot === out[i - 1]!.slot) throw new Error("DecisionPayloadV2: slot repetido en " + field + ": " + out[i]!.slot);
  }
  return out;
}

/** Copia canónica: arrays ordenados y sin duplicados, solo los campos del schema. Tira Error si está mal formado. */
export function canonicalDecisionPayload(p: DecisionPayloadV2): DecisionPayloadV2 {
  if (p.schemaVersion !== DECISION_SCHEMA_VERSION) throw new Error("DecisionPayloadV2: schemaVersion debe ser 2");
  if (!HEX64.test(p.protocolSha256)) throw new Error("DecisionPayloadV2: protocolSha256 debe ser SHA-256 hex");
  if (!Number.isFinite(p.confidenceThreshold) || p.confidenceThreshold < 0 || p.confidenceThreshold > 1) {
    throw new Error("DecisionPayloadV2: confidenceThreshold fuera de 0..1");
  }
  return {
    schemaVersion: DECISION_SCHEMA_VERSION,
    engineVersion: p.engineVersion,
    protocolSha256: p.protocolSha256,
    confidenceThreshold: p.confidenceThreshold,
    screenSlots: sortedUnique(p.screenSlots, "screenSlots"),
    status: p.status,
    branch: p.branch,
    normalizedFacts: sortedFacts(p.normalizedFacts, "normalizedFacts"),
    pendingFacts: sortedFacts(p.pendingFacts, "pendingFacts"),
    conflictSlots: sortedUnique(p.conflictSlots, "conflictSlots"),
    missingRequired: sortedUnique(p.missingRequired, "missingRequired"),
    flippableSlots: sortedUnique(p.flippableSlots, "flippableSlots"),
    triggeredRuleIds: sortedUnique(p.triggeredRuleIds, "triggeredRuleIds"),
    potentialRuleId: p.potentialRuleId,
    isComplete: p.isComplete,
    isTerminal: p.isTerminal,
    canProceedToDiagnosis: p.canProceedToDiagnosis,
    needsManualReview: p.needsManualReview,
  };
}

/** String canónico exacto que se hashea (para mostrarlo en pantalla o auditarlo). */
export function decisionHashPayload(payload: DecisionPayloadV2): string {
  return canonicalJson(canonicalDecisionPayload(payload));
}

/** SHA-256 bit a bit del DecisionPayloadV2 canónico. */
export function computeDecisionHash(payload: DecisionPayloadV2): string {
  return sha256Hex(decisionHashPayload(payload));
}
