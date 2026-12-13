import { z } from "zod";
import { FactValueSchema } from "./slots";
import { NonEmpty } from "./common";

export const TutorialStepSchema = z.object({
  title: NonEmpty,
  body: NonEmpty,
  assetId: z.string().optional(),
  durationSec: z.number().positive().optional(),
});
export type TutorialStep = z.infer<typeof TutorialStepSchema>;

const ChoiceOptionSchema = z.object({
  id: NonEmpty,
  label: NonEmpty,
  slotValue: FactValueSchema.optional(),
});

/** Ejemplo visual del micro-tutorial de tiraje intercostal. */
export const RetractionExampleSchema = z.object({
  id: NonEmpty,
  /** Texto visible: la UI nunca depende solo del color (deutan-safe). */
  label: NonEmpty,
  assetId: NonEmpty,
  /** true = "así se ve el tiraje"; false = "así se ve sin tiraje". */
  present: z.boolean(),
});
export type RetractionExample = z.infer<typeof RetractionExampleSchema>;

/**
 * Catálogo CERRADO de widgets. El LLM solo elige `kind` + parámetros de esta whitelist;
 * el contenido de los tutoriales está pre-aprobado.
 */
export const GenerativeWidgetSpecSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("choice_chips"), options: z.array(ChoiceOptionSchema).min(1), multi: z.boolean() }),
  z.object({ kind: z.literal("free_text"), placeholder: z.string(), maxChars: z.number().int().positive() }),
  z.object({
    kind: z.literal("number_input"),
    unit: z.enum(["°C", "kg", "h", "rpm"]),
    min: z.number(),
    max: z.number(),
    step: z.number().positive(),
  }),
  z.object({
    kind: z.literal("temperature_guide"),
    method: z.enum(["axilar", "rectal"]),
    steps: z.array(TutorialStepSchema).min(1),
    feverThresholdC: z.number(),
  }),
  z.object({
    kind: z.literal("respiratory_timer"),
    windowSeconds: z.union([z.literal(15), z.literal(30), z.literal(60)]),
    normalMaxRpm: z.number().positive(),
    steps: z.array(TutorialStepSchema).min(1),
  }),
  /** Micro-tutorial de tiraje intercostal: la medición central de la demo. */
  z.object({
    kind: z.literal("retractions_visual"),
    examples: z.array(RetractionExampleSchema).min(2),
    steps: z.array(TutorialStepSchema).min(1),
  }),
  z.object({
    kind: z.literal("photo"),
    purpose: z.enum(["rash_glass_test", "skin"]),
    steps: z.array(TutorialStepSchema).min(1),
  }),
]);
export type GenerativeWidgetSpec = z.infer<typeof GenerativeWidgetSpecSchema>;
/** Alias del blueprint (§4). */
export const WidgetSchema = GenerativeWidgetSpecSchema;
export type Widget = GenerativeWidgetSpec;
export type WidgetKind = Widget["kind"];
