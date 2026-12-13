import { z } from "zod";
import { ChildProfileLiteSchema } from "../core/schemas";
import type { Scenario } from "./scenarios";

/**
 * Escenario escrito por la persona que usa la demo. Debe ser FICTICIO: sin datos reales ni personales.
 * No define criterios clínicos; la disposición de referencia sigue siendo un placeholder.
 */
export const CUSTOM_SCENARIO_ID = "custom";
export const MAX_AGE_MONTHS = 216;

export const CustomScenarioInputSchema = z.object({
  title: z.string().trim().max(80).optional(),
  narrative: z.string().trim().min(15, "Contá un poco más en el relato (mínimo 15 caracteres).").max(2000),
  age_months: z.union([z.number().int().min(0).max(MAX_AGE_MONTHS), z.literal("unknown")]),
  weight_kg: z.union([z.number().positive().max(150), z.literal("unknown")]).optional(),
  vaccines: z.enum(["up_to_date", "incomplete", "unknown"]).optional(),
  chronic_meds: z.string().trim().max(200).optional(),
  hospitalizations: z.string().trim().max(200).optional(),
  /** Para el cuidador simulado: lo que sabe (una idea por línea). */
  knows: z.string().max(2000).optional(),
  /** Para el cuidador simulado: lo que no sabe (una idea por línea). */
  does_not_know: z.string().max(2000).optional(),
});
export type CustomScenarioInput = z.infer<typeof CustomScenarioInputSchema>;

/** Esquema de un escenario completo, para validar los que llegan al servidor dentro de un pedido. */
export const ScenarioSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  profile: ChildProfileLiteSchema,
  narrative: z.string().min(1),
  hidden_facts: z.object({
    knows: z.array(z.string()),
    does_not_know: z.array(z.string()),
    red_flags: z.record(z.string(), z.string()),
    mock_answers: z.record(
      z.string(),
      z.object({ code: z.string().optional(), unsure: z.boolean().optional(), value: z.number().optional(), text: z.string().optional() }),
    ),
  }),
  reference_disposition: z.literal("PLACEHOLDER requiere revisión pediátrica"),
});

const lines = (s: string | undefined): string[] =>
  (s ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

const opt = (s: string | undefined): string | "unknown" => (s && s.trim() ? s.trim() : "unknown");

export function buildCustomScenario(input: CustomScenarioInput): Scenario {
  const knows = lines(input.knows);
  return {
    id: CUSTOM_SCENARIO_ID,
    title: input.title?.trim() || "Escenario propio",
    profile: {
      age_months: input.age_months,
      weight_kg: input.weight_kg ?? "unknown",
      vaccines: input.vaccines ?? "unknown",
      chronic_meds: opt(input.chronic_meds),
      hospitalizations: opt(input.hospitalizations),
      self_reported_healthy: "unknown",
    },
    narrative: input.narrative.trim(),
    hidden_facts: {
      // Sin hechos escritos, el cuidador simulado solo conoce el relato.
      knows: knows.length > 0 ? knows : ["Solo lo que contó en el relato inicial."],
      does_not_know: lines(input.does_not_know),
      // Sin guion: el cuidador simulado (LLM) responde las banderas rojas según el relato.
      red_flags: {},
      mock_answers: {},
    },
    reference_disposition: "PLACEHOLDER requiere revisión pediátrica",
  };
}

export function isCustomScenario(s: Scenario): boolean {
  return s.id === CUSTOM_SCENARIO_ID;
}
