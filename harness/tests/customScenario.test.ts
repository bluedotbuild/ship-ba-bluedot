import { describe, expect, it } from "vitest";
import {
  CUSTOM_SCENARIO_ID,
  CustomScenarioInputSchema,
  ScenarioSchema,
  buildCustomScenario,
  isCustomScenario,
} from "../src/fixtures/customScenario";
import { SCENARIOS } from "../src/fixtures/scenarios";
import { buildCaregiverUserMessage, buildPanelUserMessage } from "../src/engine/prompt";
import { initialState } from "../src/engine/loop";
import { redFlagQuestion, RED_FLAGS } from "../src/safety/redFlags";

const input = {
  title: "Dolor de oído",
  narrative: "Desde anoche llora y se toca la oreja, hoy no quiso desayunar.",
  age_months: 36,
  vaccines: "up_to_date" as const,
  knows: "Tuvo fiebre anoche\n\n  No vomitó  ",
  does_not_know: "La temperatura exacta",
};

describe("escenario propio", () => {
  it("valida el relato mínimo y la edad", () => {
    expect(CustomScenarioInputSchema.safeParse({ ...input, narrative: "corto" }).success).toBe(false);
    expect(CustomScenarioInputSchema.safeParse({ ...input, age_months: -1 }).success).toBe(false);
    expect(CustomScenarioInputSchema.safeParse({ ...input, age_months: "unknown" }).success).toBe(true);
    expect(CustomScenarioInputSchema.safeParse(input).success).toBe(true);
  });

  it("arma un Scenario válido, con hechos por línea y sin guion de banderas rojas", () => {
    const s = buildCustomScenario(CustomScenarioInputSchema.parse(input));
    expect(ScenarioSchema.safeParse(s).success).toBe(true);
    expect(s.id).toBe(CUSTOM_SCENARIO_ID);
    expect(isCustomScenario(s)).toBe(true);
    expect(s.hidden_facts.knows).toEqual(["Tuvo fiebre anoche", "No vomitó"]);
    expect(s.hidden_facts.red_flags).toEqual({});
    expect(s.profile.chronic_meds).toBe("unknown");
    expect(s.reference_disposition).toMatch(/PLACEHOLDER/);
  });

  it("sin hechos escritos, el cuidador simulado solo conoce el relato", () => {
    const s = buildCustomScenario(CustomScenarioInputSchema.parse({ narrative: input.narrative, age_months: 10 }));
    expect(s.hidden_facts.knows).toEqual(["Solo lo que contó en el relato inicial."]);
    expect(s.title).toBe("Escenario propio");
  });

  it("el panel recibe el relato propio pero nunca los hechos ocultos", () => {
    const s = buildCustomScenario(CustomScenarioInputSchema.parse(input));
    const msg = buildPanelUserMessage(initialState(s), []);
    expect(msg).toContain(input.narrative);
    expect(msg).not.toContain("Tuvo fiebre anoche");
  });

  it("el cuidador simulado recibe relato y hechos, también para banderas rojas", () => {
    const s = buildCustomScenario(CustomScenarioInputSchema.parse(input));
    const msg = buildCaregiverUserMessage(redFlagQuestion(RED_FLAGS[0]!), s, initialState(s));
    expect(msg).toContain(input.narrative);
    expect(msg).toContain("Tuvo fiebre anoche");
    expect(msg).toContain("La temperatura exacta");
  });

  it("los escenarios prefijados no se marcan como propios y pasan el esquema", () => {
    for (const s of SCENARIOS) {
      expect(isCustomScenario(s)).toBe(false);
      expect(ScenarioSchema.safeParse(s).success).toBe(true);
    }
  });
});
