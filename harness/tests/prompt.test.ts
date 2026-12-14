import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PanelOutputSchema } from "../src/core/schemas";
import { ALL_ROLES_ON, type BaselineOutput, type RoleToggles } from "../src/core/types";
import { SCENARIOS } from "../src/fixtures/scenarios";
import { baselineToPanel } from "../src/engine/baseline";
import {
  buildBaselineUserMessage,
  buildCaregiverUserMessage,
  buildPanelSystemPrompt,
  buildPanelUserMessage,
} from "../src/engine/prompt";
import { baseState, q } from "./helpers";

const BASE = readFileSync(fileURLToPath(new URL("../prompts/panel.system.md", import.meta.url)), "utf8");

const BULLETS = {
  challenger: "- **Dr. Abogado del diablo:**",
  stewardship: "- **Dr. Carga:**",
  checklist: "- **Dr. Checklist:**",
  destroyer: "- **Dr. Destructor de hipótesis:**",
  studies: "- **Dr. Estudios:**",
} as const;
const NAMES = {
  challenger: "Dr. Abogado del diablo",
  stewardship: "Dr. Carga",
  checklist: "Dr. Checklist",
  destroyer: "Dr. Destructor de hipótesis",
  studies: "Dr. Estudios",
} as const;
const ROLES = Object.keys(BULLETS) as (keyof typeof BULLETS)[];
const ALWAYS = ["- **Dr. Hipótesis:**", "- **Dr. Selector de preguntas:**"];

function noteOf(prompt: string): string {
  const i = prompt.indexOf("Roles desactivados");
  return i >= 0 ? prompt.slice(i) : "";
}

describe("buildPanelSystemPrompt", () => {
  it("con todos los roles activos devuelve el archivo idéntico", () => {
    expect(buildPanelSystemPrompt(BASE, ALL_ROLES_ON)).toBe(BASE);
  });

  it("el archivo base tiene una viñeta por cada rol apagable", () => {
    for (const b of Object.values(BULLETS)) expect(BASE).toContain(b);
  });

  for (const role of ROLES) {
    it(`desactivar ${role} quita su viñeta y lo menciona en la nota`, () => {
      const roles: RoleToggles = { ...ALL_ROLES_ON, [role]: false };
      const p = buildPanelSystemPrompt(BASE, roles);
      expect(p).not.toContain(BULLETS[role]);
      expect(noteOf(p)).toContain(NAMES[role]);
      expect(noteOf(p)).toContain("Rol desactivado");
      for (const other of ROLES) {
        if (other !== role) expect(p).toContain(BULLETS[other]);
      }
      for (const b of ALWAYS) expect(p).toContain(b);
    });
  }

  it("desactivar el Destructor y Estudios indica los valores neutros de sus campos", () => {
    const p = buildPanelSystemPrompt(BASE, { ...ALL_ROLES_ON, destroyer: false, studies: false });
    expect(noteOf(p)).toContain("`hypothesis_destroyer`");
    expect(noteOf(p)).toContain('proposed_question_id ""');
    expect(noteOf(p)).toContain("`studies`: suggestions []");
    expect(noteOf(p)).toContain('caregiver_proxy "Rol desactivado"');
    expect(noteOf(p)).not.toContain("`challenger`");
  });

  it("con todos los apagables desactivados quita sus viñetas y conserva Hipótesis y Selector", () => {
    const p = buildPanelSystemPrompt(BASE, {
      challenger: false,
      stewardship: false,
      checklist: false,
      destroyer: false,
      studies: false,
    });
    for (const b of Object.values(BULLETS)) expect(p).not.toContain(b);
    for (const n of Object.values(NAMES)) expect(noteOf(p)).toContain(n);
    for (const b of ALWAYS) expect(p).toContain(b);
    expect(p).toContain("valid: true, issues: []");
    expect(p).toContain("Reglas:");
  });
});

