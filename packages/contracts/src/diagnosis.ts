import { z } from "zod";
import { FactSlotIdSchema } from "./slots";
import { ProtocolRefSchema } from "./breaker";
import { IsoSchema, NonEmpty } from "./common";

export const TreatmentPlanSchema = z.object({
  id: NonEmpty,
  summary: NonEmpty,
  /** doseMg lo calcula el core (peso × doseMgPerKg), nunca el LLM. */
  meds: z.array(
    z.object({
      name: NonEmpty,
      doseMgPerKg: z.number().positive(),
      doseMg: z.number().positive(),
      everyHours: z.number().positive(),
      days: z.number().positive(),
    }),
  ),
  homeCare: z.array(NonEmpty),
  returnPrecautions: z.array(NonEmpty),
  followUp: z.object({
    checkInsAtHours: z.array(z.number().positive()),
    watchSlots: z.array(FactSlotIdSchema),
  }),
});
export type TreatmentPlan = z.infer<typeof TreatmentPlanSchema>;

export const DifferentialSchema = z.object({
  id: NonEmpty,
  label: NonEmpty,
  rank: z.number().int().min(1),
  /** Ranking estimado, NO calibrado. */
  probability: z.number().min(0).max(1).nullable(),
  reasoning: NonEmpty,
  supportingFactIds: z.array(NonEmpty),
  againstFactIds: z.array(NonEmpty),
  mustNotMiss: z.boolean(),
});
export type Differential = z.infer<typeof DifferentialSchema>;

export const DiagnosisProposalSchema = z.object({
  caseId: NonEmpty,
  /** La propuesta queda atada a una revisión: una propuesta vieja no se puede aprobar. */
  revision: z.number().int().min(0),
  model: NonEmpty,
  createdAt: IsoSchema,
  protocol: ProtocolRefSchema,
  differentials: z.array(DifferentialSchema),
  suggestedTreatment: TreatmentPlanSchema.nullable(),
  dataGaps: z.array(z.string()),
  /** Citas a hechos inexistentes que el motor descartó. */
  rejectedCitations: z.number().int().min(0),
  /** Local: "unavailable_offline" (pendiente hasta que vuelva la señal). */
  status: z.enum(["ok", "unavailable_offline"]),
});
export type DiagnosisProposal = z.infer<typeof DiagnosisProposalSchema>;

/** Aprobación del pediatra (1 click). */
export const DoctorApprovalSchema = z.object({
  caseId: NonEmpty,
  revision: z.number().int().min(0),
  doctorId: NonEmpty,
  chosenDifferentialId: NonEmpty,
  treatment: TreatmentPlanSchema,
  decidedAt: IsoSchema,
});
export type DoctorApproval = z.infer<typeof DoctorApprovalSchema>;
/** Alias del blueprint (§4). */
export const DoctorDecisionSchema = DoctorApprovalSchema;
export type DoctorDecision = DoctorApproval;
