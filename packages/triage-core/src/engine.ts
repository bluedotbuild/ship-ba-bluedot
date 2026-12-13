import type { Branch, Completeness, FactSlotId, TriageVerdict } from "@upa/contracts";
import { nowMs, roundMs } from "./clock";
import { describeSlotCondition, evalCondition, requirementSets, satisfyingValue, slotsInCondition, type FactLookup, type RequirementSet } from "./conditions";
import { consolidateObservations, type ConsolidatedFacts } from "./consolidate";
import { DECISION_SCHEMA_VERSION, ENGINE_VERSION, computeDecisionHash, type DecisionPayloadV2 } from "./hash";
import { DEFAULT_CONFIDENCE_THRESHOLD, PEDIATRIC_PROTOCOL, URGENT_GUIDANCE, isDeepFrozenProtocol, protocolRef, protocolSha256, protocolVersionTag } from "./protocol";
import type {
  CounterfactualEvaluation,
  DecisionGraph,
  DecisionGraphEdge,
  DecisionGraphNode,
  FlippableSlotInsight,
  GraphStatus,
  NormalizedFact,
  NotAskedSlotInsight,
  ProtocolRule,
  PrunedSlotInsight,
  SlotCounterfactual,
  TriageEvaluation,
  TriageInput,
  TriageProtocol,
  TriageStatus,
} from "./types";

export const DEFAULT_TURN_BUDGET = 8;

interface Analysis {
  protocol: TriageProtocol;
  consolidated: ConsolidatedFacts;
  ruleResults: Map<string, boolean | null>;
  matched: ProtocolRule[];
  status: TriageStatus;
  branch: Branch | null;
  potentialRule: ProtocolRule | null;
  ruleSets: ReadonlyMap<string, RequirementSet[]>;
  counterfactuals: SlotCounterfactual[];
  flippable: FlippableSlotInsight[];
  missingRequired: FactSlotId[];
  missingTracked: FactSlotId[];
  normalizedFacts: NormalizedFact[];
  pendingFacts: NormalizedFact[];
  completeness: Completeness;
  isTerminal: boolean;
  canProceedToDiagnosis: boolean;
  needsManualReview: boolean;
  decisionPayload: DecisionPayloadV2;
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
  if (isDeepFrozenProtocol(protocol)) indexCache.set(protocol, index);
  return index;
}

const tick = (v: unknown) => "\u0060" + String(v) + "\u0060";
const bySlot = (a: { slot: string }, b: { slot: string }) => (a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : 0);

