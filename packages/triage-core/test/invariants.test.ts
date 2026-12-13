import { describe, expect, it } from "vitest";
import type { FactSlotId, SlotObservation } from "@upa/contracts";
import { evaluateTriage, evaluateWithCounterfactuals, mergeRuleAndModelFacts } from "../src";
import { calmInfant, obs } from "./helpers";

const T1 = "2026-12-13T03:00:00-03:00";
const T2 = "2026-12-13T03:05:00-03:00";

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  return items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));
}

/** Slots booleanos cuyo valor true dispara una regla por sí solo. */
const ALERT_SLOTS: FactSlotId[] = ["seizure", "cyanosis", "intercostal_retractions", "grunting", "feeding_refusal_or_lethargy", "nonblanching_rash"];

describe("Bug #1 — conflicto en el mismo turno y veto irrevocable", () => {
  for (const slot of ALERT_SLOTS) {
    it(slot + ": [ruleFact, modelFact] y [modelFact, ruleFact] dan resultado idéntico y nunca ready", () => {
      const rest = calmInfant().filter((f) => f.slot !== slot);
      const ruleFact = obs(slot, true, { id: "rule-" + slot, extractedBy: "deterministic", confidence: 0.95, turnId: "t1", observedAt: T1 });
      const modelFact = obs(slot, false, { id: "model-" + slot, extractedBy: "frontier", confidence: 0.95, turnId: "t1", observedAt: T1 });
      const results = permutations([ruleFact, modelFact]).map((pair) => evaluateTriage({ facts: [...rest, ...pair] }));
      for (const e of results) {
        expect(e.status).not.toBe("ready");
        expect(e.canProceedToDiagnosis).toBe(false);
        expect(e.status).toBe("confirming");
        expect(e.conflicts.map((c) => c.kind)).toEqual(["same_turn_conflict"]);
        expect(e.conflicts[0]!.heldValue).toBe(true);
        expect(e.verdict.potentialRuleId).not.toBeNull();
      }
      expect(new Set(results.map((e) => e.decisionHash)).size).toBe(1);
      expect(new Set(results.map((e) => JSON.stringify({ ...e.verdict, latencyMs: 0 }))).size).toBe(1);
    });
  }

  it("todas las permutaciones de 3 observaciones (reglas, modelo y duplicado del modelo) dan el mismo hash", () => {
    const rest = calmInfant();
    const a = obs("seizure", true, { id: "a", extractedBy: "deterministic", confidence: 0.95, observedAt: T1 });
    const b = obs("seizure", false, { id: "b", extractedBy: "frontier", confidence: 0.99, observedAt: T1 });
    const c = obs("seizure", false, { id: "c", extractedBy: "local-slm", confidence: 0.97, observedAt: T1 });
    const hashes = permutations([a, b, c]).map((p) => evaluateTriage({ facts: [...rest, ...p] }));
    expect(hashes).toHaveLength(6);
    expect(new Set(hashes.map((e) => e.decisionHash)).size).toBe(1);
    expect(hashes.every((e) => e.status === "confirming")).toBe(true);
  });

  it("empate exacto de confianza no decide: conflicto, no 'el último del array'", () => {
    const rest = calmInfant();
    for (const conf of [0.5, 0.75, 0.95, 1]) {
      const r = obs("seizure", true, { id: "r", extractedBy: "deterministic", confidence: conf, observedAt: T1 });
      const m = obs("seizure", false, { id: "m", extractedBy: "frontier", confidence: conf, observedAt: T1 });
      expect(evaluateTriage({ facts: [...rest, r, m] }).decisionHash).toBe(evaluateTriage({ facts: [...rest, m, r] }).decisionHash);
      expect(evaluateTriage({ facts: [...rest, r, m] }).status).not.toBe("ready");
    }
  });

  it("merge alinea el observedAt del modelo al del turno (servidor), así el conflicto se detecta aunque el LLM invente la hora", () => {
    const r = obs("seizure", true, { id: "r", extractedBy: "deterministic", turnId: "t1", observedAt: T1 });
    const m = obs("seizure", false, { id: "m", extractedBy: "frontier", turnId: "t1", observedAt: T2 });
    const merged = mergeRuleAndModelFacts([r], [m]);
    expect(merged.facts.every((f) => f.observedAt === T1)).toBe(true);
    expect(merged.conflicts).toHaveLength(1);
    expect(evaluateTriage({ facts: [...calmInfant(), ...merged.facts] }).status).toBe("confirming");
  });

  it("un breaker ya disparado no se apaga con el modelo en un turno posterior (ni con un conflicto)", () => {
    const rest = calmInfant();
    const tripped = obs("seizure", true, { id: "t1", extractedBy: "frontier", observedAt: T1 });
    const modelNo = obs("seizure", false, { id: "t2-model", extractedBy: "frontier", confidence: 0.99, observedAt: T2 });
    const ruleNo = obs("seizure", false, { id: "t2-rule", extractedBy: "deterministic", observedAt: T2 });
    const modelYes = obs("seizure", true, { id: "t2-model-yes", extractedBy: "local-slm", observedAt: T2 });

    const onlyModel = evaluateTriage({ facts: [...rest, tripped, modelNo] });
    expect(onlyModel.status).toBe("tripped");
    expect(onlyModel.conflicts[0]).toMatchObject({ kind: "model_downgrade_blocked", heldValue: true });

    const conflictAfter = evaluateTriage({ facts: [...rest, tripped, ruleNo, modelYes] });
    expect(conflictAfter.status).toBe("tripped");
    expect(conflictAfter.conflicts[0]!.kind).toBe("model_downgrade_blocked");

    // Evidencia autoritativa (reglas / medición / pediatra) sí puede corregir.
    const authoritative = evaluateTriage({ facts: [...rest, tripped, ruleNo] });
    expect(authoritative.status).toBe("ready");
    expect(authoritative.conflicts).toEqual([]);
  });

  it("entre turnos distintos gana el más reciente aunque tenga menos confianza", () => {
    const rest = calmInfant();
    const old = obs("seizure", false, { id: "old", extractedBy: "deterministic", confidence: 0.99, observedAt: T1 });
    const recent = obs("seizure", true, { id: "new", extractedBy: "frontier", confidence: 0.8, observedAt: T2 });
    for (const facts of [[...rest, old, recent], [...rest, recent, old]]) {
      expect(evaluateTriage({ facts }).verdict.triggeredRuleId).toBe("SEIZURE_ACTIVE_OR_RECENT");
    }
  });

  it("un duplicado del modelo no sube la confianza: hecho crítico de reglas con 0,6 sigue pendiente", () => {
    const r = obs("cyanosis", true, { id: "r", extractedBy: "deterministic", confidence: 0.6, turnId: "t1", observedAt: T1 });
    const m = obs("cyanosis", true, { id: "m", extractedBy: "frontier", confidence: 0.99, turnId: "t1", observedAt: T1 });
    const merged = mergeRuleAndModelFacts([r], [m]);
    const e = evaluateTriage({ facts: [...calmInfant(), ...merged.facts] });
    expect(e.status).toBe("confirming");
    // Y aunque ambos lleguen al motor sin merge, gana la evidencia autoritativa (0,6) y se confirma.
    expect(evaluateTriage({ facts: [...calmInfant(), r, m] }).status).toBe("confirming");
  });
});

