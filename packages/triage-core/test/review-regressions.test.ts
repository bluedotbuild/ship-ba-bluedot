import { describe, expect, it } from "vitest";
import type { SlotObservation } from "@upa/contracts";
import { LUCAS_BASE } from "@upa/contracts/fixtures";
import { PEDIATRIC_PROTOCOL, buildPediatricProtocol, createCaseState, evaluateTriage, evaluateWithCounterfactuals, mergeRuleAndModelFacts, reduceTurn, verifyCaseAuditChain, type TriageProtocol } from "../src";
import { calmInfant, obs } from "./helpers";

/** Regresiones de cada reproducción del review de GPT-6.3-Astra (high) sobre el PR #3. */
const T1 = "2026-12-13T03:00:00-03:00";
const T2 = "2026-12-13T03:10:00-03:00";
const rule = (slot: SlotObservation["slot"], value: SlotObservation["value"], o: Partial<SlotObservation> = {}) =>
  obs(slot, value, { extractedBy: "deterministic", observedAt: T1, ...o });
const model = (slot: SlotObservation["slot"], value: SlotObservation["value"], o: Partial<SlotObservation> = {}) =>
  obs(slot, value, { extractedBy: "frontier", observedAt: T2, ...o });
const authCalm = (o: Parameters<typeof calmInfant>[0] = {}) => calmInfant(o).map((f) => ({ ...f, extractedBy: "deterministic" as const, observedAt: T1 }));

describe("P0 — el modelo no puede apagar una urgencia", () => {
  it("#1 regla compuesta: edad 2 m + 39 °C (reglas) → edad 8 m + 37 °C (modelo) sigue tripped", () => {
    const facts = [...authCalm({ age: 2, temp: 39 }), model("age_months", 8), model("temperature_c", 37)];
    const e = evaluateTriage({ facts });
    expect(e.status).toBe("tripped");
    expect(e.triggeredRuleIds).toContain("FEVER_NEONATAL");
    expect(e.conflicts.map((c) => c.kind)).toEqual(["model_downgrade_blocked", "model_downgrade_blocked"]);
    expect(e.canProceedToDiagnosis).toBe(false);
  });

  it("#1 regla compuesta: dry_mouth + no_tears (reglas) → ambos false (modelo) sigue tripped", () => {
    const facts = [...authCalm(), rule("dry_mouth", true), rule("no_tears", true), model("dry_mouth", false), model("no_tears", false)];
    expect(evaluateTriage({ facts }).status).toBe("tripped");
  });

  it("#1 regla compuesta: 15 m + FR 45 (reglas) → 8 m + FR 35 (modelo) sigue tripped", () => {
    const facts = [...authCalm({ age: 15, rr: 45 }), model("age_months", 8), model("respiratory_rate", 35)];
    expect(evaluateTriage({ facts }).status).toBe("tripped");
  });

  it("#1 la evidencia autoritativa sí puede apagar la alerta compuesta", () => {
    const facts = [...authCalm({ age: 2, temp: 39 }), rule("temperature_c", 37, { observedAt: T2 })];
    const e = evaluateTriage({ facts });
    expect(e.status).toBe("ready");
    expect(e.conflicts).toEqual([]);
  });

  it("#3 un conflicto obligatorio no desaparece ante otra afirmación del modelo", () => {
    const facts = [...authCalm(), rule("seizure", true), obs("seizure", false, { extractedBy: "frontier", observedAt: T1 }), model("seizure", false)];
    const e = evaluateTriage({ facts });
    expect(e.status).toBe("confirming");
    expect(e.conflicts.map((c) => c.kind)).toEqual(["same_turn_conflict"]);
    // Una confirmación autoritativa (botón sí/no, extractor por reglas) sí lo cierra.
    const ok = evaluateTriage({ facts: [...facts, rule("seizure", false, { observedAt: "2026-12-13T03:20:00-03:00" })] });
    expect(ok.status).toBe("ready");
  });

  it("#4 un duplicado posterior de baja confianza no degrada una alerta", () => {
    const facts = [...authCalm(), rule("seizure", true, { confidence: 0.95 }), model("seizure", true, { confidence: 0.4 })];
    const e = evaluateTriage({ facts });
    expect(e.status).toBe("tripped");
    expect(e.verdict.urgentGuidance).not.toBeNull();
  });

  it("#5 respiratory_rate = 0 (o ≤ 10) nunca completa el caso como normal: escala por bradipnea/apnea", () => {
    for (const rr of [0, 6, 10]) {
      const e = evaluateTriage({ facts: calmInfant({ rr }) });
      expect(e.status).toBe("tripped");
      expect(e.verdict.triggeredRuleId).toBe("RESP_BRADYPNEA_OR_APNEA");
      expect(e.canProceedToDiagnosis).toBe(false);
    }
    expect(evaluateTriage({ facts: calmInfant({ rr: 11 }) }).status).toBe("ready");
  });
});

