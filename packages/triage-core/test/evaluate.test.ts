import { describe, expect, it } from "vitest";
import { CompletenessSchema, TriageVerdictSchema } from "@upa/contracts";
import {
  LUCAS_BASE,
  LUCAS_FACT_RETRACTIONS_ABSENT,
  LUCAS_FACT_RETRACTIONS_PRESENT,
  LUCAS_FACT_RR,
  LUCAS_FACT_TEMP,
} from "@upa/contracts/fixtures";
import { evaluateTriage, URGENT_GUIDANCE } from "../src";
import { calmInfant, obs } from "./helpers";

const T0 = "2026-12-13T03:00:40-03:00";
const T6 = "2026-12-13T09:00:50-03:00";

describe("dato más reciente gana (fix del bug de Codex)", () => {
  it('un "retractions: false" viejo con 0.99 NO tapa un "retractions: true" nuevo con 0.90', () => {
    const facts = [
      ...calmInfant().filter((f) => f.slot !== "intercostal_retractions"),
      obs("intercostal_retractions", false, { id: "old", confidence: 0.99, observedAt: T0 }),
      obs("intercostal_retractions", true, { id: "new", confidence: 0.9, observedAt: T6, source: "followup" }),
    ];
    const e = evaluateTriage({ facts });
    expect(e.verdict.status).toBe("tripped");
    expect(e.verdict.branch).toBe("B_URGENT");
    expect(e.verdict.triggeredRuleId).toBe("RESP_RETRACTIONS");
    // Invariante del modelo (review-v9): el modelo solo llena slots vacíos. El "true" nuevo no reemplaza el valor,
    // pero DISPARA la alerta por latch y deja el desacuerdo a confirmar (model_downgrade_blocked).
    expect(e.conflicts.map((c) => [c.slot, c.kind])).toEqual([["intercostal_retractions", "model_downgrade_blocked"]]);
    expect(e.canProceedToDiagnosis).toBe(false);
  });

  it("el orden del input no importa: gana el observedAt más reciente", () => {
    const newer = obs("intercostal_retractions", true, { confidence: 0.9, observedAt: T6 });
    const older = obs("intercostal_retractions", false, { confidence: 0.99, observedAt: T0 });
    const rest = calmInfant().filter((f) => f.slot !== "intercostal_retractions");
    expect(evaluateTriage({ facts: [...rest, newer, older] }).verdict.branch).toBe("B_URGENT");
    expect(evaluateTriage({ facts: [...rest, older, newer] }).verdict.branch).toBe("B_URGENT");
  });

  it("también mejora: una FR nueva normal MEDIDA reemplaza una taquipnea vieja", () => {
    const facts = [
      ...calmInfant().filter((f) => f.slot !== "respiratory_rate"),
      obs("respiratory_rate", 64, { observedAt: T0 }),
      obs("respiratory_rate", 44, { observedAt: T6, source: "measured_widget", extractedBy: "deterministic" }),
    ];
    const e = evaluateTriage({ facts });
    expect(e.verdict.branch).toBe("C_READY_FOR_DX");
    expect(e.conflicts).toEqual([]);
  });

  it("veto irrevocable: si solo el MODELO dice que la FR bajó, la alerta disparada se mantiene", () => {
    const facts = [
      ...calmInfant().filter((f) => f.slot !== "respiratory_rate"),
      obs("respiratory_rate", 64, { id: "old", observedAt: T0 }),
      obs("respiratory_rate", 44, { id: "llm", observedAt: T6, extractedBy: "frontier" }),
    ];
    const e = evaluateTriage({ facts });
    expect(e.verdict.status).toBe("tripped");
    expect(e.verdict.triggeredRuleId).toBe("RESP_TACHYPNEA_UNDER_12M");
    expect(e.conflicts).toMatchObject([{ slot: "respiratory_rate", kind: "model_downgrade_blocked", heldValue: 64 }]);
  });

  it("mismo instante con valores distintos → conflicto que exige confirmación (nunca gana la confianza ni el orden)", () => {
    const rest = calmInfant().filter((f) => f.slot !== "intercostal_retractions");
    const a = obs("intercostal_retractions", true, { id: "a", confidence: 0.8, observedAt: T0 });
    const b = obs("intercostal_retractions", false, { id: "b", confidence: 0.97, observedAt: T0 });
    for (const facts of [[...rest, a, b], [...rest, b, a]]) {
      const e = evaluateTriage({ facts });
      expect(e.verdict.status).toBe("confirming");
      expect(e.verdict.branch).toBeNull();
      expect(e.verdict.potentialRuleId).toBe("RESP_RETRACTIONS");
      expect(e.conflicts).toMatchObject([{ slot: "intercostal_retractions", kind: "same_turn_conflict", heldValue: true, observationIds: ["a", "b"] }]);
      expect(e.canProceedToDiagnosis).toBe(false);
    }
  });

  it("si el dato más reciente tiene confianza baja, no se cae al viejo: se confirma", () => {
    const rest = calmInfant().filter((f) => f.slot !== "intercostal_retractions");
    const e = evaluateTriage({
      facts: [
        ...rest,
        obs("intercostal_retractions", false, { confidence: 0.99, observedAt: T0 }),
        obs("intercostal_retractions", true, { confidence: 0.5, observedAt: T6 }),
      ],
    });
    expect(e.verdict.status).toBe("confirming");
    expect(e.verdict.engineState).toBe("AWAITING_CONFIRMATION");
    expect(e.conflicts.map((c) => [c.slot, c.kind, c.values])).toEqual([["intercostal_retractions", "model_downgrade_blocked", [false, true]]]);
    expect(e.canProceedToDiagnosis).toBe(false);
    expect(e.verdict.branch).toBeNull();
  });
});

