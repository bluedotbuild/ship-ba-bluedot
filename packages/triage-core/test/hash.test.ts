import { describe, expect, it } from "vitest";
import { computeDecisionHash, decisionHashPayload, evaluateTriage, protocolVersionTag, PEDIATRIC_PROTOCOL, buildPediatricProtocol } from "../src";
import { calmInfant, obs } from "./helpers";

const base = {
  protocolVersion: protocolVersionTag(PEDIATRIC_PROTOCOL),
  normalizedFacts: [
    { slot: "age_months" as const, value: 8 },
    { slot: "temperature_c" as const, value: 38.2 },
    { slot: "intercostal_retractions" as const, value: true },
  ],
  branch: "B_URGENT" as const,
  triggeredRuleIds: ["RESP_RETRACTIONS"],
  isComplete: true,
};

describe("computeDecisionHash: paridad determinística bit a bit", () => {
  it("mismos hechos con distinto orden de propiedades y de array → exacto mismo hash de 64 hex", () => {
    const reordered = {
      isComplete: true,
      triggeredRuleIds: ["RESP_RETRACTIONS"],
      branch: "B_URGENT" as const,
      normalizedFacts: [
        { value: true, slot: "intercostal_retractions" as const },
        { value: 38.2, slot: "temperature_c" as const },
        { value: 8, slot: "age_months" as const },
      ],
      protocolVersion: protocolVersionTag(PEDIATRIC_PROTOCOL),
    };
    const a = computeDecisionHash(base);
    const b = computeDecisionHash(reordered);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toBe(a);
    expect(decisionHashPayload(reordered)).toBe(decisionHashPayload(base));
  });

  it("cambia si cambia cualquier hecho, la rama, las reglas, isComplete o la versión del protocolo", () => {
    const h = computeDecisionHash(base);
    const variants = [
      { ...base, normalizedFacts: [...base.normalizedFacts.slice(0, 2), { slot: "intercostal_retractions" as const, value: false }] },
      { ...base, normalizedFacts: [{ slot: "age_months" as const, value: 9 }, ...base.normalizedFacts.slice(1)] },
      { ...base, normalizedFacts: [...base.normalizedFacts, { slot: "seizure" as const, value: false }] },
      { ...base, branch: "C_READY_FOR_DX" as const },
      { ...base, triggeredRuleIds: ["RESP_RETRACTIONS", "RESP_GRUNTING"] },
      { ...base, isComplete: false },
      { ...base, protocolVersion: protocolVersionTag(buildPediatricProtocol({ tachypneaUnder12mRpm: 50 })) },
    ];
    const hashes = new Set(variants.map(computeDecisionHash));
    expect(hashes.size).toBe(variants.length);
    expect(hashes.has(h)).toBe(false);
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