describe("P1 / P2 del review", () => {
  it("#6 merge rechaza un turno con dos instantes distintos (en vez de depender del orden)", () => {
    const a = rule("temperature_c", 38, { turnId: "t1", observedAt: "2026-12-13T07:00:00-03:00" });
    const b = rule("seizure", false, { turnId: "t1", observedAt: "2026-12-13T08:00:00-03:00" });
    const m = model("seizure", true, { turnId: "t1" });
    expect(() => mergeRuleAndModelFacts([a, b], [m])).toThrow(/más de un observedAt/);
    expect(() => mergeRuleAndModelFacts([b, a], [m])).toThrow(/más de un observedAt/);
  });

  it("#8 una medición nueva inválida no permite cerrar con la vieja", () => {
    const facts = [...authCalm(), rule("respiratory_rate", 141, { observedAt: T2 })];
    const e = evaluateTriage({ facts });
    expect(e.status).toBe("collecting");
    expect(e.missingRequired).toEqual(["respiratory_rate"]);
  });

  it("#8 …pero tampoco apaga una alerta disparada", () => {
    const facts = [...authCalm({ rr: 64 }), rule("respiratory_rate", 141, { observedAt: T2 })];
    expect(evaluateTriage({ facts }).status).toBe("tripped");
  });

  it("#12 un protocolo mutable no reutiliza índices viejos (mismo SHA → misma decisión)", () => {
    const copy = JSON.parse(JSON.stringify(PEDIATRIC_PROTOCOL)) as { rules: unknown[] } & TriageProtocol;
    const seizureRule = copy.rules[0];
    copy.rules.splice(0, 1);
    const facts = [...calmInfant(), obs("seizure", true, { confidence: 0.5 })];
    evaluateTriage({ protocol: copy, facts });
    copy.rules.unshift(seizureRule);
    const reused = evaluateTriage({ protocol: copy, facts });
    const fresh = evaluateTriage({ protocol: JSON.parse(JSON.stringify(copy)) as TriageProtocol, facts });
    expect(reused.decisionHash).toBe(fresh.decisionHash);
    expect(reused.status).toBe("confirming");
  });

  it("#14 mismo id, mismo turno, valores distintos → mismo hash en cualquier orden", () => {
    const a = obs("respiratory_rate", 30, { id: "dup", extractedBy: "frontier", observedAt: T2 });
    const b = obs("respiratory_rate", 32, { id: "dup", extractedBy: "frontier", observedAt: T2 });
    const rest = authCalm().filter((f) => f.slot !== "respiratory_rate");
    expect(evaluateTriage({ facts: [...rest, a, b] }).decisionHash).toBe(evaluateTriage({ facts: [...rest, b, a] }).decisionHash);
  });

  it("P2 grafo: con hours_without_urine = 9 y dry_mouth = false, la arista de boca seca NO figura como triggered", () => {
    const g = evaluateWithCounterfactuals({ facts: [...calmInfant(), obs("hours_without_urine", 9), obs("dry_mouth", false)] }).decisionGraph;
    expect(g.edges.find((e) => e.id === "slot:dry_mouth->rule:DEHYDRATION_SEVERE")?.status).toBe("evaluated_clear");
    expect(g.edges.find((e) => e.id === "slot:hours_without_urine->rule:DEHYDRATION_SEVERE")?.status).toBe("triggered");
  });

  it("P2 umbrales fuera del dominio fisiológico se rechazan al construir el protocolo", () => {
    expect(() => buildPediatricProtocol({ anuriaHours: 169 })).toThrow(/rango fisiológico/);
    expect(() => buildPediatricProtocol({ tachypneaUnder12mRpm: 141 })).toThrow(/rango fisiológico/);
  });

  it("P2 resoluciones coherentes: winner.accepted refleja el estado resuelto", () => {
    const e = evaluateTriage({ facts: calmInfant() });
    for (const r of e.resolutions) if (r.status === "accepted") expect(r.winner?.accepted).toBe(true);
  });
});

