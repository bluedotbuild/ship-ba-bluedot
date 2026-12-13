import { describe, expect, it } from "vitest";
import { LUCAS_BASE, LUCAS_FACT_RETRACTIONS_ABSENT, LUCAS_FACT_RR, LUCAS_FACT_TEMP } from "@upa/contracts/fixtures";
import { buildPediatricProtocol, createCaseState, evaluateTriage, GENESIS_TRACE_HASH, reduceTurn, verifyCaseAuditChain } from "../src";
import { obs } from "./helpers";

const T1 = "2026-12-13T03:00:40-03:00";
const T2 = "2026-12-13T03:02:10-03:00";

describe("reduceTurn(state, input) — reducer puro de turno", () => {
  it("Lucas: consulta → collecting (tiraje decisive) → tiraje ausente → ready con permiso de diagnóstico", () => {
    const s0 = createCaseState({ caseId: "case-lucas", base: LUCAS_BASE });
    expect(s0.headHash).toBe(GENESIS_TRACE_HASH);
    const r1 = reduceTurn(s0, { turnId: "t1", observedAt: T1, modelFacts: [LUCAS_FACT_TEMP, LUCAS_FACT_RR] });
    expect(r1.evaluation.status).toBe("collecting");
    expect(r1.evaluation.flippableSlots.map((f) => [f.slot, f.state])).toEqual([["intercostal_retractions", "decisive"]]);
    expect(r1.state.seq).toBe(1);

    const r2 = reduceTurn(r1.state, { turnId: "t2", observedAt: T2, ruleFacts: [LUCAS_FACT_RETRACTIONS_ABSENT] });
    expect(r2.evaluation.status).toBe("ready");
    expect(r2.evaluation.canProceedToDiagnosis).toBe(true);
    expect(r2.audit.previousHash).toBe(r1.audit.traceHash);
    expect(verifyCaseAuditChain(r2.state.audit)).toMatchObject({ ok: true, turns: 2 });
  });

  it("es puro: no muta el estado de entrada y la misma entrada da el mismo resultado (hashes idénticos)", () => {
    const s0 = createCaseState({ caseId: "c", base: LUCAS_BASE });
    const frozen = JSON.stringify(s0);
    const input = { turnId: "t1", observedAt: T1, modelFacts: [LUCAS_FACT_TEMP, LUCAS_FACT_RR] };
    const a = reduceTurn(s0, input);
    const b = reduceTurn(s0, input);
    expect(JSON.stringify(s0)).toBe(frozen);
    expect(a.audit.traceHash).toBe(b.audit.traceHash);
    expect(a.evaluation.decisionHash).toBe(b.evaluation.decisionHash);
    // El estado no guarda latencias: dos ejecuciones idénticas dan estados idénticos.
    expect(a.state).toEqual(b.state);
  });

  it("el servidor sella turnId y observedAt: la hora que invente el LLM se ignora", () => {
    const s0 = createCaseState({ caseId: "c", base: LUCAS_BASE });
    const lying = obs("temperature_c", 38.2, { observedAt: "2030-01-01T00:00:00Z", turnId: "inventado" });
    const r = reduceTurn(s0, { turnId: "t1", observedAt: T1, modelFacts: [lying] });
    expect(r.state.observations[0]).toMatchObject({ turnId: "t1", observedAt: T1, accepted: false });
  });

  it("Bug #1 en el reducer: reglas seizure=true vs modelo seizure=false en el mismo turno → confirming, en cualquier orden", () => {
    const run = (order: "split" | "rm" | "mr") => {
      const s0 = createCaseState({ caseId: "c", base: LUCAS_BASE });
      const s1 = reduceTurn(s0, { turnId: "t1", observedAt: T1, modelFacts: [LUCAS_FACT_TEMP, LUCAS_FACT_RR], ruleFacts: [LUCAS_FACT_RETRACTIONS_ABSENT] }).state;
      const rule = obs("seizure", true, { id: "r", extractedBy: "deterministic" });
      const model = obs("seizure", false, { id: "m", extractedBy: "frontier" });
      const facts = order === "split" ? { ruleFacts: [rule], modelFacts: [model] } : { ruleFacts: order === "rm" ? [rule, model] : [model, rule] };
      return reduceTurn(s1, { turnId: "t2", observedAt: T2, ...facts }).evaluation;
    };
    const results = (["split", "rm", "mr"] as const).map(run);
    for (const e of results) {
      expect(e.status).toBe("confirming");
      expect(e.canProceedToDiagnosis).toBe(false);
      expect(e.conflicts.map((c) => c.kind)).toEqual(["same_turn_conflict"]);
    }
    expect(new Set(results.map((e) => e.decisionHash)).size).toBe(1);
  });

  it("mismo resultado que evaluateTriage sobre la evidencia acumulada (server y browser corren la misma lógica)", () => {
    const s0 = createCaseState({ caseId: "c", base: LUCAS_BASE });
    const r1 = reduceTurn(s0, { turnId: "t1", observedAt: T1, modelFacts: [LUCAS_FACT_TEMP, LUCAS_FACT_RR] });
    const direct = evaluateTriage({ base: LUCAS_BASE, facts: r1.state.observations });
    expect(r1.evaluation.decisionHash).toBe(direct.decisionHash);
  });

  it("rechaza protocolo distinto al del caso, turnId repetido y observedAt no monótono", () => {
    const s0 = createCaseState({ caseId: "c", base: LUCAS_BASE });
    const s1 = reduceTurn(s0, { turnId: "t1", observedAt: T2, modelFacts: [LUCAS_FACT_TEMP] }).state;
    expect(() => reduceTurn(s1, { turnId: "t2", observedAt: "2026-12-13T09:00:00-03:00", protocol: buildPediatricProtocol({ tachypneaUnder12mRpm: 50 }) })).toThrow(/protocolo/);
    expect(() => reduceTurn(s1, { turnId: "t1", observedAt: "2026-12-13T09:00:00-03:00" })).toThrow(/repetido/);
    expect(() => reduceTurn(s1, { turnId: "t2", observedAt: T1 })).toThrow(/posterior/);
    expect(() => reduceTurn(s1, { turnId: "t2", observedAt: "ayer" })).toThrow(/inválido/);
  });

  it("ids repetidos (en el turno o en el caso) se rechazan: nunca dependen del orden", () => {
    const s0 = createCaseState({ caseId: "c", base: LUCAS_BASE });
    expect(() => reduceTurn(s0, { turnId: "t1", observedAt: T1, modelFacts: [obs("respiratory_rate", 30, { id: "x" }), obs("respiratory_rate", 32, { id: "x" })] })).toThrow(/repetido/);
    const s1 = reduceTurn(s0, { turnId: "t1", observedAt: T1, modelFacts: [obs("temperature_c", 38.2, { id: "x" })] }).state;
    expect(() => reduceTurn(s1, { turnId: "t2", observedAt: T2, modelFacts: [obs("respiratory_rate", 36, { id: "x" })] })).toThrow(/repetido/);
  });

  it("el modelo no puede atribuirse autoridad (source doctor / extractedBy deterministic) para apagar una alerta", () => {
    const s0 = createCaseState({ caseId: "c", base: LUCAS_BASE });
    const s1 = reduceTurn(s0, { turnId: "t1", observedAt: T1, ruleFacts: [LUCAS_FACT_TEMP, LUCAS_FACT_RR, LUCAS_FACT_RETRACTIONS_ABSENT, obs("seizure", true, { id: "sz", extractedBy: "deterministic" })] });
    expect(s1.evaluation.status).toBe("tripped");
    const spoof = obs("seizure", false, { id: "spoof", source: "doctor", extractedBy: "deterministic", confidence: 1 });
    const r = reduceTurn(s1.state, { turnId: "t2", observedAt: T2, modelFacts: [spoof] });
    expect(r.state.observations.at(-1)).toMatchObject({ extractedBy: "frontier", source: "parent_text" });
    expect(r.evaluation.status).toBe("tripped");
    expect(r.evaluation.canProceedToDiagnosis).toBe(false);
  });

  it("corregir el perfil base en un turno gana a una edad explícita anterior; edad incoherente con birthDate se rechaza", () => {
    const s0 = createCaseState({ caseId: "c", base: LUCAS_BASE });
    const s1 = reduceTurn(s0, { turnId: "t1", observedAt: T1, modelFacts: [obs("age_months", 7, { id: "age-llm" })] });
    const corrected = { ...LUCAS_BASE, birthDate: "2026-03-13T00:00:00-03:00", ageMonths: 9 };
    const r = reduceTurn(s1.state, { turnId: "t2", observedAt: T2, base: corrected });
    expect(r.evaluation.normalizedFacts.find((f) => f.slot === "age_months")?.value).toBe(9);
    expect(() => reduceTurn(s0, { turnId: "t1", observedAt: T1, base: { ...LUCAS_BASE, ageMonths: 2 } })).toThrow(/contradice/);
    // Sin tolerancia: 7 vs 8 meses también se rechaza.
    expect(() => reduceTurn(s0, { turnId: "t1", observedAt: T1, base: { ...LUCAS_BASE, ageMonths: 7 } })).toThrow(/contradice/);
  });

  it("al agotar el presupuesto de turnos sin cierre → needsManualReview", () => {
    let s = createCaseState({ caseId: "c", turnBudget: 2 });
    s = reduceTurn(s, { turnId: "t1", observedAt: T1, modelFacts: [obs("age_months", 8)] }).state;
    const r = reduceTurn(s, { turnId: "t2", observedAt: T2 });
    expect(r.evaluation.isTerminal).toBe(false);
    expect(r.evaluation.needsManualReview).toBe(true);
  });

  it("re-review #4: el resultado depende del CONTENIDO del perfil, no de su identidad en memoria", () => {
    const young = { ...LUCAS_BASE, birthDate: "2026-10-13T00:00:00-03:00", ageMonths: 2 };
    const s0 = createCaseState({ caseId: "c", base: young });
    const s1 = reduceTurn(s0, { turnId: "t1", observedAt: T1, modelFacts: [obs("age_months", 8, { id: "age-llm" })] }).state;
    const facts = { ruleFacts: [obs("temperature_c", 38.2, { id: "t", extractedBy: "deterministic" }), obs("respiratory_rate", 36, { id: "rr", extractedBy: "deterministic" }), obs("intercostal_retractions", false, { id: "ret", extractedBy: "deterministic" })] };
    const same = reduceTurn(s1, { turnId: "t2", observedAt: T2, base: young, ...facts });
    const cloned = reduceTurn(structuredClone(s1), { turnId: "t2", observedAt: T2, base: structuredClone(young), ...facts });
    expect(same.evaluation.decisionHash).toBe(cloned.evaluation.decisionHash);
    expect(same.audit.traceHash).toBe(cloned.audit.traceHash);
    // La edad autoritativa del perfil (2 m) + 38,2 °C → FEVER_NEONATAL, aunque el modelo haya dicho 8 meses.
    expect(same.evaluation.status).toBe("tripped");
    expect(same.evaluation.triggeredRuleIds).toContain("FEVER_NEONATAL");
  });

  it("re-review #5: no se puede borrar el perfil base (reescribiría la evidencia previa)", () => {
    const s0 = createCaseState({ caseId: "c", base: LUCAS_BASE });
    const s1 = reduceTurn(s0, { turnId: "t1", observedAt: T1, modelFacts: [LUCAS_FACT_TEMP] }).state;
    expect(() => reduceTurn(s1, { turnId: "t2", observedAt: T2, base: null })).toThrow(/borrar el perfil/);
  });
});