describe("regla explícita de convulsión", () => {
  it("seizure = true → B_URGENT por SEIZURE_ACTIVE_OR_RECENT con cita propia, aunque falten otros datos", () => {
    const e = evaluateTriage({ facts: [obs("age_months", 18), obs("seizure", true, { quote: "se sacudió entero y no respondía" })] });
    expect(e.verdict.status).toBe("tripped");
    expect(e.verdict.triggeredRuleId).toBe("SEIZURE_ACTIVE_OR_RECENT");
    expect(e.verdict.urgentGuidance).toBe(URGENT_GUIDANCE);
    expect(e.isTerminal).toBe(true);
    expect(e.canProceedToDiagnosis).toBe(false);
  });
  it("la convulsión tiene la prioridad más alta aunque haya otras banderas", () => {
    const e = evaluateTriage({ facts: [...calmInfant({ retractions: true }), obs("seizure", true)] });
    expect(e.triggeredRuleIds[0]).toBe("SEIZURE_ACTIVE_OR_RECENT");
    expect(e.triggeredRuleIds).toContain("RESP_RETRACTIONS");
  });
  it("seizure = false no dispara", () => {
    expect(evaluateTriage({ facts: [...calmInfant(), obs("seizure", false)] }).verdict.branch).toBe("C_READY_FOR_DX");
  });
});

describe("umbrales clínicos", () => {
  const branch = (o: Parameters<typeof calmInfant>[0]) => evaluateTriage({ facts: calmInfant(o) }).verdict;
  it("taquipnea < 12 meses = 60 rpm (nunca 50)", () => {
    expect(branch({ age: 11, rr: 50 }).branch).toBe("C_READY_FOR_DX");
    expect(branch({ age: 11, rr: 59 }).branch).toBe("C_READY_FOR_DX");
    expect(branch({ age: 11, rr: 60 }).triggeredRuleId).toBe("RESP_TACHYPNEA_UNDER_12M");
  });
  it("taquipnea 12–59 meses = 40 rpm; desde 60 meses = 30 rpm", () => {
    expect(branch({ age: 12, rr: 39 }).branch).toBe("C_READY_FOR_DX");
    expect(branch({ age: 12, rr: 40 }).triggeredRuleId).toBe("RESP_TACHYPNEA_12_TO_60M");
    expect(branch({ age: 60, rr: 30 }).triggeredRuleId).toBe("RESP_TACHYPNEA_FROM_60M");
  });
  it("fiebre en < 3 meses ≥ 38,0 °C = B_URGENT; 37,9 °C no; 3 meses con 39 °C no", () => {
    expect(branch({ age: 2, temp: 38.0 }).triggeredRuleId).toBe("FEVER_NEONATAL");
    expect(branch({ age: 2, temp: 37.9 }).branch).toBe("C_READY_FOR_DX");
    expect(branch({ age: 3, temp: 39 }).branch).toBe("C_READY_FOR_DX");
  });
  it("tiraje, cianosis, letargia y deshidratación severa = B_URGENT", () => {
    expect(branch({ retractions: true }).triggeredRuleId).toBe("RESP_RETRACTIONS");
    const e = (extra: ReturnType<typeof obs>[]) => evaluateTriage({ facts: [...calmInfant(), ...extra] }).verdict.triggeredRuleId;
    expect(e([obs("cyanosis", true)])).toBe("RESP_CYANOSIS");
    expect(e([obs("feeding_refusal_or_lethargy", true)])).toBe("NEURO_LETHARGY_OR_FEEDING_REFUSAL");
    expect(e([obs("hours_without_urine", 8)])).toBe("DEHYDRATION_SEVERE");
    expect(e([obs("hours_without_urine", 7)])).toBeNull();
    expect(e([obs("dry_mouth", true), obs("no_tears", true)])).toBe("DEHYDRATION_SEVERE");
    expect(e([obs("persistent_vomiting", true), obs("fluid_refusal", true)])).toBe("DEHYDRATION_SEVERE");
    expect(e([obs("dry_mouth", true), obs("no_tears", false)])).toBeNull();
    expect(e([obs("nonblanching_rash", true)])).toBe("RASH_NONBLANCHING");
  });
  it("ignora valores con tipo inválido (string en slot numérico)", () => {
    const e = evaluateTriage({ facts: [...calmInfant().filter((f) => f.slot !== "respiratory_rate"), obs("respiratory_rate", "muchas")] });
    expect(e.missingRequired).toEqual(["respiratory_rate"]);
    expect(e.resolutions.find((r) => r.slot === "respiratory_rate")?.rejectedIds).toHaveLength(1);
  });
});