describe("re-review de GPT-6.3-Astra (high) — hallazgos nuevos", () => {
  const T3 = "2026-12-13T03:20:00-03:00";
  it("#1 una alerta que nace en el turno actual no la tapa el modelo en el mismo turno", () => {
    const facts = [...authCalm({ age: 2, temp: 37 }), rule("temperature_c", 39, { observedAt: T2 }), model("age_months", 8)];
    const e = evaluateTriage({ facts });
    expect(e.status).toBe("tripped");
    expect(e.triggeredRuleIds).toContain("FEVER_NEONATAL");
  });

  it("#2 el veto no descarta una urgencia nueva distinta, y luego el modelo tampoco la apaga", () => {
    const t1 = authCalm({ age: 15, rr: 45 });
    const t2 = [rule("age_months", 8, { observedAt: T2 }), model("respiratory_rate", 65)];
    const e2 = evaluateTriage({ facts: [...t1, ...t2] });
    expect(e2.status).toBe("tripped");
    expect(e2.triggeredRuleIds).toContain("RESP_TACHYPNEA_UNDER_12M");
    const e3 = evaluateTriage({ facts: [...t1, ...t2, model("respiratory_rate", 36, { observedAt: T3 })] });
    expect(e3.status).toBe("tripped");
    expect(e3.canProceedToDiagnosis).toBe(false);
    // FR 0 informada por el modelo también es urgencia.
    expect(evaluateTriage({ facts: [...t1, rule("age_months", 8, { observedAt: T2 }), model("respiratory_rate", 0)] }).status).toBe("tripped");
  });

  it("#3 una rama de deshidratación no oculta que otra se apagó sin evidencia autoritativa", () => {
    const facts = [
      ...authCalm(),
      rule("dry_mouth", true), rule("no_tears", true), rule("hours_without_urine", 9),
      model("dry_mouth", false),
      rule("hours_without_urine", 1, { observedAt: T3 }),
    ];
    const e = evaluateTriage({ facts });
    expect(e.status).toBe("tripped");
    expect(e.conflicts).toMatchObject([{ slot: "dry_mouth", kind: "model_downgrade_blocked", heldValue: true }]);
  });

  it("P1 una medición inválida no borra una confirmación pendiente", () => {
    const facts = [...authCalm(), rule("hours_without_urine", 9, { confidence: 0.4 }), rule("hours_without_urine", 169, { observedAt: T2 })];
    expect(evaluateTriage({ facts }).status).toBe("confirming");
  });

  it("P1 conflicto evaluado con el contexto del mismo turno: sostiene FR 65 a los 8 meses", () => {
    const facts = [
      ...authCalm().filter((f) => f.slot !== "respiratory_rate" && f.slot !== "age_months"),
      rule("age_months", 8, { observedAt: T2 }),
      rule("respiratory_rate", 36, { observedAt: T2 }),
      model("respiratory_rate", 65),
    ];
    const e = evaluateTriage({ facts });
    expect(e.conflicts[0]).toMatchObject({ slot: "respiratory_rate", heldValue: 65 });
    expect(e.verdict.potentialRuleId).toBe("RESP_TACHYPNEA_UNDER_12M");
  });
});


