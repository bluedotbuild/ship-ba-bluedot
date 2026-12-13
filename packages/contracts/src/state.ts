import { z } from "zod";
import { CONTRACT_VERSION, NonEmpty, ProviderModeSchema } from "./common";
import { CompletenessSchema, SlotObservationSchema } from "./slots";
import { PatientBaseSchema } from "./patient";
import { TriageVerdictSchema } from "./breaker";
import { IntakeTurnSchema } from "./turns";
import { DiagnosisProposalSchema, DoctorApprovalSchema } from "./diagnosis";
import { FollowUpCheckSchema } from "./followup";

export const INTAKE_PHASES = [
  "base",
  "consult",
  "questioning",
  "confirming",
  "awaiting_doctor",
  "decided",
  "following_up",
  "escalated",
] as const;

/** Estado completo del caso: lo que devuelve GET /api/cases/:caseId. */
export const IntakeStateSchema = z.object({
  caseId: NonEmpty,
  contractVersion: z.literal(CONTRACT_VERSION),
  revision: z.number().int().min(0),
  phase: z.enum(INTAKE_PHASES),
  provider: ProviderModeSchema,
  base: PatientBaseSchema.nullable(),
  consultText: z.string().nullable(),
  turns: z.array(IntakeTurnSchema),
  facts: z.array(SlotObservationSchema),
  breaker: TriageVerdictSchema,
  completeness: CompletenessSchema,
  diagnosis: DiagnosisProposalSchema.nullable(),
  decision: DoctorApprovalSchema.nullable(),
  followUps: z.array(FollowUpCheckSchema),
  simulatedNowHours: z.number().min(0),
});
export type IntakeState = z.infer<typeof IntakeStateSchema>;