describe("mensajes de usuario", () => {
  const asked = [q("q_oreja", "¿Se toca la oreja?"), q("q_panales", "¿Moja pañales como siempre?", ["igual", "menos"])];
  const state = baseState({
    asked,
    answers: [
      { question_id: "q_oreja", unsure: true, answered_at: "2026-01-01T00:00:00Z" },
      { question_id: "q_panales", code: "menos", answered_at: "2026-01-01T00:00:00Z" },
    ],
    turn: 2,
  });

  it("incluye preguntas hechas, respuestas con etiqueta y 'no sé'", () => {
    const m = buildPanelUserMessage(state, []);
    expect(m).toContain("¿Se toca la oreja?");
    expect(m).toContain("¿Moja pañales como siempre?");
    expect(m).toContain("no sé");
    expect(m).toContain("MENOS");
    expect(m).toContain("q_oreja");
    expect(m).toContain("No repitas");
    expect(m).toContain("candidates[0]");
    expect(m).toContain("Turno actual: 3");
    expect(m).not.toContain("rechazada");
  });

  it("incluye los errores del reintento", () => {
    const m = buildPanelUserMessage(state, ["La pregunta elegida repite una ya hecha.", "Diferencial: suma > 1"]);
    expect(m).toContain("Tu respuesta anterior fue rechazada por:");
    expect(m).toContain("La pregunta elegida repite una ya hecha.");
    expect(m).toContain("Diferencial: suma > 1");
    expect(buildBaselineUserMessage(state, ["error X"])).toContain("error X");
  });

  it("nunca incluye los hechos ocultos del escenario", () => {
    for (const s of SCENARIOS) {
      const st = baseState({ profile: s.profile, narrative: s.narrative });
      for (const m of [buildPanelUserMessage(st, ["x"]), buildBaselineUserMessage(st, [])]) {
        for (const fact of [...s.hidden_facts.knows, ...s.hidden_facts.does_not_know]) expect(m).not.toContain(fact);
      }
    }
  });

  it("el mensaje del cuidador simulado sí lleva los hechos y las opciones", () => {
    const s = SCENARIOS[0]!;
    const m = buildCaregiverUserMessage(q("q_x", "¿Pregunta?", ["si", "no"]), s, baseState({ narrative: s.narrative }));
    for (const fact of s.hidden_facts.knows) expect(m).toContain(fact);
    expect(m).toContain("- si: SI");
  });
});

describe("baselineToPanel", () => {
  const question = q("q_base", "¿Pregunta del baseline?");
  it("ask: pasa PanelOutputSchema con una sola candidata", () => {
    const b: BaselineOutput = { question, decision: "ask" };
    const out = baselineToPanel(b);
    expect(PanelOutputSchema.safeParse(out).success).toBe(true);
    expect(out.question_chooser.candidates).toHaveLength(1);
    expect(out.question_chooser.chosen_id).toBe("q_base");
    expect(out.hypothesis.differential).toEqual([]);
    expect(out.checklist).toEqual({ valid: true, issues: [] });
    expect(out.challenger.contrary_evidence).toBe("(baseline: sin rol)");
    expect(out.hypothesis_destroyer.proposed_question_id).toBe("");
    expect(out.studies.suggestions).toEqual([]);
  });
  it("final: conserva el objeto final", () => {
    const b: BaselineOutput = {
      question,
      decision: "final",
      final: { disposition: "see_doctor_soon", caregiver_message: "Mensaje calmo.", summary_for_clinician: "Resumen." },
    };
    const out = baselineToPanel(b);
    expect(PanelOutputSchema.safeParse(out).success).toBe(true);
    expect(out.final?.disposition).toBe("see_doctor_soon");
  });

  it("pide rationale por hipótesis y, en modo lectura, decision emergency sin más preguntas", async () => {
    const { buildPanelUserMessage } = await import("../src/engine/prompt");
    const state = { profile: { age_months: 10 }, narrative: "x", asked: [], answers: [], turn: 0 };
    expect(buildPanelUserMessage(state, [])).toMatch(/rationale/);
    expect(buildPanelUserMessage(state, [])).not.toMatch(/LECTURA FINAL/);
    const ro = buildPanelUserMessage(state, [], true);
    expect(ro).toMatch(/LECTURA FINAL/);
    expect(ro).toMatch(/decision: "emergency"/);
  });
});