describe("review-v3 de GPT-6.3-Astra (high)", () => {
  const T3 = "2026-12-13T03:20:00-03:00";

  it("P0 cambiar solo el peso del perfil no re-afirma la edad ni apaga una alerta", () => {
    const s0 = createCaseState({ caseId: "c-peso", base: LUCAS_BASE });
    const r1 = reduceTurn(s0, {
      turnId: "t1", observedAt: T1,
      ruleFacts: [rule("age_months", 2), rule("temperature_c", 39), rule("respiratory_rate", 36), rule("intercostal_retractions", false)],
    });
    expect(r1.evaluation.status).toBe("tripped");
    const r2 = reduceTurn(r1.state, { turnId: "t2", observedAt: T2, modelFacts: [model("temperature_c", 37)] });
    expect(r2.evaluation.status).toBe("tripped");
    const r3 = reduceTurn(r2.state, { turnId: "t3", observedAt: T3, base: { ...LUCAS_BASE, weightKg: 9 } });
    expect(r3.audit.input.ruleFacts).toEqual([]);
    expect(r3.evaluation.status).toBe("tripped");
    expect(r3.evaluation.canProceedToDiagnosis).toBe(false);
    expect(verifyCaseAuditChain(r3.state.audit, { protocol: PEDIATRIC_PROTOCOL }).ok).toBe(true);
  });

  it("P0 el modelo no impide que nazca una alerta contradiciendo la edad autoritativa en el mismo turno", () => {
    const base = [rule("age_months", 2, { source: "base_profile" }), rule("respiratory_rate", 36), rule("intercostal_retractions", false)];
    expect(evaluateTriage({ facts: [...base, model("temperature_c", 39)] }).status).toBe("tripped");
    const e = evaluateTriage({ facts: [...base, model("temperature_c", 39), model("age_months", 8)] });
    expect(e.status).toBe("tripped");
    expect(e.triggeredRuleIds).toContain("FEVER_NEONATAL");
    expect(e.canProceedToDiagnosis).toBe(false);
    // La corrección autoritativa de la edad sí la apaga.
    expect(evaluateTriage({ facts: [...base, model("temperature_c", 39), rule("age_months", 8, { observedAt: T3 })] }).status).toBe("ready");
  });

  it("P1 el reducer rechaza un id ya usado por un duplicado del modelo (mismo universo que el verificador)", () => {
    const s0 = createCaseState({ caseId: "c-dup", base: LUCAS_BASE });
    const r1 = reduceTurn(s0, { turnId: "t1", observedAt: T1, ruleFacts: [rule("temperature_c", 37, { id: "r-t" })], modelFacts: [model("temperature_c", 37, { id: "dup" })] });
    expect(() => reduceTurn(r1.state, { turnId: "t2", observedAt: T2, modelFacts: [model("seizure", false, { id: "dup" })] })).toThrow(/repetido/);
  });

  it("P1 el verificador rechaza eliminar una pregunta de screening", () => {
    const s0 = createCaseState({ caseId: "c-screen", base: LUCAS_BASE, screenSlots: ["seizure"] });
    const r1 = reduceTurn(s0, { turnId: "t1", observedAt: T1, modelFacts: [model("temperature_c", 37)] });
    const r2 = reduceTurn(r1.state, { turnId: "t2", observedAt: T2, modelFacts: [model("respiratory_rate", 36)] });
    const tampered = structuredClone(r2.state.audit) as typeof r2.state.audit;
    (tampered[1]!.input as unknown as { screenSlots: string[] }).screenSlots = [];
    const v = verifyCaseAuditChain(tampered);
    expect(v).toMatchObject({ ok: false, index: 1, field: "structure" });
  });

  it("P1 observedAt sin zona horaria explícita se rechaza (no depende del TZ del runtime)", () => {
    const s0 = createCaseState({ caseId: "c-tz", base: LUCAS_BASE });
    expect(() => reduceTurn(s0, { turnId: "t1", observedAt: "2026-12-13T03:00:00", modelFacts: [model("temperature_c", 37)] })).toThrow(/zona horaria/);
  });
});


describe("review-v4 de GPT-6.3-Astra (high)", () => {
  const T3 = "2026-12-13T03:20:00-03:00";
  it("P0 el modelo no impide que nazca la alerta aunque el valor autoritativo previo de temperatura sea normal", () => {
    const facts = [
      rule("age_months", 2, { source: "base_profile", observedAt: "2026-10-13T00:00:00-03:00" }),
      rule("temperature_c", 37), rule("respiratory_rate", 36),
      rule("intercostal_retractions", false, { observedAt: T2 }),
      model("temperature_c", 39), model("age_months", 8),
    ];
    const e = evaluateTriage({ facts });
    expect(e.status).toBe("tripped");
    expect(e.triggeredRuleIds).toContain("FEVER_NEONATAL");
    expect(e.canProceedToDiagnosis).toBe(false);
    // Una medición autoritativa de temperatura normal sí la corrige.
    expect(evaluateTriage({ facts: [...facts, rule("temperature_c", 37, { observedAt: T3 })] }).triggeredRuleIds).not.toContain("FEVER_NEONATAL");
  });

  it("P0 reformatear birthDate (mismo instante) no genera evidencia de edad ni apaga la alerta", () => {
    const s0 = createCaseState({ caseId: "c-fmt", base: LUCAS_BASE });
    const r1 = reduceTurn(s0, {
      turnId: "t1", observedAt: T1,
      ruleFacts: [rule("age_months", 2), rule("temperature_c", 39), rule("respiratory_rate", 36), rule("intercostal_retractions", false)],
    });
    const r2 = reduceTurn(r1.state, { turnId: "t2", observedAt: T2, modelFacts: [model("temperature_c", 37)] });
    const r3 = reduceTurn(r2.state, { turnId: "t3", observedAt: T3, base: { ...LUCAS_BASE, birthDate: new Date(Date.parse(LUCAS_BASE.birthDate)).toISOString() } });
    expect(r3.audit.input.ruleFacts).toEqual([]);
    expect(r3.evaluation.status).toBe("tripped");
    expect(verifyCaseAuditChain(r3.state.audit, { protocol: PEDIATRIC_PROTOCOL }).ok).toBe(true);
  });
});


