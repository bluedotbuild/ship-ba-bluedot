import type { FactSlotId, PatientBase, SlotObservation } from "@upa/contracts";
import { AUDIT_SCHEMA_VERSION, GENESIS_TRACE_HASH, computeInputHash, computeTraceHash, turnInputIssue, type AuditTurn, type AuditTurnInput, type TraceTurnPayload } from "./audit";
import { canonicalJson } from "./canonical";
import { DEFAULT_TURN_BUDGET, evaluateWithCounterfactuals } from "./engine";
import { mergeRuleAndModelFacts, type MergeResult } from "./merge";
import { DEFAULT_CONFIDENCE_THRESHOLD, PEDIATRIC_PROTOCOL, protocolSha256 } from "./protocol";
import type { CounterfactualEvaluation, TriageProtocol } from "./types";

/** Estado serializable y 100 % determinístico de un caso (sin latencias). Inmutable: reduceTurn devuelve uno nuevo. */
export interface CaseState {
  readonly caseId: string;
  readonly protocolSha256: string;
  readonly base: PatientBase | null;
  readonly screenSlots: readonly FactSlotId[];
  readonly confidenceThreshold: number;
  readonly turnBudget: number;
  /** Todas las observaciones selladas, en orden de llegada. */
  readonly observations: readonly SlotObservation[];
  readonly audit: readonly AuditTurn[];
  readonly seq: number;
  readonly headHash: string;
  readonly lastObservedAt: string | null;
}

export interface CreateCaseOptions {
  readonly caseId: string;
  readonly base?: PatientBase | null;
  readonly protocol?: TriageProtocol;
  readonly screenSlots?: readonly FactSlotId[];
  readonly confidenceThreshold?: number;
  readonly turnBudget?: number;
}

export function createCaseState(options: CreateCaseOptions): CaseState {
  if (!options.caseId) throw new Error("caseId requerido");
  const confidenceThreshold = options.confidenceThreshold ?? DEFAULT_CONFIDENCE_THRESHOLD;
  if (!Number.isFinite(confidenceThreshold) || confidenceThreshold < 0 || confidenceThreshold > 1) throw new Error("confidenceThreshold debe estar entre 0 y 1");
  const turnBudget = options.turnBudget ?? DEFAULT_TURN_BUDGET;
  if (!Number.isInteger(turnBudget) || turnBudget < 1) throw new Error("turnBudget debe ser un entero >= 1");
  return {
    caseId: options.caseId,
    protocolSha256: protocolSha256(options.protocol ?? PEDIATRIC_PROTOCOL),
    base: options.base ?? null,
    screenSlots: [...new Set(options.screenSlots ?? [])].sort(),
    confidenceThreshold,
    turnBudget,
    observations: [],
    audit: [],
    seq: 0,
    headHash: GENESIS_TRACE_HASH,
    lastObservedAt: null,
  };
}

export interface TurnInput {
  readonly turnId: string;
  /** Instante del turno asignado por el servidor / orquestador. Lo que diga el LLM se ignora. */
  readonly observedAt: string;
  /** Canal confiable: extractor por reglas, widget de medición, acción del pediatra. */
  readonly ruleFacts?: readonly SlotObservation[];
  /** Canal del modelo: su procedencia se fuerza (extractedBy = modelProvider) y nunca es autoritativo. */
  readonly modelFacts?: readonly SlotObservation[];
  readonly modelProvider?: "frontier" | "local-slm";
  /** Actualiza el perfil base (corrección de edad/peso): la edad nueva entra como evidencia de ESTE turno. */
  readonly base?: PatientBase | null;
  /** Slots de reporte espontáneo que pasan a interrogarse desde este turno (se suman). */
  readonly screenSlots?: readonly FactSlotId[];
  /** Debe ser el mismo protocolo con el que se creó el caso (se verifica por SHA-256). */
  readonly protocol?: TriageProtocol;
  readonly ranOn?: "device" | "server";
  readonly pagerEventId?: string | null;
}

export interface TurnResult {
  readonly state: CaseState;
  /** Incluye latencias medidas (instrumentación); no forma parte del estado ni de los hashes. */
  readonly evaluation: CounterfactualEvaluation;
  readonly audit: AuditTurn;
  readonly merge: MergeResult;
}

const AUTHORITATIVE_SOURCES = new Set<SlotObservation["source"]>(["doctor", "measured_widget", "base_profile"]);

/**
 * Reducer puro e isomórfico de un turno: sellado de evidencia (turnId + observedAt del servidor, procedencia del
 * modelo forzada) → merge reglas + modelo → consolidación → circuit breaker → contrafactuales → DecisionPayloadV2 →
 * traceHash encadenado. El API server (PR #4) y el browser offline (PR #7) corren exactamente esta función.
 */
