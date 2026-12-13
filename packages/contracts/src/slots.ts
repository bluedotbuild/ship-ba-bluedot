import { z } from "zod";
import { Confidence, IsoSchema, NonEmpty, ProviderKindSchema } from "./common";

/** Slots clínicos del protocolo pediátrico fiebre/respiratorio (espejo del motor de triage). */
export const FACT_SLOT_IDS = [
  "age_months",
  "temperature_c",
  "respiratory_rate",
  "intercostal_retractions",
  "nasal_flaring",
  "grunting",
  "cyanosis",
  "feeding_refusal_or_lethargy",
  "appearance_abnormal",
  "circulation_abnormal",
  "dry_mouth",
  "no_tears",
  "fluid_refusal",
  "hours_without_urine",
  "persistent_vomiting",
  "seizure",
  "nonblanching_rash",
] as const;
export const FactSlotIdSchema = z.enum(FACT_SLOT_IDS);
export type FactSlotId = z.infer<typeof FactSlotIdSchema>;

export const FactValueSchema = z.union([z.number(), z.boolean(), z.string()]);
export type FactValue = z.infer<typeof FactValueSchema>;

export const FACT_SOURCES = ["base_profile", "parent_text", "measured_widget", "followup", "doctor"] as const;

/**
 * Observación de un slot (la unidad de evidencia).
 * Snapshot temporal: para cada slot gana la observación MÁS RECIENTE (observedAt),
 * no la de mayor confianza. El historial se conserva.
 */
export const SlotObservationSchema = z.object({
  id: NonEmpty,
  slot: FactSlotIdSchema,
  value: FactValueSchema,
  /** 0..1. Medición guiada = 0.95 fijo. */
  confidence: Confidence,
  /** Cita textual del padre o descripción de la medición ("medido: 9 taps en 15 s"). */
  quote: z.string().nullable(),
  source: z.enum(FACT_SOURCES),
  extractedBy: ProviderKindSchema,
  observedAt: IsoSchema,
  turnId: NonEmpty,
  /** Lo decide el motor, nunca el LLM. */
  accepted: z.boolean(),
});
export type SlotObservation = z.infer<typeof SlotObservationSchema>;
/** Alias del blueprint (§4). */
export const FactSchema = SlotObservationSchema;
export type Fact = SlotObservation;

/** Slot faltante que, con algún valor posible, cambiaría la rama del protocolo. */
export const FlippableSlotSchema = FactSlotIdSchema;
export type FlippableSlot = FactSlotId;

export const CompletenessSchema = z
  .object({
    requiredFilled: z.number().int().min(0),
    requiredTotal: z.number().int().min(0),
    missingSlots: z.array(FactSlotIdSchema),
    flippableSlots: z.array(FlippableSlotSchema),
    /** flippableSlots vacío && required llenos. Lo calcula el motor, jamás el LLM. */
    isComplete: z.boolean(),
    lowConfidence: z.array(z.object({ slot: FactSlotIdSchema, confidence: Confidence })),
    turnsUsed: z.number().int().min(0),
    /** Tope de turnos de la demo: 8. */
    turnBudget: z.number().int().min(1),
  })
  .refine((c) => c.requiredFilled <= c.requiredTotal, {
    message: "requiredFilled no puede superar requiredTotal",
    path: ["requiredFilled"],
  })
  .refine((c) => c.isComplete === (c.flippableSlots.length === 0 && c.requiredFilled === c.requiredTotal), {
    message: "isComplete debe ser (flippableSlots vacío && required llenos)",
    path: ["isComplete"],
  });
export type Completeness = z.infer<typeof CompletenessSchema>;