function analyze(input: TriageInput): Analysis {
  const protocol = input.protocol ?? PEDIATRIC_PROTOCOL;
  const threshold = input.confidenceThreshold ?? DEFAULT_CONFIDENCE_THRESHOLD;
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    throw new Error("confidenceThreshold debe estar entre 0 y 1");
  }
  const { rulesBySlot } = indexOf(protocol);
  const consolidated = consolidateObservations(protocol, input.facts, { base: input.base, confidenceThreshold: threshold });
  const { accepted, pending, conflicts } = consolidated;
  const get: FactLookup = (slot) => accepted.get(slot);

  // 1. Circuit breaker: reglas sobre hechos aceptados, en orden de prioridad.
  const ruleResults = new Map<string, boolean | null>();
  const matched: ProtocolRule[] = [];
  for (const rule of protocol.rules) {
    // Una regla enclavada (latch) sigue disparada aunque el último dato no autoritativo diga otra cosa.
    const r = consolidated.latchedRuleIds.has(rule.id) ? true : evalCondition(rule.when, get);
    ruleResults.set(rule.id, r);
    if (r === true) matched.push(rule);
  }
  const tripped = matched.length > 0;

  // 2. Dato pendiente (confianza baja o conflicto) que dispararía una regla → confirmación forzada.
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

  // 3. Contrafactuales en 3 estados (+ «No interrogados» y requeridos) sobre cada slot sin aceptar.
  const screen = new Set<FactSlotId>(input.screenSlots ?? []);
  const counterfactuals: SlotCounterfactual[] = [];
  const flippable: FlippableSlotInsight[] = [];
  const missingRequired: FactSlotId[] = [];
  const missingTracked: FactSlotId[] = [];
  const firstTrigger = matched[0] ?? null;
  const ruleSets = new Map<string, RequirementSet[]>(protocol.rules.map((rule) => [rule.id, tripped ? [] : requirementSets(rule.when, get)]));

  for (const slot of protocol.slots) {
    if (accepted.has(slot.id)) continue;
    const required = slot.tier === "required";
    const tracked = required || slot.tier === "screened" || screen.has(slot.id) || pending.has(slot.id);
    if (required) missingRequired.push(slot.id);
    if (tracked) missingTracked.push(slot.id);
    const blank = { slot: slot.id, required, ruleIds: [], alsoNeeds: [], adverseValue: null, condition: null, priority: null, ruleId: null, notAskedReason: null };

    if (firstTrigger) {
      const notAsked: NotAskedSlotInsight = {
        ...blank,
        state: "not_asked",
        notAskedReason: "breaker_tripped",
        explanation:
          "No interrogado: el circuit breaker ya disparó " + tick(firstTrigger.id) + " y el caso escala a " + tick("B_URGENT") +
          "; ningún valor de " + tick(slot.id) + " cambia la rama.",
      };
      counterfactuals.push(notAsked);
      continue;
    }

    const flip = flipAnalysis(slot.id, rulesBySlot.get(slot.id) ?? [], ruleSets);
    if (!flip) {
      const rules = rulesBySlot.get(slot.id) ?? [];
      const why = rules.length === 0 ? "ninguna regla de urgencia usa este dato" : rules.map((rule) => rule.id + " ya descartada con los datos actuales").join("; ");
      counterfactuals.push(
        required
          ? { ...blank, state: "required_missing", explanation: "Obligatorio por protocolo: no voltea la rama (" + why + "), pero sin " + tick(slot.id) + " no hay cierre." }
          : ({ ...blank, state: "pruned", explanation: "Podado: ningún valor de " + tick(slot.id) + " puede contribuir a una urgencia (" + why + ")." } satisfies PrunedSlotInsight),
      );
      continue;
    }
    if (!tracked) {
      const notAsked: NotAskedSlotInsight = {
        ...blank,
        ...flip,
        state: "not_asked",
        notAskedReason: "not_screened",
        explanation:
          "No interrogado (no descartado): señal de reporte espontáneo; si el padre la menciona, escala por " + tick(flip.ruleId) + ".",
      };
      counterfactuals.push(notAsked);
      continue;
    }
    const lowConf = pending.get(slot.id);
    const conflict = conflicts.find((c) => c.slot === slot.id);
    const insight: FlippableSlotInsight = {
      ...blank,
      ...flip,
      explanation:
        flip.explanation +
        (conflict ? " (conflicto en el mismo turno: " + conflict.values.map(String).join(" vs ") + ", pendiente de confirmar)"
          : lowConf ? " (hay un dato con confianza " + lowConf.confidence.toFixed(2) + " pendiente de confirmar)" : ""),
    };
    counterfactuals.push(insight);
    flippable.push(insight);
  }

  const order = new Map(protocol.slots.map((s, i) => [s.id, i]));
  flippable.sort((a, b) => a.priority - b.priority || (a.state === b.state ? 0 : a.state === "decisive" ? -1 : 1) || order.get(a.slot)! - order.get(b.slot)!);

  let status: TriageStatus;
  if (tripped) status = "tripped";
  else if (potentialRule || conflicts.length > 0) status = "confirming";
  else if (missingRequired.length > 0 || flippable.length > 0) status = "collecting";
  else status = "ready";

  const branch: Branch | null = status === "tripped" ? "B_URGENT" : status === "ready" ? "C_READY_FOR_DX" : null;
  const isTerminal = status === "tripped" || status === "ready";

  const requiredTotal = protocol.slots.filter((s) => s.tier === "required").length;
  const requiredFilled = requiredTotal - missingRequired.length;
  const flippableSlotIds = flippable.map((f) => f.slot);
  const turnsUsed = input.turnsUsed ?? input.turn ?? 0;
  const turnBudget = input.turnBudget ?? DEFAULT_TURN_BUDGET;
  const completeness: Completeness = {
    requiredFilled,
    requiredTotal,
    missingSlots: missingTracked,
    flippableSlots: flippableSlotIds,
    isComplete: flippableSlotIds.length === 0 && requiredFilled === requiredTotal,
    lowConfidence: [...pending.values()].map((o) => ({ slot: o.slot, confidence: o.confidence })),
    turnsUsed,
    turnBudget,
  };
  const canProceedToDiagnosis = status === "ready" && branch === "C_READY_FOR_DX" && completeness.isComplete && conflicts.length === 0;
  const needsManualReview = !isTerminal && turnsUsed >= turnBudget;

  const normalizedFacts: NormalizedFact[] = [...accepted.entries()].map(([slot, value]) => ({ slot, value })).sort(bySlot);
  const pendingFacts: NormalizedFact[] = [...pending.values()].map((o) => ({ slot: o.slot, value: o.value as number | boolean })).sort(bySlot);

  const decisionPayload: DecisionPayloadV2 = {
    schemaVersion: DECISION_SCHEMA_VERSION,
    engineVersion: ENGINE_VERSION,
    protocolSha256: protocolSha256(protocol),
    confidenceThreshold: threshold,
    screenSlots: [...screen].sort(),
    status,
    branch,
    normalizedFacts,
    pendingFacts,
    conflictSlots: [...new Set(conflicts.map((c) => c.slot))].sort(),
    missingRequired: [...missingRequired].sort(),
    flippableSlots: [...flippableSlotIds].sort(),
    triggeredRuleIds: matched.map((rule) => rule.id).sort(),
    potentialRuleId: potentialRule ? potentialRule.id : null,
    isComplete: completeness.isComplete,
    isTerminal,
    canProceedToDiagnosis,
    needsManualReview,
  };

  return {
    protocol,
    consolidated,
    ruleResults,
    matched,
    status,
    branch,
    potentialRule,
    ruleSets,
    counterfactuals,
    flippable,
    missingRequired,
    missingTracked,
    normalizedFacts,
    pendingFacts,
    completeness,
    isTerminal,
    canProceedToDiagnosis,
    needsManualReview,
    decisionPayload,
    decisionHash: computeDecisionHash(decisionPayload),
  };
}

