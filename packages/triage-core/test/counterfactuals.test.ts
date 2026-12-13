import { describe, expect, it } from "vitest";
import { LUCAS_BASE, LUCAS_FACT_RR, LUCAS_FACT_TEMP } from "@upa/contracts/fixtures";
import { evaluateWithCounterfactuals } from "../src";
import { calmInfant, obs } from "./helpers";

describe("evaluateWithCounterfactuals", () => {
  it("Lucas: tiraje es el único slot que puede voltear la rama, con explicación contrafactual exacta", () => {
    const r = evaluateWithCounterfactuals({ base: LUCAS_BASE, facts: [LUCAS_FACT_TEMP, LUCAS_FACT_RR] });
    expect(r.flippableSlots.map((f) => f.slot)).toEqual(["intercostal_retractions"]);
    const f = r.flippableSlots[0]!;
    expect(f).toMatchObject({ ruleId: "RESP_RETRACTIONS", toBranch: "B_URGENT", adverseValue: true, state: "decisive", required: true });
    expect(f.explanation).toBe("Si \u0060intercostal_retractions = true\u0060, escala a \u0060B_URGENT\u0060 por regla \u0060RESP_RETRACTIONS\u0060");
    expect(r.isTerminal).toBe(false);
    // Las señales de reporte espontáneo son «No interrogadas» (nunca «descartadas») y no bloquean.
    const seizure = r.notAskedSlots.find((p) => p.slot === "seizure")!;
    expect(seizure).toMatchObject({ state: "not_asked", notAskedReason: "not_screened", ruleId: "SEIZURE_ACTIVE_OR_RECENT" });
    expect(seizure.explanation).toContain("No interrogado");
    expect(r.notAskedSlots).toHaveLength(13);
    expect(r.prunedSlots.some((p) => p.slot === "seizure")).toBe(false);
  });

  it("ordena por prioridad clínica y explica umbrales numéricos y dependencias", () => {
    const r = evaluateWithCounterfactuals({ facts: [obs("age_months", 8)] });
    const ids = r.flippableSlots.map((f) => f.slot);
    // FR primero: bradipnea/apnea (prioridad 3) es más grave que el tiraje; también puede disparar taquipnea < 12 m.
    expect(ids).toEqual(["respiratory_rate", "intercostal_retractions"]);
    const rr = r.flippableSlots.find((f) => f.slot === "respiratory_rate")!;
    expect(rr).toMatchObject({ state: "decisive", ruleId: "RESP_BRADYPNEA_OR_APNEA", adverseValue: 10 });
    expect(rr.ruleIds).toEqual(["RESP_BRADYPNEA_OR_APNEA", "RESP_TACHYPNEA_UNDER_12M"]);
    expect(rr.explanation).toBe("Si \u0060respiratory_rate ≤ 10\u0060, escala a \u0060B_URGENT\u0060 por regla \u0060RESP_BRADYPNEA_OR_APNEA\u0060");
    // A los 8 meses la temperatura no puede activar FEVER_NEONATAL, pero es requerida: NUNCA se poda.
    const temp = r.counterfactuals.find((p) => p.slot === "temperature_c")!;
    expect(temp).toMatchObject({ state: "required_missing", required: true });
    expect(temp.explanation).toContain("FEVER_NEONATAL");
    expect(r.prunedSlots.some((p) => p.slot === "temperature_c")).toBe(false);
    expect(r.decisionGraph.nodes.find((n) => n.id === "slot:temperature_c")?.status).toBe("required_missing");
    expect(r.missingRequired).toContain("temperature_c");
  });

  it("sin edad: la taquipnea depende de la banda (conditional), pero la bradipnea es decisiva a cualquier edad", () => {
    const r = evaluateWithCounterfactuals({ facts: [obs("temperature_c", 38.5)] });
    const rr = r.flippableSlots.find((f) => f.slot === "respiratory_rate")!;
    expect(rr.state).toBe("decisive");
    expect(rr.ruleId).toBe("RESP_BRADYPNEA_OR_APNEA");
    expect(rr.ruleIds).toContain("RESP_TACHYPNEA_UNDER_12M");
    expect(r.decisionGraph.nodes.find((n) => n.id === "rule:RESP_TACHYPNEA_UNDER_12M")?.status).toBe("conditional");
    expect(r.flippableSlots.find((f) => f.slot === "age_months")?.ruleId).toBe("FEVER_NEONATAL");
  });

  it("si el circuit breaker disparó, todos los faltantes se podan y el interrogatorio cierra", () => {
    const r = evaluateWithCounterfactuals({ facts: [obs("age_months", 8), obs("seizure", true)] });
    expect(r.verdict.status).toBe("tripped");
    expect(r.flippableSlots).toEqual([]);
    expect(r.prunedSlots).toEqual([]);
    expect(r.notAskedSlots.length).toBeGreaterThan(0);
    expect(r.notAskedSlots.every((p) => p.notAskedReason === "breaker_tripped")).toBe(true);
    expect(r.isTerminal).toBe(true);
    expect(r.canProceedToDiagnosis).toBe(false);
  });

  it("canProceedToDiagnosis solo con ready + C_READY_FOR_DX + requeridos completos + sin conflictos", () => {
    const done = evaluateWithCounterfactuals({ facts: calmInfant() });
    expect(done.isTerminal).toBe(true);
    expect(done.canProceedToDiagnosis).toBe(true);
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
    expect(r.isTerminal).toBe(false);
  });

  it("decisionGraph serializable con estados triggered / evaluated_clear / decisive / not_asked / open", () => {
    const r = evaluateWithCounterfactuals({ base: LUCAS_BASE, facts: [LUCAS_FACT_TEMP, LUCAS_FACT_RR] });
    const g = JSON.parse(JSON.stringify(r.decisionGraph)) as typeof r.decisionGraph;
    expect(g).toEqual(r.decisionGraph);
    const node = (id: string) => g.nodes.find((n) => n.id === id)!;
    expect(node("slot:intercostal_retractions").status).toBe("decisive");
    expect(node("rule:RESP_RETRACTIONS").status).toBe("decisive");
    expect(node("slot:respiratory_rate").status).toBe("evaluated_clear");
    expect(node("rule:RESP_TACHYPNEA_UNDER_12M").status).toBe("evaluated_clear");
    expect(node("rule:SEIZURE_ACTIVE_OR_RECENT").status).toBe("not_asked");
    expect(node("slot:seizure").status).toBe("not_asked");
    expect(node("verdict").status).toBe("open");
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
    // latencyMs que expone el veredicto: el mejor de 5 (una sola corrida mide también GC / carga del runner).
    expect(Math.min(...Array.from({ length: 5 }, () => evaluateWithCounterfactuals(input).verdict.latencyMs))).toBeLessThan(5);
  });
});
