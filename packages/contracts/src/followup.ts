import { z } from "zod";
import { FactSlotIdSchema, FactValueSchema } from "./slots";
import { TriageVerdictSchema } from "./breaker";
import { NextTurnDirectiveSchema, TurnAnswerSchema } from "./turns";
import { NonEmpty } from "./common";

export const DoctorUpdateSchema = z.object({
  checkInId: NonEmpty,
  headline: NonEmpty,
  severity: z.enum(["improving", "stable", "worse", "escalated", "no_response"]),
  deltas: z.array(
    z.object({
      slot: FactSlotIdSchema,
      from: FactValueSchema.nullable(),
      to: FactValueSchema,
    }),
  ),
});
export type DoctorUpdate = z.infer<typeof DoctorUpdateSchema>;

/** Check-in de seguimiento: el agente durable vuelve y re-ejecuta el mismo breaker. */
export const FollowUpCheckSchema = z.object({
  caseId: NonEmpty,
  checkInId: NonEmpty,
  n: z.number().int().min(1),
  scheduledAtHours: z.number().min(0),
  simulatedNowHours: z.number().min(0),
  status: z.enum(["sleeping", "awaiting_parent", "answered", "no_response", "escalated"]),
  eveSessionId: NonEmpty,
  directives: z.array(NextTurnDirectiveSchema),
  answers: z.array(TurnAnswerSchema),
  verdict: TriageVerdictSchema.nullable(),
  doctorUpdate: DoctorUpdateSchema.nullable(),
});
export type FollowUpCheck = z.infer<typeof FollowUpCheckSchema>;
/** Alias del blueprint (§4). */
export const FollowUpCheckInSchema = FollowUpCheckSchema;
export type FollowUpCheckIn = FollowUpCheck;
