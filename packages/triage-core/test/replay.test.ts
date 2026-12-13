import { describe, expect, it } from "vitest";
import { generatePediatricReplayCases, PEDIATRIC_REPLAY_CASES, runProtocolReplay } from "../src";

const REPLAY_LIMIT_MS = process.env.CI ? 500 : 150;

describe("replay de 200 casos pediátricos", () => {
  it("son 200, determinísticos y cubren todas las categorías clínicas", () => {
    expect(PEDIATRIC_REPLAY_CASES).toHaveLength(200);
    expect(new Set(PEDIATRIC_REPLAY_CASES.map((c) => c.id)).size).toBe(200);
    expect(JSON.stringify(generatePediatricReplayCases())).toBe(JSON.stringify(PEDIATRIC_REPLAY_CASES));
    const cats = new Set(PEDIATRIC_REPLAY_CASES.map((c) => c.category));
    for (const c of ["fever_neonatal_urgent", "bronchiolitis_retractions", "tachypnea_under_12m_urgent", "seizure", "dehydration_severe", "mild", "followup_worsened"]) {
      expect(cats.has(c as never)).toBe(true);
    }
  });

  it("baseline: el motor coincide 200/200 con el resultado esperado por construcción, en < 150 ms", () => {
    runProtocolReplay(); // warm-up
    const r = runProtocolReplay();
    console.info("[replay] 200 casos en " + r.durationMs + "ms", r.baselineSummary);
    expect(r.totalCases).toBe(200);
    expect(r.durationMs).toBeLessThan(REPLAY_LIMIT_MS);
    expect(r.baselineSummary.matchesExpected).toBe(200);
    expect(r.changedCount).toBe(0);
    expect(r.baselineSummary.urgent + r.baselineSummary.readyForDoctor + r.baselineSummary.confirming + r.baselineSummary.collecting).toBe(200);
  });

  it("primera corrida en frío también < 150 ms", () => {
    const r = runProtocolReplay({ thresholds: { feverThresholdC: 37.8 } });
    expect(r.durationMs).toBeLessThan(REPLAY_LIMIT_MS);
  });

  it("Protocol Hot-Swap: bajar taquipnea < 12m a 50 rpm escala exactamente los 12 casos borderline", () => {
    const r = runProtocolReplay({ thresholds: { tachypneaUnder12mRpm: 50 } });
    console.info("[replay hot-swap 50rpm] " + r.changedCount + " cambios en " + r.durationMs + "ms");
    expect(r.totalCases).toBe(200);
    expect(r.durationMs).toBeLessThan(REPLAY_LIMIT_MS);
    expect(r.changedCount).toBe(12);
    expect(r.changedCases.every((c) => c.category === "tachypnea_under_12m_borderline")).toBe(true);
    expect(r.changedCases.every((c) => c.from.branch === "C_READY_FOR_DX" && c.to.branch === "B_URGENT")).toBe(true);
    expect(r.swappedSummary.urgent - r.baselineSummary.urgent).toBe(12);
    expect(r.swappedSummary.protocolVersion).not.toBe(r.baselineSummary.protocolVersion);
    expect(r.swappedSummary.protocolSha256).not.toBe(r.baselineSummary.protocolSha256);
  });

  it("Protocol Hot-Swap: fiebre neonatal a 37,5 °C escala las 8 febrículas; edad neonatal a 1 mes desescala casos", () => {
    const fever = runProtocolReplay({ thresholds: { feverThresholdC: 37.5 } });
    expect(fever.changedCount).toBe(8);
    expect(fever.changedCases.every((c) => c.category === "fever_neonatal_borderline")).toBe(true);
    const neonatal = runProtocolReplay({ thresholds: { neonatalAgeMonths: 1 } });
    expect(neonatal.changedCount).toBeGreaterThan(0);
    expect(neonatal.changedCases.every((c) => c.to.branch === "C_READY_FOR_DX" && c.from.triggeredRuleIds[0] === "FEVER_NEONATAL")).toBe(true);
  });

  it("Protocol Hot-Swap: horas sin orinar a 6 solo cambia casos de deshidratación", () => {
    const r = runProtocolReplay({ thresholds: { anuriaHours: 6 } });
    expect(r.changedCases.every((c) => c.category === "dehydration_mild")).toBe(true);
  });

  it("umbral inválido tira error", () => {
    expect(() => runProtocolReplay({ thresholds: { tachypneaUnder12mRpm: Number.NaN } })).toThrow();
  });
});
