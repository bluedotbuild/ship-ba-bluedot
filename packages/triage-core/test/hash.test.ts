import { describe, expect, it } from "vitest";
import { LUCAS_BASE, LUCAS_FACT_RR, LUCAS_FACT_TEMP } from "@upa/contracts/fixtures";
import {
  ENGINE_VERSION,
  PEDIATRIC_PROTOCOL,
  buildPediatricProtocol,
  computeDecisionHash,
  decisionHashPayload,
  evaluateTriage,
  protocolSha256,
  type DecisionPayloadV2,
} from "../src";
import { calmInfant, obs } from "./helpers";

const base: DecisionPayloadV2 = {
  schemaVersion: 2,
  engineVersion: ENGINE_VERSION,
  protocolSha256: protocolSha256(PEDIATRIC_PROTOCOL),
  confidenceThreshold: 0.75,
  screenSlots: [],
  status: "tripped",
  branch: "B_URGENT",
  normalizedFacts: [
    { slot: "age_months", value: 8 },
    { slot: "temperature_c", value: 38.2 },
    { slot: "intercostal_retractions", value: true },
  ],
  pendingFacts: [],
  conflictSlots: [],
  missingRequired: ["respiratory_rate"],
  flippableSlots: [],
  triggeredRuleIds: ["RESP_RETRACTIONS"],
  potentialRuleId: null,
  isComplete: false,
  isTerminal: true,
  canProceedToDiagnosis: false,
  needsManualReview: false,
};