describe("review-v5 de GPT-6.3-Astra (high)", () => {
  it("P0 el modelo no puede eliminar una confirmación decisiva bajando un dato autoritativo", () => {
    const T3 = "2026-12-13T03:20:00-03:00";
    const t1 = [...authCalm({ temp: 37 }), rule("dry_mouth", true), rule("no_tears", true, { confidence: 0.4 })];
    expect(evaluateTriage({ facts: t1 }).status).toBe("confirming");
    const t2 = [...t1, model("dry_mouth", false)];
    const e2 = evaluateTriage({ facts: t2 });
    expect(e2.status).not.toBe("ready");
    expect(e2.canProceedToDiagnosis).toBe(false);
    expect(e2.conflicts.map((c) => [c.slot, c.kind])).toContainEqual(["dry_mouth", "model_downgrade_blocked"]);
    expect(evaluateTriage({ facts: [...t2, rule("no_tears", true, { observedAt: T3 })] }).status).toBe("tripped");
    // La corrección autoritativa sí baja el dato.
    expect(evaluateTriage({ facts: [...t1, rule("dry_mouth", false, { observedAt: T2 })] }).conflicts).toEqual([]);
  });
});


describe("review-v6 de GPT-6.3-Astra (high)", () => {
  it("P0 un duplicado del modelo no habilita un downgrade posterior del dato autoritativo", () => {
    const T3 = "2026-12-13T03:20:00-03:00";
    const t1 = [...authCalm({ temp: 37 }), rule("dry_mouth", true), rule("no_tears", true, { confidence: 0.4 })];
    const t2 = [...t1, model("dry_mouth", true)];
    expect(evaluateTriage({ facts: t2 }).status).toBe("confirming");
    const e3 = evaluateTriage({ facts: [...t2, model("dry_mouth", false, { observedAt: T3 })] });
    expect(e3.status).not.toBe("ready");
    expect(e3.canProceedToDiagnosis).toBe(false);
    expect(e3.conflicts.map((c) => [c.slot, c.kind])).toContainEqual(["dry_mouth", "model_downgrade_blocked"]);
  });
});


describe("review-v7 de GPT-6.3-Astra (high)", () => {
  it("P0 el modelo tampoco puede bajar su propio dato previo y podar una pregunta decisiva", () => {
    const facts = [...authCalm({ temp: 37 }), model("dry_mouth", true, { observedAt: T1 }), rule("no_tears", true, { confidence: 0.4 })];
    expect(evaluateTriage({ facts }).status).toBe("confirming");
    const e2 = evaluateTriage({ facts: [...facts, model("dry_mouth", false)] });
    expect(e2.status).not.toBe("ready");
    expect(e2.canProceedToDiagnosis).toBe(false);
    // Una confirmación autoritativa sí lo resuelve.
    const ok = evaluateTriage({ facts: [...facts, model("dry_mouth", false), rule("dry_mouth", false, { observedAt: "2026-12-13T03:20:00-03:00" })] });
    expect(ok.conflicts).toEqual([]);
  });
});