export function reduceTurn(state: CaseState, input: TurnInput): TurnResult {
  const protocol = input.protocol ?? PEDIATRIC_PROTOCOL;
  const sha = protocolSha256(protocol);
  if (sha !== state.protocolSha256) throw new Error("reduceTurn: el protocolo no coincide con el del caso (" + sha.slice(0, 12) + " ≠ " + state.protocolSha256.slice(0, 12) + ")");
  if (!input.turnId) throw new Error("reduceTurn: turnId requerido");
  if (state.audit.some((t) => t.turnId === input.turnId)) throw new Error("reduceTurn: turnId repetido: " + input.turnId);
  const time = Date.parse(input.observedAt);
  if (Number.isNaN(time)) throw new Error("reduceTurn: observedAt inválido: " + input.observedAt);
  if (state.lastObservedAt !== null && time <= Date.parse(state.lastObservedAt)) {
    throw new Error("reduceTurn: observedAt debe ser estrictamente posterior al turno anterior");
  }

  const rawRule = input.ruleFacts ?? [];
  const rawModel = input.modelFacts ?? [];
  // Mismo universo de ids que el verificador: TODAS las entradas previas (incluidos duplicados del modelo que el merge descarta).
  const ids = new Set(state.audit.flatMap((t) => [...t.input.ruleFacts, ...t.input.modelFacts].map((o) => o.id)));
  for (const f of [...rawRule, ...rawModel]) {
    if (ids.has(f.id)) throw new Error("reduceTurn: id de observación repetido: " + f.id + " (los ids deben ser únicos en el caso)");
    ids.add(f.id);
  }

  if (input.base === null && state.base !== null) throw new Error("reduceTurn: no se puede borrar el perfil base de un caso (reescribiría la evidencia previa)");
  const base = input.base ?? state.base;
  // Cambio de perfil por CONTENIDO (no por identidad en memoria): mismo JSON → mismo resultado.
  const baseChanged = input.base != null && (state.base === null || canonicalJson(input.base) !== canonicalJson(state.base));
  const stamp = { turnId: input.turnId, observedAt: input.observedAt, accepted: false };
  const ruleFacts: SlotObservation[] = rawRule.map((f) => ({ ...f, ...stamp }));
  // Solo un cambio efectivo de edad/nacimiento es evidencia nueva de edad: corregir el peso no re-afirma la edad.
  const ageChanged = input.base != null && (state.base === null || input.base.ageMonths !== state.base.ageMonths || Date.parse(input.base.birthDate) !== Date.parse(state.base.birthDate));
  if (input.base && baseChanged && ageChanged) {
    // Corrección del perfil: la edad nueva es evidencia autoritativa de este turno (no "desde el nacimiento").
    const id = "base:age_months@" + input.turnId;
    if (ids.has(id)) throw new Error("reduceTurn: id reservado en uso: " + id);
    ruleFacts.push({
      id,
      slot: "age_months",
      value: input.base.ageMonths,
      confidence: 1,
      quote: "Perfil base actualizado: " + input.base.ageMonths + " meses",
      source: "base_profile",
      extractedBy: "deterministic",
      ...stamp,
    });
  }
  const provider = input.modelProvider ?? "frontier";
  const modelFacts: SlotObservation[] = rawModel.map((f) => ({
    ...f,
    ...stamp,
    extractedBy: provider,
    source: AUTHORITATIVE_SOURCES.has(f.source) ? "parent_text" : f.source,
  }));
  const merge = mergeRuleAndModelFacts(ruleFacts, modelFacts);

  const screenSlots = [...new Set([...state.screenSlots, ...(input.screenSlots ?? [])])].sort();
  const observations = [...state.observations, ...merge.facts];
  const seq = state.seq + 1;

  const evaluation = evaluateWithCounterfactuals({
    protocol,
    facts: observations,
    base,
    screenSlots,
    confidenceThreshold: state.confidenceThreshold,
    turn: seq,
    turnsUsed: seq,
    turnBudget: state.turnBudget,
    ranOn: input.ranOn,
    pagerEventId: input.pagerEventId,
  });

  const auditInput: AuditTurnInput = {
    ruleFacts,
    modelFacts,
    base,
    screenSlots,
    confidenceThreshold: state.confidenceThreshold,
    turnBudget: state.turnBudget,
  };
  const issue = turnInputIssue(auditInput, input.observedAt);
  if (issue) throw new Error("reduceTurn: " + issue);
  const payload: TraceTurnPayload = {
    schemaVersion: AUDIT_SCHEMA_VERSION,
    caseId: state.caseId,
    seq,
    turnId: input.turnId,
    observedAt: input.observedAt,
    inputHash: computeInputHash(auditInput),
    decisionHash: evaluation.decisionHash,
    ranOn: input.ranOn ?? "server",
    pagerEventId: evaluation.verdict.pagerEventId,
  };
  const audit: AuditTurn = {
    ...payload,
    input: auditInput,
    decision: evaluation.decisionPayload,
    previousHash: state.headHash,
    traceHash: computeTraceHash(state.headHash, payload),
  };

  return {
    state: {
      ...state,
      base,
      screenSlots,
      observations,
      audit: [...state.audit, audit],
      seq,
      headHash: audit.traceHash,
      lastObservedAt: input.observedAt,
    },
    evaluation,
    audit,
    merge,
  };
}
