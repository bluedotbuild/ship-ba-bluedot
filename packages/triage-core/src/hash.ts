import type { Branch, FactSlotId } from "@upa/contracts";
import { canonicalJson } from "./canonical";
import { sha256Hex } from "./sha256";

export interface DecisionHashInput {
  /** "id@version" del protocolo (ver protocolVersionTag). */
  protocolVersion: string;
  normalizedFacts: readonly { slot: FactSlotId; value: number | boolean }[];
  branch: Branch | null;
  triggeredRuleIds: readonly string[];
  isComplete: boolean;
}

/** Payload canónico exacto que se hashea (útil para mostrarlo en pantalla o auditarlo). */
export function decisionHashPayload(input: DecisionHashInput): string {
  const normalizedFacts = input.normalizedFacts
    .map((fact) => ({ slot: fact.slot, value: fact.value }))
    .sort((a, b) => (a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : 0));
  return canonicalJson({
    protocolVersion: input.protocolVersion,
    normalizedFacts,
    branch: input.branch,
    triggeredRuleIds: [...input.triggeredRuleIds].sort(),
    isComplete: input.isComplete,
  });
}

/**
 * SHA-256 bit a bit de { protocolVersion, normalizedFacts, branch, triggeredRuleIds, isComplete }.
 * No incluye confianza, ids, timestamps ni latencia: nube y local sobre los mismos hechos dan el mismo hash.
 */
export function computeDecisionHash(input: DecisionHashInput): string {
  return sha256Hex(decisionHashPayload(input));
}
