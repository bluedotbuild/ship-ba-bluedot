import { describe, expect, it } from "vitest";
import { evaluateTriage, mergeRuleAndModelFacts } from "../src";
import { calmInfant, obs } from "./helpers";

describe("mergeRuleAndModelFacts (fix del bug de Codex: el modelo no borra el extractor de reglas)", () => {
  it("suma hechos de reglas y de modelo; si el modelo devuelve algo, las reglas siguen ahí", () => {
    const rules = [obs("seizure", true, { id: "r1", extractedBy: "deterministic", quote: "convulsión" })];
    const model = [obs("temperature_c", 39.1, { id: "m1", extractedBy: "local-slm" })];
    const m = mergeRuleAndModelFacts(rules, model);
    expect(m.facts.map((f) => f.id).sort()).toEqual(["m1", "r1"]);
    expect(m.fromRules).toBe(1);
    expect(m.fromModel).toBe(1);
    const e = evaluateTriage({ facts: [obs("age_months", 18), ...m.facts] });
    expect(e.verdict.triggeredRuleId).toBe("SEIZURE_ACTIVE_OR_RECENT");
  });

  it("modelo vacío → quedan todos los de reglas; reglas vacías → quedan todos los del modelo", () => {
    const rules = calmInfant();
    expect(mergeRuleAndModelFacts(rules, []).facts).toHaveLength(rules.length);
    expect(mergeRuleAndModelFacts([], rules).facts).toHaveLength(rules.length);
  });

  it("duplicado exacto no se repite y NO sube la confianza del hecho de reglas", () => {
    const r = obs("respiratory_rate", 36, { id: "r", confidence: 0.8, turnId: "t1", extractedBy: "deterministic" });
    const m = obs("respiratory_rate", 36, { id: "m", confidence: 0.93, turnId: "t1", extractedBy: "frontier" });
    const out = mergeRuleAndModelFacts([r], [m]);
    expect(out.facts).toHaveLength(1);
    expect(out.duplicates).toBe(1);
    expect(out.facts[0]).toMatchObject({ id: "r", confidence: 0.8 });
  });

  it("conflicto en el mismo turno: conserva ambos y lo reporta", () => {
    const r = obs("intercostal_retractions", true, { id: "r", turnId: "t1", extractedBy: "deterministic" });
    const m = obs("intercostal_retractions", false, { id: "m", turnId: "t1", extractedBy: "local-slm" });
    const out = mergeRuleAndModelFacts([r], [m]);
    expect(out.facts.map((f) => f.id)).toEqual(["r", "m"]);
    expect(out.conflicts).toEqual([
      { slot: "intercostal_retractions", turnId: "t1", ruleValue: true, modelValue: false, ruleObservationId: "r", modelObservationId: "m" },
    ]);
  });

  it("respeta recencia: un hecho de reglas más nuevo le gana a uno del modelo más viejo", () => {
    const m = obs("intercostal_retractions", false, { id: "m", turnId: "t1", observedAt: "2026-12-13T03:00:00-03:00", confidence: 0.99 });
    const r = obs("intercostal_retractions", true, { id: "r", turnId: "t2", observedAt: "2026-12-13T09:00:00-03:00", confidence: 0.9, extractedBy: "deterministic" });
    const out = mergeRuleAndModelFacts([r], [m]);
    expect(out.facts.map((f) => f.id)).toEqual(["m", "r"]);
    const e = evaluateTriage({ facts: [...calmInfant().filter((f) => f.slot !== "intercostal_retractions"), ...out.facts] });
    expect(e.verdict.branch).toBe("B_URGENT");
  });

  it("ids repetidos se rechazan (si no, el resultado dependería del orden)", () => {
    expect(() => mergeRuleAndModelFacts([obs("temperature_c", 38, { id: "x" })], [obs("respiratory_rate", 40, { id: "x" })])).toThrow(/repetido/);
    expect(() => mergeRuleAndModelFacts([], [obs("respiratory_rate", 30, { id: "d" }), obs("respiratory_rate", 32, { id: "d" })])).toThrow(/repetido/);
  });

  it("el canal del modelo nunca es determinístico, aunque lo declare", () => {
    const out = mergeRuleAndModelFacts([], [obs("seizure", false, { id: "m", extractedBy: "deterministic" })]);
    expect(out.facts[0]!.extractedBy).toBe("frontier");
  });
});
