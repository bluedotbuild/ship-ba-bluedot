import { z } from "zod";
import { CompletenessSchema, FactSlotIdSchema } from "./slots";
import { TriageVerdictSchema } from "./breaker";
import { GenerativeWidgetSpecSchema } from "./widgets";
import { IsoSchema, NonEmpty, ProviderKindSchema } from "./common";

/** Qué le pide el sistema al padre en este turno. */
export const NextTurnDirectiveSchema = z.object({
  caseId: NonEmpty,
  turnId: NonEmpty,
  /** Idempotencia y "propuesta vieja". */
  revision: z.number().int().min(0),
  index: z.number().int().min(0),
  type: z.enum(["ask", "confirm", "measure", "done", "escalate"]),
  origin: z.enum(["protocol", "generative"]),
  /** Cada directiva apunta a slots que pidió el motor; sin targetSlots se rechaza. */
  targetSlots: z.array(FactSlotIdSchema),
  /** Texto en español rioplatense. */
  prompt: NonEmpty,
  /** null si type es done o escalate. */
  widget: GenerativeWidgetSpecSchema.nullable(),
  clinicalRationale: z.object({
    forParent: NonEmpty,
    forDoctor: NonEmpty,
    expectedFlip: z.boolean(),
  }),
  completeness: CompletenessSchema,
  safety: TriageVerdictSchema,
  plannedBy: ProviderKindSchema,
});
export type NextTurnDirective = z.infer<typeof NextTurnDirectiveSchema>;

export const TurnAnswerPayloadSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), text: NonEmpty }),
  z.object({ kind: z.literal("choice"), optionIds: z.array(NonEmpty).min(1) }),
  z.object({ kind: z.literal("number"), value: z.number(), unit: NonEmpty }),
  z.object({
    kind: z.literal("measure_temperature"),
    valueC: z.number(),
    method: z.enum(["axilar", "rectal"]),
  }),
  z.object({
    kind: z.literal("measure_respiratory"),
    tapTimestampsMs: z.array(z.number().min(0)),
    windowSeconds: z.number().positive(),
    rpm: z.number().min(0),
    interrupted: z.boolean(),
  }),
  z.object({
    kind: z.literal("measure_retractions"),
    selectedExampleId: NonEmpty,
    /** null = "no sé". */
    present: z.boolean().nullable(),
  }),
  z.object({ kind: z.literal("photo"), uploadId: NonEmpty }),
  z.object({ kind: z.literal("skip"), reason: z.enum(["no_se", "no_puedo_medir"]) }),
]);

export const TurnAnswerSchema = z.object({
  caseId: NonEmpty,
  turnId: NonEmpty,
  revision: z.number().int().min(0),
  /** Doble click = una sola respuesta. */
  clientMutationId: NonEmpty,
  answeredAt: IsoSchema,
  payload: TurnAnswerPayloadSchema,
});
export type TurnAnswer = z.infer<typeof TurnAnswerSchema>;

/** Un turno del intake: la directiva y, si ya respondió, la respuesta del padre. */
export const IntakeTurnSchema = z.object({
  directive: NextTurnDirectiveSchema,
  answer: TurnAnswerSchema.nullable(),
});
export type IntakeTurn = z.infer<typeof IntakeTurnSchema>;