type FlipResult = Pick<FlippableSlotInsight, "state" | "ruleId" | "ruleIds" | "toBranch" | "priority" | "adverseValue" | "condition" | "alsoNeeds" | "explanation">;

/**
 * Contrafactual de un slot a partir de los conjuntos mínimos de requisitos de cada regla:
 * decisive si alguna regla queda satisfecha con solo este dato; conditional si necesita además otros faltantes;
 * null (pruned) si el slot no aparece en ningún conjunto satisfacible.
 */
function flipAnalysis(slot: FactSlotId, rules: readonly ProtocolRule[], ruleSets: ReadonlyMap<string, RequirementSet[]>): FlipResult | null {
  let best: { rule: ProtocolRule; value: number | boolean; decisive: boolean; alsoNeeds: FactSlotId[] } | null = null;
  const ruleIds: string[] = [];
  for (const rule of rules) {
    let ruleBest: { value: number | boolean; decisive: boolean; alsoNeeds: FactSlotId[] } | null = null;
    for (const set of ruleSets.get(rule.id) ?? []) {
      const atoms = set.filter((r) => r.slot === slot).map((r) => r.atom);
      if (atoms.length === 0) continue;
      const value = satisfyingValue(slot, atoms);
      if (value === undefined) continue;
      const others = [...new Set(set.filter((r) => r.slot !== slot).map((r) => r.slot))];
      const candidate = { value, decisive: others.length === 0, alsoNeeds: others };
      if (!ruleBest || (candidate.decisive && !ruleBest.decisive) || (candidate.decisive === ruleBest.decisive && others.length < ruleBest.alsoNeeds.length)) {
        ruleBest = candidate;
      }
    }
    if (!ruleBest) continue;
    ruleIds.push(rule.id);
    if (!best || (ruleBest.decisive && !best.decisive)) best = { rule, ...ruleBest };
  }
  if (!best) return null;
  const condition = describeSlotCondition(best.rule.when, slot);
  const explanation =
    "Si " + tick(condition) + ", escala a " + tick("B_URGENT") + " por regla " + tick(best.rule.id) +
    (best.alsoNeeds.length > 0 ? " (si además se confirma " + best.alsoNeeds.map(tick).join(", ") + ")" : "");
  return {
    state: best.decisive ? "decisive" : "conditional",
    ruleId: best.rule.id,
    ruleIds,
    toBranch: "B_URGENT",
    priority: best.rule.priority,
    adverseValue: best.value,
    condition,
    alsoNeeds: best.alsoNeeds,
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
  return {
    verdict,
    status: a.status,
    branch: a.branch,
    triggeredRuleIds: a.matched.map((r) => r.id),
    normalizedFacts: a.normalizedFacts,
    pendingFacts: a.pendingFacts,
    observations: a.consolidated.observations,
    resolutions: a.consolidated.resolutions,
    conflicts: a.consolidated.conflicts,
    missingRequired: a.missingRequired,
    flippableSlotIds: a.flippable.map((f) => f.slot),
    isTerminal: a.isTerminal,
    canProceedToDiagnosis: a.canProceedToDiagnosis,
    needsManualReview: a.needsManualReview,
    completeness: a.completeness,
    decisionPayload: a.decisionPayload,
    decisionHash: a.decisionHash,
  };
}

/**
 * Circuit breaker determinístico de triage pediátrico. Corre en cada turno, en server o en el browser.
 * Mismos hechos + mismo protocolo → mismo veredicto y mismo hash. Sin reloj, red ni modelo en la decisión.
 * La latencia medida incluye el hash del protocolo y el armado del veredicto (el costo real en frío).
 */
export function evaluateTriage(input: TriageInput): TriageEvaluation {
  const t0 = nowMs();
  const a = analyze(input);
  const draft = toEvaluation(a, input, 0);
  const latencyMs = roundMs(nowMs() - t0);
  return { ...draft, verdict: { ...draft.verdict, latencyMs } };
}

/** Igual que evaluateTriage + contrafactuales detallados, «No interrogados» y grafo de decisión. */
export function evaluateWithCounterfactuals(input: TriageInput): CounterfactualEvaluation {
  const t0 = nowMs();
  const a = analyze(input);
  const decisionGraph = buildGraph(a);
  const draft = toEvaluation(a, input, 0);
  const evaluationMs = roundMs(nowMs() - t0);
  return {
    ...draft,
    verdict: { ...draft.verdict, latencyMs: evaluationMs },
    counterfactuals: a.counterfactuals,
    flippableSlots: a.flippable,
    prunedSlots: a.counterfactuals.filter((c): c is PrunedSlotInsight => c.state === "pruned"),
    notAskedSlots: a.counterfactuals.filter((c): c is NotAskedSlotInsight => c.state === "not_asked"),
    decisionGraph,
    evaluationMs,
  };
}

function buildGraph(a: Analysis): DecisionGraph {
  const { protocol, consolidated, ruleResults, matched } = a;
  const { slotsByRule } = indexOf(protocol);
  const cfBySlot = new Map(a.counterfactuals.map((c) => [c.slot, c]));
  const flippableBySlot = new Map(a.flippable.map((f) => [f.slot, f]));

  const nodes: DecisionGraphNode[] = [];
  const edges: DecisionGraphEdge[] = [];

  for (const slot of protocol.slots) {
    const value = consolidated.accepted.get(slot.id);
    let status: GraphStatus;
    let detail: string | null = null;
    const blocked = consolidated.conflicts.find((c) => c.slot === slot.id && c.kind === "model_downgrade_blocked");
    if (blocked) {
      status = "triggered";
      detail = blocked.explanation;
    } else if (value !== undefined) {
      status = isSlotPartOfTrigger(slot.id, matched, consolidated) ? "triggered" : "evaluated_clear";
    } else {
      const cf = cfBySlot.get(slot.id);
      detail = cf?.explanation ?? null;
      if (!cf) status = "pruned";
      else if (cf.state === "decisive" || cf.state === "conditional") status = consolidated.pending.has(slot.id) ? "pending_confirmation" : cf.state;
      else status = cf.state;
    }
    nodes.push({ id: "slot:" + slot.id, kind: "slot", label: slot.label, status, slot: slot.id, ruleId: null, value: value ?? null, detail });
  }

  const slotStatus = new Map(nodes.map((n) => [n.slot, n.status]));
  for (const rule of protocol.rules) {
    const r = ruleResults.get(rule.id) ?? null;
    let status: GraphStatus;
    if (r === true) status = "triggered";
    else if (r === false) status = "evaluated_clear";
    else if (matched.length > 0) status = "not_asked";
    else {
      const sets = a.ruleSets.get(rule.id) ?? [];
      const live = new Set(a.flippable.map((f) => f.slot));
      const slotsOf = (set: (typeof sets)[number]) => [...new Set(set.map((req) => req.slot))];
      if (sets.length === 0) status = "pruned";
      else if (sets.some((set) => { const ss = slotsOf(set); return ss.length === 1 && live.has(ss[0]!); })) status = "decisive";
      else if (sets.some((set) => slotsOf(set).every((x) => live.has(x)))) status = "conditional";
      else status = "not_asked";
    }
    nodes.push({ id: "rule:" + rule.id, kind: "rule", label: rule.id, status, slot: null, ruleId: rule.id, value: null, detail: rule.reason });
    for (const s of slotsByRule.get(rule.id) ?? []) {
      const known = consolidated.accepted.has(s);
      const edgeStatus: GraphStatus =
        status === "triggered" ? (!known ? "not_asked" : isSlotPartOfTrigger(s, [rule], consolidated) ? "triggered" : "evaluated_clear")
        : status === "decisive" || status === "conditional"
          ? known ? "evaluated_clear" : flippableBySlot.get(s)?.ruleIds.includes(rule.id) ? flippableBySlot.get(s)!.state : (slotStatus.get(s) ?? "pruned")
          : status;
      edges.push({ id: "slot:" + s + "->rule:" + rule.id, from: "slot:" + s, to: "rule:" + rule.id, status: edgeStatus });
    }
    edges.push({ id: "rule:" + rule.id + "->verdict", from: "rule:" + rule.id, to: "verdict", status });
  }

  const verdictStatus: GraphStatus =
    a.status === "tripped" ? "triggered" : a.status === "ready" ? "evaluated_clear" : a.status === "confirming" ? "pending_confirmation" : "open";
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

/** Un slot aceptado es "triggered" si su valor es necesario para alguna regla disparada. */
function isSlotPartOfTrigger(slot: FactSlotId, matched: readonly ProtocolRule[], c: ConsolidatedFacts): boolean {
  for (const rule of matched) {
    if (evalCondition(rule.when, (s) => c.accepted.get(s)) !== true) continue; // enclavada: la explica su conflicto
    const without: FactLookup = (s) => (s === slot ? undefined : c.accepted.get(s));
    if (evalCondition(rule.when, without) !== true) return true;
  }
  return false;
}
