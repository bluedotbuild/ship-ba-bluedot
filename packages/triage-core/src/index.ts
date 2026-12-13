/**
 * @upa/triage-core — motor determinístico de triage pediátrico de Upa (Ship BA 2026).
 * "La IA pregunta. El protocolo decide. El pediatra firma."
 * 100 % isomórfico: sin crypto/fs de Node ni APIs exclusivas del server.
 */
export * from "./types";
export { sha256Hex, utf8Encode } from "./sha256";
export { canonicalJson } from "./canonical";
export { nowMs } from "./clock";
export { evalCondition, slotsInCondition, describeSlotCondition, requirementSets, satisfyingValue, type Requirement, type RequirementSet } from "./conditions";
export {
  PROTOCOL_ID,
  PROTOCOL_BASE_VERSION,
  DEFAULT_CONFIDENCE_THRESHOLD,
  DEFAULT_THRESHOLDS,
  URGENT_GUIDANCE,
  PEDIATRIC_PROTOCOL,
  buildPediatricProtocol,
  validateProtocol,
  protocolSha256,
  protocolVersionTag,
  protocolRef,
  deepFreeze,
  isDeepFrozenProtocol,
} from "./protocol";
export { consolidateObservations, baseAgeObservation, isModelObservation, type ConsolidatedFacts } from "./consolidate";
export { evaluateTriage, evaluateWithCounterfactuals, DEFAULT_TURN_BUDGET } from "./engine";
export {
  computeDecisionHash,
  decisionHashPayload,
  canonicalDecisionPayload,
  DECISION_SCHEMA_VERSION,
  ENGINE_VERSION,
  type DecisionPayloadV2,
  type DecisionFact,
  type DecisionStatus,
} from "./hash";
export {
  GENESIS_TRACE_HASH,
  AUDIT_SCHEMA_VERSION,
  computeInputHash,
  computeTraceHash,
  verifyCaseAuditChain,
  ageInMonthsAt,
  turnInputIssue,
  type AuditTurn,
  type AuditTurnInput,
  type TraceTurnPayload,
  type AuditField,
  type AuditVerification,
  type VerifyOptions,
} from "./audit";
export { reduceTurn, createCaseState, type CaseState, type CreateCaseOptions, type TurnInput, type TurnResult } from "./reduce-turn";
export {
  calculatePediatricDose,
  DOSING_CATALOG,
  DOSING_CATALOG_VERSION,
  type DrugId,
  type DrugDosingRule,
  type DoseRequest,
  type DoseResult,
  type DoseBlockReason,
} from "./dosing";
export { mergeRuleAndModelFacts, type FactConflict, type MergeResult } from "./merge";
export { PEDIATRIC_REPLAY_CASES, generatePediatricReplayCases, type ReplayCase, type ReplayCategory } from "./replay/cases";
export { runProtocolReplay, type ReplayOutcome, type ReplaySummary, type ReplayChange, type ReplayResult } from "./replay/run";
export * from "./info-gain";
