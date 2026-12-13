import { z } from "zod";

const Unknown = z.literal("unknown");

export const OptionSchema = z.object({
  code: z.string().min(1),
  label: z.string().min(1),
});

/** multi_choice: "¿cuáles de estos?" con casillas; la respuesta trae `codes`. */
export const AnswerTypeSchema = z.enum(["single_choice", "multi_choice", "number", "free_text"]);

export const QuestionSchema = z.object({
  question_id: z.string().min(1),
  text: z.string().min(1),
  answer_type: AnswerTypeSchema,
  options: z.array(OptionSchema),
  allow_unsure: z.boolean(),
  critical: z.boolean(),
  unit: z.string().optional(),
});

export const AnswerSchema = z.object({
  question_id: z.string().min(1),
  code: z.string().optional(),
  /** Para multi_choice: los códigos marcados ([] = ninguno de estos). */
  codes: z.array(z.string()).optional(),
  value: z.number().optional(),
  /** Texto libre: respuesta propia o aclaración que acompaña a una opción. */
  text: z.string().optional(),
  unsure: z.boolean().optional(),
  answered_at: z.string(),
});

export const ChildProfileLiteSchema = z.object({
  age_months: z.union([z.number().int().nonnegative(), Unknown]),
  weight_kg: z.union([z.number().positive(), Unknown]).optional(),
  vaccines: z.union([z.enum(["up_to_date", "incomplete"]), Unknown]).optional(),
  chronic_meds: z.union([z.string(), Unknown]).optional(),
  hospitalizations: z.union([z.string(), Unknown]).optional(),
  self_reported_healthy: z.union([z.boolean(), Unknown]).optional(),
});

export const CaseStateSchema = z.object({
  profile: ChildProfileLiteSchema,
  narrative: z.string(),
  asked: z.array(QuestionSchema),
  answers: z.array(AnswerSchema),
  turn: z.number().int().nonnegative(),
});

export const DispositionSchema = z.enum([
  "emergency",
  "urgent_today",
  "see_doctor_soon",
  "home_care_watch",
]);

export const PanelOutputSchema = z.object({
  hypothesis: z.object({
    differential: z
      .array(
        z.object({
          label: z.string().min(1),
          p: z.number(),
          /** Qué del relato y de las respuestas sostiene (o baja) esta probabilidad. */
          rationale: z.string().optional(),
        }),
      )
      .max(3)
      .describe("Top 3 hipótesis con probabilidad; la suma de p debe ser <= 1"),
    note: z.string(),
  }),
  question_chooser: z.object({
    candidates: z
      .array(
        z.object({
          question: QuestionSchema,
          why_it_discriminates: z.string(),
          /** Qué rol propuso la candidata. */
          proposed_by: z.enum(["selector", "destroyer", "studies", "stewardship", "challenger"]).optional(),
        }),
      )
      .min(1)
      .max(4),
    chosen_id: z.string(),
    /** Por qué la elegida le gana a las otras candidatas (qué aporta que las otras no). */
    choice_reason: z.string().optional(),
  }),
  hypothesis_destroyer: z.object({
    /** Hipótesis del top 3 que conviene descartar (o confirmar) para acercarse a una sola. */
    target_hypothesis: z.string(),
    /** question_id de la candidata que propone para descartarla ("" si el rol está desactivado). */
    proposed_question_id: z.string(),
    how_it_rules_out: z.string(),
  }),
  studies: z.object({
    /** Estudios que haría un profesional (nunca se le piden al cuidador). */
    suggestions: z
      .array(
        z.object({
          study: z.string().min(1),
          target_hypothesis: z.string(),
          expected_impact: z.string(),
        }),
      )
      .max(3),
    /** Qué signo observable por el cuidador se acerca a lo que mostraría el estudio (orienta la próxima pregunta). */
    caregiver_proxy: z.string(),
  }),
  challenger: z.object({
    contrary_evidence: z.string(),
    red_flags_to_check: z.array(z.string()),
  }),
  stewardship: z.object({
    est_seconds_to_answer: z.number().nonnegative(),
    answerable_by_caregiver: z.boolean(),
    burden_note: z.string(),
  }),
  checklist: z.object({
    valid: z.boolean(),
    issues: z.array(z.string()),
  }),
  decision: z.enum(["ask", "final", "emergency"]),
  final: z
    .object({
      disposition: DispositionSchema,
      caregiver_message: z.string().min(1),
      summary_for_clinician: z.string(),
    })
    .optional(),
  self_reported_certainty: z.number().min(0).max(1).optional(),
});

export const RoleTogglesSchema = z.object({
  challenger: z.boolean(),
  stewardship: z.boolean(),
  checklist: z.boolean(),
  destroyer: z.boolean(),
  studies: z.boolean(),
});

/** Salida del motor baseline (un solo prompt, sin roles); se mapea a PanelOutput. */
export const BaselineOutputSchema = z.object({
  question: QuestionSchema,
  decision: z.enum(["ask", "final", "emergency"]),
  final: PanelOutputSchema.shape.final,
});

export const CaregiverReplySchema = z.object({
  code: z.string().optional(),
  codes: z.array(z.string()).optional(),
  value: z.number().optional(),
  text: z.string().optional(),
  unsure: z.boolean(),
});
