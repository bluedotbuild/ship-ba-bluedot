import { describe, expect, it } from "vitest";
import { PEDIATRIC_PROTOCOL } from "@upa/triage-core";
import { demoCase } from "../demo-cases";
import { explainStop, explainTurn } from "../explain";
import { buildGraphModel } from "../graph-model";
import { commitTurn, prepareTurn, startSession } from "../session";

const NOW = Date.parse("2026-12-13T12:00:00-03:00");
const UNITS = new Map(PEDIATRIC_PROTOCOL.slots.map((s) => [s.id as string, s.unit]));

describe("demo guiada: poda didáctica y explicación de parada", () => {
  it("con solo el caso base (Lucas 8 m) el grafo ya muestra ramas podadas por edad", () => {
    const s = startSession(demoCase("lucas"), NOW);
    const g = buildGraphModel(s.result.evaluation.decisionGraph, s.result.evaluation, s.state.base, null, UNITS);
    expect(g.counts.pruned).toBeGreaterThan(0);
    const x = explainTurn(null, s.result.evaluation);
    const neonatal = x.discardedRules.find((r) => r.ruleId === "FEVER_NEONATAL");
    expect(neonatal?.because).toContain("Edad = 8 meses");
    expect(x.totalDiscarded).toBe(g.nodes.filter((n) => n.kind === "rule" && n.status === "pruned").length);
  });

  it("cada respuesta explica qué se podó y, al cerrar, por qué deja de preguntar", () => {
    let s = startSession(demoCase("lucas"), NOW);
    const drafts = [
      { slot: "temperature_c" as const, value: 38.2, confidence: 0.95, quote: "38,2", source: "parent_text" as const },
      { slot: "respiratory_rate" as const, value: 36, confidence: 0.95, quote: "36", source: "parent_text" as const },
    ];
    const p1 = prepareTurn(s, drafts, "text");
    const prev = s.result.evaluation;
    s = commitTurn(s, p1, drafts, { kind: "text", title: "relato" }, { mode: "local" });
    const x1 = explainTurn(prev, s.result.evaluation);
    expect(x1.newFacts.join(" ")).toContain("Temperatura = 38,2 °C");
    expect(x1.discardedRules.map((r) => r.ruleId)).toContain("RESP_TACHYPNEA_UNDER_12M");
    expect(explainStop(s.result.evaluation, true, [])).toBeNull();

    const d2 = [{ slot: "intercostal_retractions" as const, value: false, confidence: 1, quote: "sin tiraje", source: "measured_widget" as const }];
    const before = s.result.evaluation;
    s = commitTurn(s, prepareTurn(s, d2, "answer"), d2, { kind: "answer", title: "tiraje" }, { mode: "local" });
    expect(explainTurn(before, s.result.evaluation).discardedRules.map((r) => r.ruleId)).toContain("RESP_RETRACTIONS");
    const stop = explainStop(s.result.evaluation, false, []);
    expect(stop?.kind).toBe("ready");
    expect(stop?.bullets.join(" ")).toContain("C_READY_FOR_DX");
  });

  it("una bandera roja explica la parada y que el LLM no puede relajarla", () => {
    let s = startSession(demoCase("neonatal"), NOW);
    const d = [{ slot: "temperature_c" as const, value: 38.4, confidence: 0.95, quote: "38,4", source: "parent_text" as const }];
    s = commitTurn(s, prepareTurn(s, d, "text"), d, { kind: "text", title: "fiebre" }, { mode: "local" });
    const stop = explainStop(s.result.evaluation, false, []);
    expect(stop?.kind).toBe("tripped");
    expect(stop?.title).toContain("Fiebre < 3 meses");
    expect(stop?.bullets.join(" ")).toMatch(/LLM no participa/);
  });
});


describe("caso base editable: validación clínica", () => {
  const base = { childName: "Ana", age: "2,6", ageUnit: "meses" as const, weightKg: "5", conditions: "", allergies: "ninguna", consultText: "" };
  it("la edad es en meses cumplidos (2,6 meses sigue siendo < 3: aplica FEVER_NEONATAL)", async () => {
    const { ageMonthsOf, draftError } = await import("../GuidedFlow");
    expect(ageMonthsOf(base)).toBe(2);
    expect(ageMonthsOf({ ...base, age: "1,5", ageUnit: "años" })).toBe(18);
    expect(draftError(base)).toBeNull();
  });
  it("más de 20 alergias es un error, nunca se truncan en silencio", async () => {
    const { draftError } = await import("../GuidedFlow");
    const many = Array.from({ length: 21 }, (_, i) => "alergia " + i).join(", ");
    expect(draftError({ ...base, allergies: many })).toMatch(/máximo 20 alergias/);
  });
});

describe("demo guiada: entradas del padre", () => {
  it("cada sugerencia de consulta produce hechos también en el extractor local (fallback)", async () => {
    const { extractFactsEs } = await import("../extract-es");
    for (const s of ["Tiene 38,5 de fiebre desde ayer, tos y mocos", "Respira rápido y se le hunden las costillas", "Vomita todo y no hace pis desde la mañana", "Tiene fiebre y le aparecieron petequias en las piernas"]) {
      expect(extractFactsEs(s).length, s).toBeGreaterThan(0);
    }
    expect(extractFactsEs("Tiene fiebre y le aparecieron petequias en las piernas").map((d) => d.slot)).toContain("nonblanching_rash");
  });
  it("respuestas cortas se interpretan en el contexto de la pregunta", async () => {
    const { contextualAnswer } = await import("../GuidedFlow");
    expect(contextualAnswer({ slot: "intercostal_retractions", control: "retractions_selector" }, "Sí")).toMatchObject({ slot: "intercostal_retractions", value: true });
    expect(contextualAnswer({ slot: "fluid_refusal", control: "yes_no_unsure" }, "no")).toMatchObject({ value: false });
    expect(contextualAnswer({ slot: "respiratory_rate", control: "respiratory_rate_timer" }, "36")).toMatchObject({ slot: "respiratory_rate", value: 36 });
    expect(contextualAnswer({ slot: "temperature_c", control: "temperature" }, "38,4")).toMatchObject({ value: 38.4 });
    expect(contextualAnswer({ slot: "fluid_refusal", control: "yes_no_unsure" }, "tose mucho")).toBeNull();
  });
  it("alergias: vacío = sin dato (bloquea), «ninguna» = ausencia confirmada", async () => {
    const { allergiesOf, draftError } = await import("../GuidedFlow");
    expect(allergiesOf("")).toBeNull();
    expect(allergiesOf("Ninguna")).toEqual([]);
    expect(allergiesOf("Ibuprofeno, penicilina")).toEqual(["Ibuprofeno", "penicilina"]);
    expect(draftError({ childName: "Ana", age: "8", ageUnit: "meses", weightKg: "8", conditions: "", allergies: "", consultText: "" })).toMatch(/ninguna/);
  });
});