describe("review-v8 de GPT-6.3-Astra (high)", () => {
  const T0 = "2026-12-13T02:50:00-03:00";
  const T3 = "2026-12-13T03:20:00-03:00";
  it("P0 el guard compara contra el valor vigente aunque haya un ancla autoritativa anterior distinta", () => {
    const facts = [
      rule("dry_mouth", false, { observedAt: T0 }),
      ...authCalm({ temp: 37 }), model("dry_mouth", true, { observedAt: T1 }), rule("no_tears", true, { confidence: 0.4 }),
    ];
    expect(evaluateTriage({ facts }).status).toBe("confirming");
    const e = evaluateTriage({ facts: [...facts, model("dry_mouth", false)] });
    expect(e.status).not.toBe("ready");
    expect(e.canProceedToDiagnosis).toBe(false);
  });

  it("P0 un duplicado del modelo de baja confianza no borra el ancla", () => {
    const facts = [
      ...authCalm({ temp: 37 }), model("dry_mouth", true, { observedAt: T1 }), rule("no_tears", true, { confidence: 0.4 }),
      model("dry_mouth", true, { confidence: 0.3 }),
    ];
    const e = evaluateTriage({ facts: [...facts, model("dry_mouth", false, { observedAt: T3 })] });
    expect(e.status).not.toBe("ready");
    expect(e.canProceedToDiagnosis).toBe(false);
  });
});


describe("review-v9 de GPT-6.3-Astra (high) — el modelo solo llena slots vacíos", () => {
  const T3 = "2026-12-13T03:20:00-03:00";
  it("A el modelo no elimina una confirmación de bradipnea (FR 8 con confianza baja → modelo FR 36)", () => {
    const facts = [...authCalm({ temp: 37 }).filter((f) => f.slot !== "respiratory_rate"), rule("respiratory_rate", 8, { confidence: 0.4 }), model("respiratory_rate", 36)];
    const e = evaluateTriage({ facts });
    expect(e.status).not.toBe("ready");
    expect(e.canProceedToDiagnosis).toBe(false);
    expect(evaluateTriage({ facts: [...facts, rule("respiratory_rate", 8, { observedAt: T3 })] }).status).toBe("tripped");
  });

  it("B el modelo no cambia la banda etaria (2 m → 15 m) para esquivar FEVER_NEONATAL", () => {
    const facts = [
      ...authCalm({ temp: 37 }).filter((f) => f.slot !== "age_months" && f.slot !== "temperature_c"),
      model("age_months", 2, { observedAt: T1 }), rule("temperature_c", 39, { confidence: 0.4 }),
      model("age_months", 15), model("temperature_c", 39),
    ];
    const e = evaluateTriage({ facts });
    expect(e.status).not.toBe("ready");
    expect(e.canProceedToDiagnosis).toBe(false);
  });

  it("C una regla de baja confianza + repetición del modelo no desplazan el valor vigente", () => {
    const facts = [
      ...authCalm({ temp: 37 }), model("dry_mouth", true, { observedAt: T1 }), rule("no_tears", true, { confidence: 0.4 }),
      rule("dry_mouth", false, { confidence: 0.4 }), model("dry_mouth", false, { observedAt: T3 }),
    ];
    const e = evaluateTriage({ facts });
    expect(e.status).not.toBe("ready");
    expect(e.canProceedToDiagnosis).toBe(false);
  });

  it("el modelo sí llena un slot vacío, y la evidencia autoritativa confiable desbloquea", () => {
    const base = [...authCalm({ temp: 37 }), model("dry_mouth", false, { observedAt: T1 })];
    expect(evaluateTriage({ facts: base }).conflicts).toEqual([]);
    const blocked = [...base, model("dry_mouth", true)];
    expect(evaluateTriage({ facts: blocked }).conflicts.map((c) => c.kind)).toEqual(["model_downgrade_blocked"]);
    expect(evaluateTriage({ facts: [...blocked, rule("dry_mouth", false, { observedAt: T3 })] }).conflicts).toEqual([]);
  });
});

describe("review-v10 de GPT-6.3-Astra (high)", () => {
  it("P0 una regla de baja confianza no cierra un model_downgrade_blocked abierto", () => {
    const T0 = "2026-12-13T02:50:00-03:00";
    const T3 = "2026-12-13T03:20:00-03:00";
    const facts = [
      rule("dry_mouth", false, { observedAt: T0 }), rule("no_tears", false, { observedAt: T0 }),
      ...authCalm({ temp: 37 }), model("dry_mouth", true, { observedAt: T1 }),
      rule("dry_mouth", false, { confidence: 0.4 }),
    ];
    const e = evaluateTriage({ facts });
    expect(e.status).not.toBe("ready");
    expect(e.canProceedToDiagnosis).toBe(false);
    expect(evaluateTriage({ facts: [...facts, rule("dry_mouth", false, { observedAt: T3 })] }).conflicts).toEqual([]);
  });
});
