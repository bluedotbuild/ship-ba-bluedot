/**
 * @upa/triage-core — motor determinístico de triage pediátrico de Upa (Ship BA 2026).
 * "La IA pregunta. El protocolo decide. El pediatra firma."
 * 100 % isomórfico: sin crypto/fs de Node ni APIs exclusivas del server.
 */
export * from "./types";
export { sha256Hex, utf8Encode } from "./sha256";
export { canonicalJson } from "./canonical";
export { nowMs } from "./clock";
export { evalCondition, slotsInCondition, describeSlotCondition } from "./conditions";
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
} from "./protocol";
export { consolidateObservations, baseAgeObservation } from "./consolidate";
export { evaluateTriage, evaluateWithCounterfactuals } from "./engine";
export { computeDecisionHash, decisionHashPayload, type DecisionHashInput } from "./hash";
export { mergeRuleAndModelFacts, type FactConflict, type MergeResult } from "./merge";
export { PEDIATRIC_REPLAY_CASES, generatePediatricReplayCases, type ReplayCase, type ReplayCategory } from "./replay/cases";
export { runProtocolReplay, type ReplayOutcome, type ReplaySummary, type ReplayChange, type ReplayResult } from "./replay/run";