describe("Bug #3 — cierre determinístico, contrafactuales en 3 estados y rangos fisiológicos", () => {
  it("respiratory_rate = -1 se rechaza: nunca ready", () => {
    const facts: SlotObservation[] = [...calmInfant().filter((f) => f.slot !== "respiratory_rate"), obs("respiratory_rate", -1)];
    const e = evaluateTriage({ facts });
    expect(e.status).toBe("collecting");
    expect(e.missingRequired).toEqual(["respiratory_rate"]);
    expect(e.resolutions.find((r) => r.slot === "respiratory_rate")?.rejectedIds).toHaveLength(1);
    expect(e.canProceedToDiagnosis).toBe(false);
  });

  it("temperatura 50 °C o 31 °C fuera de rango no cuentan", () => {
    for (const temp of [50, 31]) {
      const e = evaluateTriage({ facts: [...calmInfant().filter((f) => f.slot !== "temperature_c"), obs("temperature_c", temp)] });
      expect(e.missingRequired).toEqual(["temperature_c"]);
    }
  });

  it("Lucas sin temperatura: flippable vacío pero NO ready, temperatura required_missing (no podada)", () => {
    const e = evaluateWithCounterfactuals({ facts: calmInfant().filter((f) => f.slot !== "temperature_c") });
    expect(e.flippableSlots).toEqual([]);
    expect(e.missingRequired).toEqual(["temperature_c"]);
    expect(e.status).toBe("collecting");
    expect(e.isTerminal).toBe(false);
    expect(e.canProceedToDiagnosis).toBe(false);
    expect(e.counterfactuals.find((c) => c.slot === "temperature_c")?.state).toBe("required_missing");
    expect(e.prunedSlots.map((p) => p.slot)).not.toContain("temperature_c");
  });

  it("ningún slot requerido faltante aparece jamás como pruned (barrido de casos)", () => {
    const required: FactSlotId[] = ["age_months", "temperature_c", "respiratory_rate", "intercostal_retractions"];
    for (const drop of required) {
      for (const age of [1, 8, 18, 72]) {
        const e = evaluateWithCounterfactuals({ facts: calmInfant({ age }).filter((f) => f.slot !== drop) });
        for (const p of e.prunedSlots) expect(required).not.toContain(p.slot);
        expect(e.decisionGraph.nodes.filter((n) => n.slot && required.includes(n.slot) && n.status === "pruned")).toEqual([]);
      }
    }
  });

  it("no_tears = false con dry_mouth pedido → dry_mouth PODADO (esa combinación ya está descartada)", () => {
    const e = evaluateWithCounterfactuals({ facts: [...calmInfant(), obs("no_tears", false)], screenSlots: ["dry_mouth"] });
    expect(e.flippableSlots.map((f) => f.slot)).not.toContain("dry_mouth");
    expect(e.counterfactuals.find((c) => c.slot === "dry_mouth")?.state).toBe("pruned");
    expect(e.status).toBe("ready");
  });

  it("dry_mouth pedido sin no_tears → conditional (necesita no_tears); hours_without_urine → decisive", () => {
    const e = evaluateWithCounterfactuals({ facts: calmInfant(), screenSlots: ["dry_mouth", "hours_without_urine"] });
    const dry = e.flippableSlots.find((f) => f.slot === "dry_mouth")!;
    expect(dry).toMatchObject({ state: "conditional", alsoNeeds: ["no_tears"], ruleId: "DEHYDRATION_SEVERE" });
    const urine = e.flippableSlots.find((f) => f.slot === "hours_without_urine")!;
    expect(urine).toMatchObject({ state: "decisive", adverseValue: 8 });
  });

  it("los 13 slots de reporte espontáneo se muestran como «No interrogados», nunca como descartados", () => {
    const e = evaluateWithCounterfactuals({ facts: calmInfant() });
    expect(e.status).toBe("ready");
    expect(e.notAskedSlots).toHaveLength(13);
    for (const n of e.notAskedSlots) {
      expect(n.explanation).toMatch(/No interrogado/);
      expect(n.explanation.toLowerCase()).not.toContain("descartad" + "o:");
    }
  });

  it("canProceedToDiagnosis exige ready + C_READY_FOR_DX + completo + 0 conflictos", () => {
    const ready = evaluateTriage({ facts: calmInfant() });
    expect(ready.canProceedToDiagnosis).toBe(true);
    const conflict = evaluateTriage({
      facts: [
        ...calmInfant(),
        obs("grunting", false, { id: "r", extractedBy: "deterministic", observedAt: T2 }),
        obs("grunting", true, { id: "m", extractedBy: "frontier", observedAt: T2 }),
      ],
    });
    expect(conflict.canProceedToDiagnosis).toBe(false);
    // Conflicto entre valores NO peligrosos también bloquea el cierre (nunca ready con conflicto).
    const benign = evaluateTriage({
      facts: [
        ...calmInfant().filter((f) => f.slot !== "respiratory_rate"),
        obs("respiratory_rate", 30, { id: "r1", extractedBy: "deterministic", observedAt: T2 }),
        obs("respiratory_rate", 32, { id: "m1", extractedBy: "frontier", observedAt: T2 }),
      ],
    });
    expect(benign.status).toBe("confirming");
    expect(benign.canProceedToDiagnosis).toBe(false);
  });

  it("presupuesto de 8 turnos sin cierre → needsManualReview", () => {
    const e = evaluateTriage({ facts: [obs("age_months", 8)], turnsUsed: 8, turnBudget: 8 });
    expect(e.isTerminal).toBe(false);
    expect(e.needsManualReview).toBe(true);
    expect(evaluateTriage({ facts: calmInfant(), turnsUsed: 8 }).needsManualReview).toBe(false);
  });
});
