import type { Branch } from "@upa/contracts";
import { nowMs, roundMs } from "../clock";
import { evaluateTriage } from "../engine";
import { PEDIATRIC_PROTOCOL, buildPediatricProtocol, protocolRef } from "../protocol";
import type { ProtocolThresholds, TriageProtocol, TriageStatus } from "../types";
import { PEDIATRIC_REPLAY_CASES, type ReplayCase } from "./cases";

export interface ReplayOutcome {
  readonly status: TriageStatus;
  readonly branch: Branch | null;
  readonly triggeredRuleIds: readonly string[];
  readonly decisionHash: string;
}

export interface ReplaySummary {
  readonly protocolVersion: string;
  readonly protocolSha256: string;
  readonly total: number;
  readonly urgent: number;
  readonly readyForDoctor: number;
  readonly confirming: number;
  readonly collecting: number;
  /** Casos cuyo resultado coincide con el esperado por construcción (solo baseline es un eval). */
  readonly matchesExpected: number;
  readonly byRule: Readonly<Record<string, number>>;
}

export interface ReplayChange {
  readonly caseId: string;
  readonly label: string;
  readonly category: ReplayCase["category"];
  readonly from: ReplayOutcome;
  readonly to: ReplayOutcome;
}

export interface ReplayResult {
  readonly totalCases: number;
  readonly durationMs: number;
  readonly baselineSummary: ReplaySummary;
  readonly swappedSummary: ReplaySummary;
  readonly changedCount: number;
  readonly changedCases: readonly ReplayChange[];
  readonly thresholds: ProtocolThresholds;
}

export interface ReplayOptions {
  cases?: readonly ReplayCase[];
  /** Protocol Hot-Swap: umbrales a cambiar contra el baseline. */
  thresholds?: Partial<ProtocolThresholds>;
  baseline?: TriageProtocol;
}

function outcome(protocol: TriageProtocol, c: ReplayCase): ReplayOutcome {
  const e = evaluateTriage({ protocol, facts: c.facts, base: c.base, screenSlots: c.screenSlots, ranOn: "device" });
  return { status: e.status, branch: e.branch, triggeredRuleIds: e.triggeredRuleIds, decisionHash: e.decisionHash };
}

function summarize(protocol: TriageProtocol, cases: readonly ReplayCase[], outcomes: readonly ReplayOutcome[]): ReplaySummary {
  let urgent = 0, ready = 0, confirming = 0, collecting = 0, matches = 0;
  const byRule: Record<string, number> = {};
  outcomes.forEach((o, i) => {
    if (o.status === "tripped") urgent++;
    else if (o.status === "ready") ready++;
    else if (o.status === "confirming") confirming++;
    else collecting++;
    const first = o.triggeredRuleIds[0];
    if (first) byRule[first] = (byRule[first] ?? 0) + 1;
    const exp = cases[i]!.expected;
    if (exp.status === o.status && exp.branch === o.branch && exp.ruleId === (first ?? null)) matches++;
  });
  const ref = protocolRef(protocol);
  return {
    protocolVersion: ref.id + "@" + ref.version,
    protocolSha256: ref.sha256,
    total: outcomes.length,
    urgent,
    readyForDoctor: ready,
    confirming,
    collecting,
    matchesExpected: matches,
    byRule,
  };
}

const sameOutcome = (a: ReplayOutcome, b: ReplayOutcome) =>
  a.status === b.status && a.branch === b.branch && a.triggeredRuleIds.join(",") === b.triggeredRuleIds.join(",");

/**
 * Replay de los 200 casos contra el protocolo baseline y contra el protocolo con umbrales cambiados
 * (Protocol Hot-Swap). Corre en el browser en < 150 ms.
 */
export function runProtocolReplay(options: ReplayOptions = {}): ReplayResult {
  const t0 = nowMs();
  const cases = options.cases ?? PEDIATRIC_REPLAY_CASES;
  const baseline = options.baseline ?? PEDIATRIC_PROTOCOL;
  const swapped = options.thresholds ? buildPediatricProtocol({ ...baseline.thresholds, ...options.thresholds }) : baseline;
  const before = cases.map((c) => outcome(baseline, c));
  const after = swapped === baseline ? before : cases.map((c) => outcome(swapped, c));
  const changedCases: ReplayChange[] = [];
  cases.forEach((c, i) => {
    const from = before[i]!;
    const to = after[i]!;
    if (!sameOutcome(from, to)) changedCases.push({ caseId: c.id, label: c.label, category: c.category, from, to });
  });
  const baselineSummary = summarize(baseline, cases, before);
  const swappedSummary = summarize(swapped, cases, after);
  return {
    totalCases: cases.length,
    durationMs: roundMs(nowMs() - t0),
    baselineSummary,
    swappedSummary,
    changedCount: changedCases.length,
    changedCases,
    thresholds: swapped.thresholds,
  };
}