describe("objetivo de certeza en el mensaje de usuario", () => {
  const state = baseState();

  it("incluye el umbral y los turnos que quedan", () => {
    const m = buildPanelUserMessage(state, [], false, { certaintyTarget: 0.9, turnsLeft: 4 });
    expect(m).toContain("Objetivo de certeza");
    expect(m).toContain("p >= 0.90 (90%)");
    expect(m).toContain("Turnos que quedan, contando este: 4.");
    expect(m).not.toContain("ÚLTIMO turno");
    expect(m).toMatch(/bloquea el cierre/);
  });

  it("avisa que es el ÚLTIMO turno cuando turnsLeft = 1", () => {
    const m = buildPanelUserMessage(state, [], false, { certaintyTarget: 0.9, turnsLeft: 1 });
    expect(m).toContain("p >= 0.90 (90%)");
    expect(m).toContain("ÚLTIMO turno");
  });

  it("sin umbral o en modo lectura no agrega el objetivo", () => {
    expect(buildPanelUserMessage(state, [])).not.toContain("Objetivo de certeza");
    expect(buildPanelUserMessage(state, [], true, { certaintyTarget: 0.9, turnsLeft: 1 })).not.toContain("Objetivo de certeza");
  });

  it("pide que la propuesta del Destructor sea una candidata y que los estudios sean solo para el clínico", () => {
    const m = buildPanelUserMessage(state, []);
    expect(m).toContain("hypothesis_destroyer.proposed_question_id");
    expect(m).toMatch(/studies\.suggestions/);
    expect(m).toMatch(/nunca para el cuidador/);
  });
});

describe("prompts generados", () => {
  it("promptTexts.generated.ts coincide con prompts/*.md (correr npm run gen:prompts si falla)", async () => {
    const { readFileSync } = await import("node:fs");
    const gen = await import("../src/engine/promptTexts.generated");
    const md = (f: string) => readFileSync(new URL(`../prompts/${f}`, import.meta.url), "utf8");
    expect(gen.PANEL_SYSTEM).toBe(md("panel.system.md"));
    expect(gen.BASELINE_SYSTEM).toBe(md("baseline.system.md"));
    expect(gen.CAREGIVER_SYSTEM).toBe(md("caregiver.system.md"));
  });
});

describe("proveedor del LLM", () => {
  it("detecta el gateway por clave o por OIDC de Vercel, y el CLI solo si se pide", async () => {
    const { llmProvider, hasGatewayAuth } = await import("../server/llm");
    expect(llmProvider({})).toBe("none");
    // Demo archivada: apagado por defecto aunque haya credencial.
    expect(llmProvider({ AI_GATEWAY_API_KEY: "k" })).toBe("none");
    expect(llmProvider({ VERCEL: "1" })).toBe("none");
    expect(llmProvider({ VERCEL: "1", LLM_DISABLED: "1" })).toBe("none");
    const on = { LLM_DISABLED: "0" };
    expect(llmProvider({ ...on, AI_GATEWAY_API_KEY: "k" })).toBe("gateway");
    expect(llmProvider({ ...on, VERCEL: "1" })).toBe("gateway");
    expect(llmProvider({ ...on, VERCEL_OIDC_TOKEN: "t" })).toBe("gateway");
    expect(llmProvider({ ...on, LLM_PROVIDER: "claude-cli" })).toBe("claude-cli");
    expect(hasGatewayAuth({ AI_GATEWAY_API_KEY: "  ", VERCEL: "0" })).toBe(false);
  });
});

describe("handlers HTTP", () => {
  it("health responde JSON y panel valida el cuerpo antes de exigir LLM", async () => {
    const { handleHealth, handlePanel } = await import("../server/handlers");
    const h = await handleHealth().json();
    expect(h).toHaveProperty("llm");
    expect(h).toHaveProperty("maxTurns");
    const bad = await handlePanel(new Request("http://x/api/harness/panel", { method: "POST", body: "{}" }));
    expect(bad.status).toBe(400);
  });
});