describe("caso demo Lucas (8 meses) contra el contrato", () => {
  it("consulta → collecting con flippableSlots = [intercostal_retractions]", () => {
    const e = evaluateTriage({ base: LUCAS_BASE, facts: [LUCAS_FACT_TEMP, LUCAS_FACT_RR], turn: 1, ranOn: "device" });
    expect(e.verdict.status).toBe("collecting");
    expect(e.verdict.branch).toBeNull();
    expect(e.completeness).toMatchObject({ requiredFilled: 3, requiredTotal: 4, flippableSlots: ["intercostal_retractions"], isComplete: false });
    expect(TriageVerdictSchema.parse(e.verdict)).toBeTruthy();
    expect(CompletenessSchema.parse(e.completeness)).toBeTruthy();
  });
  it("tiraje medido ausente → READY_FOR_DOCTOR (C) completo", () => {
    const e = evaluateTriage({ base: LUCAS_BASE, facts: [LUCAS_FACT_TEMP, LUCAS_FACT_RR, LUCAS_FACT_RETRACTIONS_ABSENT], turn: 2 });
    expect(e.verdict).toMatchObject({ status: "ready", branch: "C_READY_FOR_DX", engineState: "READY_FOR_DOCTOR" });
    expect(e.completeness.isComplete).toBe(true);
    expect(e.isTerminal).toBe(true);
    expect(e.canProceedToDiagnosis).toBe(true);
    expect(CompletenessSchema.parse(e.completeness).isComplete).toBe(true);
  });
  it("+6 h: el mismo widget da tiraje → tripped B_URGENT, con pagerEventId", () => {
    const e = evaluateTriage({
      base: LUCAS_BASE,
      facts: [LUCAS_FACT_TEMP, LUCAS_FACT_RR, LUCAS_FACT_RETRACTIONS_ABSENT, LUCAS_FACT_RETRACTIONS_PRESENT],
      turn: 3,
      pagerEventId: "pager-lucas-001",
    });
    expect(e.verdict).toMatchObject({ status: "tripped", branch: "B_URGENT", triggeredRuleId: "RESP_RETRACTIONS", pagerEventId: "pager-lucas-001" });
    expect(TriageVerdictSchema.parse(e.verdict).protocol.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it("es determinístico: misma entrada → mismo veredicto (sin latencia) y mismo hash", () => {
    const input = { base: LUCAS_BASE, facts: [LUCAS_FACT_TEMP, LUCAS_FACT_RR, LUCAS_FACT_RETRACTIONS_ABSENT] };
    const a = evaluateTriage(input);
    const b = evaluateTriage(input);
    expect({ ...a.verdict, latencyMs: 0 }).toEqual({ ...b.verdict, latencyMs: 0 });
    expect(a.decisionHash).toBe(b.decisionHash);
  });
});