describe("computeDecisionHash (DecisionPayloadV2): paridad determinística bit a bit", () => {
  it("mismos hechos con distinto orden de propiedades y de arrays → exacto mismo hash de 64 hex", () => {
    const reordered: DecisionPayloadV2 = {
      needsManualReview: false,
      isComplete: false,
      canProceedToDiagnosis: false,
      isTerminal: true,
      potentialRuleId: null,
      triggeredRuleIds: ["RESP_RETRACTIONS"],
      flippableSlots: [],
      missingRequired: ["respiratory_rate"],
      conflictSlots: [],
      pendingFacts: [],
      normalizedFacts: [
        { value: true, slot: "intercostal_retractions" },
        { value: 38.2, slot: "temperature_c" },
        { value: 8, slot: "age_months" },
      ],
      branch: "B_URGENT",
      status: "tripped",
      screenSlots: [],
      confidenceThreshold: 0.75,
      protocolSha256: protocolSha256(PEDIATRIC_PROTOCOL),
      engineVersion: ENGINE_VERSION,
      schemaVersion: 2,
    };
    const a = computeDecisionHash(base);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(computeDecisionHash(reordered)).toBe(a);
    expect(decisionHashPayload(reordered)).toBe(decisionHashPayload(base));
  });

  it("cambia si cambia cualquier campo semántico (hechos, estado, rama, reglas, pendientes, protocolo, umbral, motor…)", () => {
    const h = computeDecisionHash(base);
    const variants: DecisionPayloadV2[] = [
      { ...base, normalizedFacts: [...base.normalizedFacts.slice(0, 2), { slot: "intercostal_retractions", value: false }] },
      { ...base, normalizedFacts: [{ slot: "age_months", value: 9 }, ...base.normalizedFacts.slice(1)] },
      { ...base, normalizedFacts: [...base.normalizedFacts, { slot: "seizure", value: false }] },
      { ...base, status: "ready" },
      { ...base, branch: "C_READY_FOR_DX" },
      { ...base, triggeredRuleIds: ["RESP_RETRACTIONS", "RESP_GRUNTING"] },
      { ...base, isTerminal: false },
      { ...base, canProceedToDiagnosis: true },
      { ...base, isComplete: true },
      { ...base, needsManualReview: true },
      { ...base, pendingFacts: [{ slot: "cyanosis", value: true }] },
      { ...base, conflictSlots: ["seizure"] },
      { ...base, missingRequired: [] },
      { ...base, flippableSlots: ["grunting"] },
      { ...base, potentialRuleId: "RESP_CYANOSIS" },
      { ...base, screenSlots: ["feeding_refusal_or_lethargy"] },
      { ...base, confidenceThreshold: 0.8 },
      { ...base, engineVersion: "@upa/triage-core@9.9.9" },
      { ...base, protocolSha256: protocolSha256(buildPediatricProtocol({ tachypneaUnder12mRpm: 50 })) },
    ];
    const hashes = new Set(variants.map(computeDecisionHash));
    expect(hashes.size).toBe(variants.length);
    expect(hashes.has(h)).toBe(false);
  });

  it("rechaza payloads mal formados (slots repetidos, sha inválido, schemaVersion ≠ 2)", () => {
    expect(() => computeDecisionHash({ ...base, normalizedFacts: [...base.normalizedFacts, { slot: "age_months", value: 9 }] })).toThrow(/repetido/);
    expect(() => computeDecisionHash({ ...base, missingRequired: ["respiratory_rate", "respiratory_rate"] })).toThrow(/repetido/);
    expect(() => computeDecisionHash({ ...base, protocolSha256: "abc" })).toThrow(/protocolSha256/);
    expect(() => computeDecisionHash({ ...base, schemaVersion: 1 as unknown as 2 })).toThrow(/schemaVersion/);
  });

  it("Bug #2 (colisión): Lucas collecting vs confirming (cianosis 0,55) producen hashes DISTINTOS", () => {
    const collecting = evaluateTriage({ base: LUCAS_BASE, facts: [LUCAS_FACT_TEMP, LUCAS_FACT_RR] });
    const confirming = evaluateTriage({ base: LUCAS_BASE, facts: [LUCAS_FACT_TEMP, LUCAS_FACT_RR, obs("cyanosis", true, { confidence: 0.55 })] });
    expect(collecting.status).toBe("collecting");
    expect(confirming.status).toBe("confirming");
    expect(collecting.normalizedFacts).toEqual(confirming.normalizedFacts);
    expect(collecting.decisionHash).not.toBe(confirming.decisionHash);
    expect(confirming.decisionPayload.pendingFacts).toEqual([{ slot: "cyanosis", value: true }]);
  });

  it("el payload usa el SHA-256 completo del protocolo (no id@version) y el hash coincide con WebCrypto", async () => {
    const e = evaluateTriage({ facts: calmInfant() });
    expect(e.decisionPayload.protocolSha256).toBe(protocolSha256(PEDIATRIC_PROTOCOL));
    const bytes = new TextEncoder().encode(decisionHashPayload(e.decisionPayload));
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    expect(e.decisionHash).toBe(hex);
  });

  it("protocolo congelado: mutarlo tira error en vez de dejar un digest viejo", () => {
    const p = buildPediatricProtocol({ tachypneaUnder12mRpm: 55 });
    expect(Object.isFrozen(p.rules[0])).toBe(true);
    expect(() => {
      (p.thresholds as { feverThresholdC: number }).feverThresholdC = 37;
    }).toThrow();
  });

  it("nube (frontier) y local (WebLLM / reglas) con los mismos hechos → mismo hash aunque difieran confianza, ids y timestamps", () => {
    const cloud = evaluateTriage({ facts: calmInfant({ retractions: true }), ranOn: "server" });
    const local = evaluateTriage({
      ranOn: "device",
      facts: [
        obs("intercostal_retractions", true, { id: "l1", extractedBy: "local-slm", confidence: 0.81, observedAt: "2026-12-13T06:00:00Z" }),
        obs("respiratory_rate", 36, { id: "l2", extractedBy: "deterministic", confidence: 0.9 }),
        obs("temperature_c", 38.2, { id: "l3", extractedBy: "local-slm", confidence: 0.77 }),
        obs("age_months", 8, { id: "l4", extractedBy: "deterministic", confidence: 1 }),
      ],
    });
    expect(cloud.verdict.branch).toBe("B_URGENT");
    expect(local.decisionHash).toBe(cloud.decisionHash);
  });
});
