import type { Branch, Completeness, FactSlotId, TriageVerdict } from "@upa/contracts";
import { nowMs, roundMs } from "./clock";
import { candidateValues, describeSlotCondition, evalCondition, slotsInCondition, type FactLookup } from "./conditions";
import { consolidateObservations, type ConsolidatedFacts } from "./consolidate";
import { computeDecisionHash } from "./hash";
import {
  DEFAULT_CONFIDENCE_THRESHOLD,
  PEDIATRIC_PROTOCOL,
  URGENT_GUIDANCE,
  protocolRef,
  protocolVersionTag,
} from "./protocol";
import type {
  CounterfactualEvaluation,
  DecisionGraph,
  DecisionGraphEdge,
  DecisionGraphNode,
  FlippableSlotInsight,
  GraphStatus,
  NormalizedFact,
  ProtocolRule,
  ProtocolSlot,
  PrunedSlotInsight,
  TriageEvaluation,
  TriageInput,
  TriageProtocol,
  TriageStatus,
} from "./types";

interface Analysis {
  protocol: TriageProtocol;
  consolidated: ConsolidatedFacts;
  ruleResults: Map<string, boolean | null>;
  matched: ProtocolRule[];
  status: TriageStatus;
  branch: Branch | null;
  potentialRule: ProtocolRule | null;
  flippable: FlippableSlotInsight[];
  pruned: PrunedSlotInsight[];
  missingRequired: FactSlotId[];
  missingTracked: FactSlotId[];
  normalizedFacts: NormalizedFact[];
  isComplete: boolean;
  decisionHash: string;
}

interface ProtocolIndex {
  rulesBySlot: Map<FactSlotId, ProtocolRule[]>;
  slotsByRule: Map<string, FactSlotId[]>;
}

const indexCache = new WeakMap<TriageProtocol, ProtocolIndex>();

function indexOf(protocol: TriageProtocol): ProtocolIndex {
  let index = indexCache.get(protocol);
  if (index) return index;
  const rulesBySlot = new Map<FactSlotId, ProtocolRule[]>();
  const slotsByRule = new Map<string, FactSlotId[]>();
  for (const rule of protocol.rules) {
    const slots = slotsInCondition(rule.when);
    slotsByRule.set(rule.id, slots);
    for (const slot of slots) {
      const list = rulesBySlot.get(slot) ?? [];
      list.push(rule);
      rulesBySlot.set(slot, list);
    }
  }
  index = { rulesBySlot, slotsByRule };
  indexCache.set(protocol, index);
  return index;
}

const tick = (v: unknown) => "\u0060" + String(v) + "\u0060";

function formatValue(v: number | boolean): string {
  return typeof v === "boolean" ? String(v) : String(v);
}

