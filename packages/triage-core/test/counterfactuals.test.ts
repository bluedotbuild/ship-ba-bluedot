import { describe, expect, it } from "vitest";
import { LUCAS_BASE, LUCAS_FACT_RR, LUCAS_FACT_TEMP } from "@upa/contracts/fixtures";
import { evaluateWithCounterfactuals } from "../src";
import { calmInfant, obs } from "./helpers";

describe("evaluateWithCounterfactuals", () => {
  it("Lucas: tiraje es el único slot que puede voltear la rama, con explicación contrafactual exacta", () => {
    const r = evaluateWithCounterfactuals({ base: LUCAS_BASE, facts: [LUCAS_FACT_TEMP, LUCAS_FACT_RR] });
    expect(r.flippableSlots.map((f) => f.slot)).toEqual(["intercostal_retractions"]);
    const f = r.flippableSlots[0]!;
    expect(f).toMatchObject({ ruleId: "RESP_RETRACTIONS", toBranch: "B_URGENT", adverseValue: true, decisive: true, required: true });
    expect(f.explanation).toBe("Si \u0060intercostal_retractions = true\u0060, escala a \u0060B_URGENT\u0060 por regla \u0060RESP_RETRACTIONS\u0060");
    expect(r.isComplete).toBe(false);
    // Las señales de reporte espontáneo quedan podadas con razón, no bloquean.
    const seizure = r.prunedSlots.find((p) => p.slot === "seizure")!;
    expect(seizure).toMatchObject({ reason: "not_screened", ruleId: "SEIZURE_ACTIVE_OR_RECENT" });
  });

  it("ordena por prioridad clínica y explica umbrales numéricos y dependencias", () => {
    const r = evaluateWithCounterfactuals({ facts: [obs("age_months", 8)] });
    const ids = r.flippableSlots.map((f) => f.slot);
    expect(ids).toEqual(["intercostal_retractions", "respiratory_rate"]);
    const rr = r.flippableSlots.find((f) => f.slot === "respiratory_rate")!;
    expect(rr.explanation).toBe("Si \u0060respiratory_rate ≥ 60\u0060, escala a \u0060B_URGENT\u0060 por regla \u0060RESP_TACHYPNEA_UNDER_12M\u0060");
    // A los 8 meses la temperatura no puede activar FEVER_NEONATAL: podada, pero sigue siendo requerida.
    const temp = r.prunedSlots.find((p) => p.slot === "temperature_c")!;
    expect(temp).toMatchObject({ reason: "cannot_flip", required: true });
    expect(temp.explanation).toContain("FEVER_NEONATAL descartada por age_months = 8");
    expect(r.missingRequired).toContain("temperature_c");
  });

  it("sin edad, la FR depende de la banda: no es decisiva y lo dice", () => {
    const r = evaluateWithCounterfactuals({ facts: [obs("temperature_c", 38.5)] });
    const rr = r.flippableSlots.find((f) => f.slot === "respiratory_rate")!;
    expect(rr.decisive).toBe(false);
    expect(rr.alsoNeeds).toEqual(["age_months"]);
    expect(r.flippableSlots.find((f) => f.slot === "age_months")?.ruleId).toBe("FEVER_NEONATAL");
  });

  it("si el circuit breaker disparó, todos los faltantes se podan y el interrogatorio cierra", () => {
    const r = evaluateWithCounterfactuals({ facts: [obs("age_months", 8), obs("seizure", true)] });
    expect(r.verdict.status).toBe("tripped");
    expect(r.flippableSlots).toEqual([]);
    expect(r.prunedSlots.length).toBeGreaterThan(0);
    expect(r.prunedSlots.every((p) => p.reason === "breaker_tripped")).toBe(true);
    expect(r.isComplete).toBe(true);
  });

  it("isComplete solo con requeridos completos y flippableSlots vacío", () => {
    const done = evaluateWithCounterfactuals({ facts: calmInfant() });
    expect(done.isComplete).toBe(true);
    expect(done.flippableSlots).toEqual([]);
    expect(done.completeness.isComplete).toBe(true);
  });

  it("screenSlots (watchSlots del seguimiento) vuelve flippable una señal de reporte", () => {
    const r = evaluateWithCounterfactuals({ facts: calmInfant(), screenSlots: ["feeding_refusal_or_lethargy"] });
    expect(r.flippableSlots.map((f) => f.slot)).toEqual(["feeding_refusal_or_lethargy"]);
    expect(r.verdict.status).toBe("collecting");
  });

  it("un dato reportado con confianza baja queda flippable y fuerza confirmación", () => {
    const r = evaluateWithCounterfactuals({ facts: [...calmInfant(), obs("cyanosis", true, { confidence: 0.55 })] });
    expect(r.verdict.status).toBe("confirming");
    expect(r.verdict.potentialRuleId).toBe("RESP_CYANOSIS");
    expect(r.flippableSlots[0]?.slot).toBe("cyanosis");
    expect(r.flippableSlots[0]?.explanation).toContain("confianza 0.55");
    expect(r.isComplete).toBe(false);
  });

  it("decisionGraph serializable con estados triggered / evaluated_clear / flippable / pruned", () => {
    const r = evaluateWithCounterfactuals({ base: LUCAS_BASE, facts: [LUCAS_FACT_TEMP, LUCAS_FACT_RR] });
    const g = JSON.parse(JSON.stringify(r.decisionGraph)) as typeof r.decisionGraph;
    expect(g).toEqual(r.decisionGraph);
    const node = (id: string) => g.nodes.find((n) => n.id === id)!;
    expect(node("slot:intercostal_retractions").status).toBe("flippable");
    expect(node("rule:RESP_RETRACTIONS").status).toBe("flippable");
    expect(node("slot:respiratory_rate").status).toBe("evaluated_clear");
    expect(node("rule:RESP_TACHYPNEA_UNDER_12M").status).toBe("evaluated_clear");
    expect(node("rule:SEIZURE_ACTIVE_OR_RECENT").status).toBe("pruned");
    expect(node("verdict").status).toBe("flippable");
    for (const e of g.edges) {
      expect(g.nodes.some((n) => n.id === e.from)).toBe(true);
      expect(g.nodes.some((n) => n.id === e.to)).toBe(true);
    }

    const tripped = evaluateWithCounterfactuals({ facts: calmInfant({ retractions: true }) }).decisionGraph;
    expect(tripped.nodes.find((n) => n.id === "rule:RESP_RETRACTIONS")?.status).toBe("triggered");
    expect(tripped.nodes.find((n) => n.id === "slot:intercostal_retractions")?.status).toBe("triggered");
    expect(tripped.nodes.find((n) => n.id === "slot:temperature_c")?.status).toBe("evaluated_clear");
    expect(tripped.nodes.find((n) => n.id === "verdict")?.status).toBe("triggered");
  });

  it("corre en < 5 ms (medido)", () => {
    const input = { base: LUCAS_BASE, facts: [LUCAS_FACT_TEMP, LUCAS_FACT_RR] };
    evaluateWithCounterfactuals(input); // warm-up JIT
    const runs: number[] = [];
    for (let i = 0; i < 200; i++) runs.push(evaluateWithCounterfactuals(input).evaluationMs);
    runs.sort((a, b) => a - b);
    const median = runs[100]!;
    const p95 = runs[190]!;
    console.info("[counterfactuals] median=" + median + "ms p95=" + p95 + "ms max=" + runs[199] + "ms");
    // p95 en vez de max: una pausa de GC del runner no es latencia del motor.
    expect(median).toBeLessThan(5);
    expect(p95).toBeLessThan(5);
    expect(evaluateWithCounterfactuals(input).verdict.latencyMs).toBeLessThan(5);
  });
});