function analyze(input: TriageInput): Analysis {
  const protocol = input.protocol ?? PEDIATRIC_PROTOCOL;
  const threshold = input.confidenceThreshold ?? DEFAULT_CONFIDENCE_THRESHOLD;
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    throw new Error("confidenceThreshold debe estar entre 0 y 1");
  }
  const { rulesBySlot, slotsByRule } = indexOf(protocol);
  const consolidated = consolidateObservations(protocol, input.facts, { base: input.base, confidenceThreshold: threshold });
  const { accepted, pending } = consolidated;
  const get: FactLookup = (slot) => accepted.get(slot);

  // 1. Circuit breaker: reglas sobre hechos aceptados, en orden de prioridad.
  const ruleResults = new Map<string, boolean | null>();
  const matched: ProtocolRule[] = [];
  for (const rule of protocol.rules) {
    const r = evalCondition(rule.when, get);
    ruleResults.set(rule.id, r);
    if (r === true) matched.push(rule);
  }
  const tripped = matched.length > 0;

  // 2. Dato crítico con confianza baja que dispararía una regla → confirmación forzada.
  let potentialRule: ProtocolRule | null = null;
  if (!tripped) {
    for (const slot of protocol.slots) {
      const obs = pending.get(slot.id);
      if (!obs) continue;
      const value = obs.value as number | boolean;
      const trial: FactLookup = (s) => (s === slot.id ? value : accepted.get(s));
      const hit = (rulesBySlot.get(slot.id) ?? []).find((rule) => evalCondition(rule.when, trial) === true);
      if (hit && (!potentialRule || hit.priority < potentialRule.priority)) potentialRule = hit;
    }
  }

  // 3. Contrafactuales sobre cada slot faltante.
  const screen = new Set<FactSlotId>(input.screenSlots ?? []);
  const flippable: FlippableSlotInsight[] = [];
  const pruned: PrunedSlotInsight[] = [];
  const missingRequired: FactSlotId[] = [];
  const missingTracked: FactSlotId[] = [];
  const firstTrigger = matched[0] ?? null;

  for (const slot of protocol.slots) {
    if (accepted.has(slot.id)) continue;
    const required = slot.tier === "required";
    const tracked = required || slot.tier === "screened" || screen.has(slot.id) || pending.has(slot.id);
    if (required) missingRequired.push(slot.id);
    if (tracked) missingTracked.push(slot.id);

    if (firstTrigger) {
      pruned.push({
        slot: slot.id,
        reason: "breaker_tripped",
        required,
        ruleId: null,
        explanation:
          "El circuit breaker ya disparó " + tick(firstTrigger.id) + ": ningún valor de " + tick(slot.id) + " cambia la rama " + tick("B_URGENT") + ".",
      });
      continue;
    }

    const flip = flipAnalysis(slot, rulesBySlot.get(slot.id) ?? [], slotsByRule, accepted);
    if (!flip) {
      const rules = rulesBySlot.get(slot.id) ?? [];
      const why = rules.length === 0
        ? "ninguna regla de urgencia usa este dato"
        : rules.map((rule) => rule.id + " descartada por " + knownFalsifiers(rule, slot.id, slotsByRule, accepted)).join("; ");
      pruned.push({
        slot: slot.id,
        reason: "cannot_flip",
        required,
        ruleId: null,
        explanation: "Ningún valor de " + tick(slot.id) + " voltea la rama con los datos actuales (" + why + ").",
      });
      continue;
    }
    if (!tracked) {
      pruned.push({
        slot: slot.id,
        reason: "not_screened",
        required,
        ruleId: flip.ruleId,
        explanation:
          "Señal de reporte espontáneo: no bloquea el cierre salvo que el padre la mencione; si aparece, escala por " + tick(flip.ruleId) + ".",
      });
      continue;
    }
    const lowConf = pending.get(slot.id);
    flippable.push({
      ...flip,
      required,
      explanation:
        flip.explanation +
        (lowConf ? " (hay un dato con confianza " + lowConf.confidence.toFixed(2) + " pendiente de confirmar)" : ""),
    });
  }

  flippable.sort((a, b) => a.priority - b.priority || slotOrder(protocol, a.slot) - slotOrder(protocol, b.slot));

  let status: TriageStatus;
  if (tripped) status = "tripped";
  else if (potentialRule) status = "confirming";
  else if (missingRequired.length > 0 || flippable.length > 0) status = "collecting";
  else status = "ready";

  const branch: Branch | null = status === "tripped" ? "B_URGENT" : status === "ready" ? "C_READY_FOR_DX" : null;
  const isComplete = status === "tripped" || status === "ready";

  const normalizedFacts: NormalizedFact[] = [...accepted.entries()]
    .map(([slot, value]) => ({ slot, value }))
    .sort((a, b) => (a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : 0));

  const decisionHash = computeDecisionHash({
    protocolVersion: protocolVersionTag(protocol),
    normalizedFacts,
    branch,
    triggeredRuleIds: matched.map((rule) => rule.id),
    isComplete,
  });

  return {
    protocol,
    consolidated,
    ruleResults,
    matched,
    status,
    branch,
    potentialRule,
    flippable,
    pruned,
    missingRequired,
    missingTracked,
    normalizedFacts,
    isComplete,
    decisionHash,
  };
}

function slotOrder(protocol: TriageProtocol, slot: FactSlotId): number {
  return protocol.slots.findIndex((s) => s.id === slot);
}

function knownFalsifiers(
  rule: ProtocolRule,
  slot: FactSlotId,
  slotsByRule: ReadonlyMap<string, FactSlotId[]>,
  accepted: ReadonlyMap<FactSlotId, number | boolean>,
): string {
  const known = (slotsByRule.get(rule.id) ?? [])
    .filter((s) => s !== slot && accepted.has(s))
    .map((s) => s + " = " + formatValue(accepted.get(s)!));
  return known.length > 0 ? known.join(", ") : "otros datos";
}

function flipAnalysis(
  slot: ProtocolSlot,
  rules: readonly ProtocolRule[],
  slotsByRule: ReadonlyMap<string, FactSlotId[]>,
  accepted: ReadonlyMap<FactSlotId, number | boolean>,
): Omit<FlippableSlotInsight, "required"> | null {
  let best: { rule: ProtocolRule; value: number | boolean; decisive: boolean } | null = null;
  const ruleIds: string[] = [];
  for (const rule of rules) {
    const candidates = candidateValues(rule.when, slot.id, slot.kind);
    for (const value of candidates) {
      const trial: FactLookup = (s) => (s === slot.id ? value : accepted.get(s));
      const r = evalCondition(rule.when, trial);
      if (r === false) continue;
      ruleIds.push(rule.id);
      if (!best) best = { rule, value, decisive: r === true };
      break;
    }
  }
  if (!best) return null;
  const alsoNeeds = best.decisive
    ? []
    : (slotsByRule.get(best.rule.id) ?? []).filter((s) => s !== slot.id && !accepted.has(s));
  const condition = describeSlotCondition(best.rule.when, slot.id);
  const explanation =
    "Si " + tick(condition) + ", escala a " + tick("B_URGENT") + " por regla " + tick(best.rule.id) +
    (alsoNeeds.length > 0 ? " (si además se confirma " + alsoNeeds.map(tick).join(", ") + ")" : "");
  return {
    slot: slot.id,
    ruleId: best.rule.id,
    ruleIds,
    toBranch: "B_URGENT",
    priority: best.rule.priority,
    adverseValue: best.value,
    condition,
    decisive: best.decisive,
    alsoNeeds,
    explanation,
  };
}

const ENGINE_STATE: Record<TriageStatus, TriageVerdict["engineState"]> = {
  collecting: "COLLECTING_FACTS",
  confirming: "AWAITING_CONFIRMATION",
  tripped: "URGENT_ESCALATION",
  ready: "READY_FOR_DOCTOR",
};

function toEvaluation(a: Analysis, input: TriageInput, latencyMs: number): TriageEvaluation {
  const trigger = a.matched[0] ?? null;
  const verdict: TriageVerdict = {
    status: a.status,
    branch: a.branch,
    engineState: ENGINE_STATE[a.status],
    triggeredRuleId: trigger ? trigger.id : null,
    triggeredReason: trigger ? trigger.reason : null,
    potentialRuleId: a.potentialRule ? a.potentialRule.id : null,
    urgentGuidance: trigger ? URGENT_GUIDANCE : null,
    pagerEventId: trigger ? (input.pagerEventId ?? null) : null,
    protocol: protocolRef(a.protocol),
    evaluatedAtTurn: input.turn ?? 0,
    latencyMs,
    ranOn: input.ranOn ?? "server",
  };
  const requiredTotal = a.protocol.slots.filter((s) => s.tier === "required").length;
  const flippableSlotIds = a.flippable.map((f) => f.slot);
  const requiredFilled = requiredTotal - a.missingRequired.length;
  const completeness: Completeness = {
    requiredFilled,
    requiredTotal,
    missingSlots: a.missingTracked,
    flippableSlots: flippableSlotIds,
    isComplete: flippableSlotIds.length === 0 && requiredFilled === requiredTotal,
    lowConfidence: [...a.consolidated.pending.values()].map((o) => ({ slot: o.slot, confidence: o.confidence })),
    turnsUsed: input.turnsUsed ?? input.turn ?? 0,
    turnBudget: input.turnBudget ?? 8,
  };
  return {
    verdict,
    status: a.status,
    branch: a.branch,
    triggeredRuleIds: a.matched.map((r) => r.id),
    normalizedFacts: a.normalizedFacts,
    observations: a.consolidated.observations,
    resolutions: a.consolidated.resolutions,
    missingRequired: a.missingRequired,
    flippableSlotIds,
    isComplete: a.isComplete,
    completeness,
    decisionHash: a.decisionHash,
  };
}

/**
 * Circuit breaker determinístico de triage pediátrico. Corre en cada turno, en server o en el browser.
 * Mismos hechos + mismo protocolo → mismo veredicto y mismo hash. Sin reloj, red ni modelo en la decisión.
 */
export function evaluateTriage(input: TriageInput): TriageEvaluation {
  const t0 = nowMs();
  const a = analyze(input);
  return toEvaluation(a, input, roundMs(nowMs() - t0));
}

/** Igual que evaluateTriage + contrafactuales detallados, slots podados y grafo de decisión. */
export function evaluateWithCounterfactuals(input: TriageInput): CounterfactualEvaluation {
  const t0 = nowMs();
  const a = analyze(input);
  const decisionGraph = buildGraph(a);
  const evaluationMs = roundMs(nowMs() - t0);
  const base = toEvaluation(a, input, evaluationMs);
  return { ...base, flippableSlots: a.flippable, prunedSlots: a.pruned, decisionGraph, evaluationMs };
}

function buildGraph(a: Analysis): DecisionGraph {
  const { protocol, consolidated, ruleResults, matched } = a;
  const { slotsByRule } = indexOf(protocol);
  const tripped = matched.length > 0;
  const triggeredRules = new Set(matched.map((r) => r.id));
  const flippableBySlot = new Map(a.flippable.map((f) => [f.slot, f]));
  const prunedBySlot = new Map(a.pruned.map((p) => [p.slot, p]));
  const flippableRules = new Set(a.flippable.flatMap((f) => f.ruleIds));

  const nodes: DecisionGraphNode[] = [];
  const edges: DecisionGraphEdge[] = [];

  const triggeredSlots = new Set<FactSlotId>();
  for (const rule of matched) for (const s of slotsByRule.get(rule.id) ?? []) triggeredSlots.add(s);

  for (const slot of protocol.slots) {
    const value = consolidated.accepted.get(slot.id);
    let status: GraphStatus;
    let detail: string | null = null;
    if (value !== undefined) {
      status = triggeredSlots.has(slot.id) && isSlotPartOfTrigger(slot.id, matched, consolidated) ? "triggered" : "evaluated_clear";
    } else if (flippableBySlot.has(slot.id)) {
      status = "flippable";
      detail = flippableBySlot.get(slot.id)!.explanation;
    } else {
      status = "pruned";
      detail = prunedBySlot.get(slot.id)?.explanation ?? null;
    }
    nodes.push({ id: "slot:" + slot.id, kind: "slot", label: slot.label, status, slot: slot.id, ruleId: null, value: value ?? null, detail });
  }

  for (const rule of protocol.rules) {
    const r = ruleResults.get(rule.id) ?? null;
    let status: GraphStatus;
    if (r === true) status = "triggered";
    else if (r === false) status = "evaluated_clear";
    else if (!tripped && flippableRules.has(rule.id)) status = "flippable";
    else status = "pruned";
    nodes.push({ id: "rule:" + rule.id, kind: "rule", label: rule.id, status, slot: null, ruleId: rule.id, value: null, detail: rule.reason });
    for (const s of slotsByRule.get(rule.id) ?? []) {
      const slotKnown = consolidated.accepted.has(s);
      const edgeStatus: GraphStatus =
        status === "triggered" ? (slotKnown ? "triggered" : "pruned")
        : status === "flippable" ? (slotKnown ? "evaluated_clear" : flippableBySlot.has(s) ? "flippable" : "pruned")
        : status;
      edges.push({ id: "slot:" + s + "->rule:" + rule.id, from: "slot:" + s, to: "rule:" + rule.id, status: edgeStatus });
    }
    edges.push({ id: "rule:" + rule.id + "->verdict", from: "rule:" + rule.id, to: "verdict", status });
  }

  const verdictStatus: GraphStatus = a.status === "tripped" ? "triggered" : a.status === "ready" ? "evaluated_clear" : "flippable";
  nodes.push({
    id: "verdict",
    kind: "verdict",
    label: a.branch ?? (a.status === "confirming" ? "AWAITING_CONFIRMATION" : "COLLECTING_FACTS"),
    status: verdictStatus,
    slot: null,
    ruleId: matched[0]?.id ?? null,
    value: null,
    detail: a.decisionHash,
  });
  return { protocolVersion: protocolVersionTag(protocol), nodes, edges };
}

/** Un slot aceptado es "triggered" si su valor participa en alguna regla disparada (no solo la referencia). */
function isSlotPartOfTrigger(slot: FactSlotId, matched: readonly ProtocolRule[], c: ConsolidatedFacts): boolean {
  for (const rule of matched) {
    const without: FactLookup = (s) => (s === slot ? undefined : c.accepted.get(s));
    if (evalCondition(rule.when, without) !== true) return true;
  }
  return false;
}
