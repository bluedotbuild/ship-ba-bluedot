import { z } from "zod";
import { NonEmpty } from "./common";
import { DiagnosisProposalSchema, DoctorApprovalSchema } from "./diagnosis";
import { DoctorUpdateSchema, FollowUpCheckSchema } from "./followup";
import { NextTurnDirectiveSchema } from "./turns";
import { PagerAlertSchema, TriageVerdictSchema } from "./breaker";
import { SlotObservationSchema } from "./slots";

/** Rutas HTTP del contrato. Los :params son segmentos de path. */
export const API = {
  createCase: { method: "POST", path: "/api/cases" }, // PatientBase → IntakeState
  consult: { method: "POST", path: "/api/cases/:caseId/consult" }, // {text} → NextTurnDirective
  answer: { method: "POST", path: "/api/cases/:caseId/turns" }, // TurnAnswer → NextTurnDirective
  state: { method: "GET", path: "/api/cases/:caseId" }, // → IntakeState
  stream: { method: "GET", path: "/api/cases/:caseId/stream" }, // SSE StreamEvent
  diagnose: { method: "POST", path: "/api/cases/:caseId/diagnosis" }, // → DiagnosisProposal
  decide: { method: "POST", path: "/api/cases/:caseId/decision" }, // DoctorApproval → IntakeState
  checkInAnswer: { method: "POST", path: "/api/cases/:caseId/followups/:checkInId" },
  simulate: { method: "POST", path: "/api/cases/:caseId/simulate" }, // {advanceHours: 6}
  pagerAck: { method: "POST", path: "/api/pager/:pagerEventId/ack" },
  health: { method: "GET", path: "/api/health" },
} as const;

/** Cuerpo de POST /api/cases/:caseId/consult. */
export const ConsultRequestSchema = z.object({ text: NonEmpty.max(2000) });
export type ConsultRequest = z.infer<typeof ConsultRequestSchema>;

/** Cuerpo de POST /api/cases/:caseId/simulate. */
export const SimulateRequestSchema = z.object({ advanceHours: z.number().positive().max(24) });
export type SimulateRequest = z.infer<typeof SimulateRequestSchema>;

/** Respuesta de GET /api/health. */
export const HealthResponseSchema = z.object({
  ok: z.literal(true),
  service: z.literal("upa-ship-ba"),
  contractVersion: NonEmpty,
  timestamp: NonEmpty,
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

/** Eventos SSE de GET /api/cases/:caseId/stream. */
export const StreamEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("directive.delta"), turnId: NonEmpty, textDelta: z.string() }),
  z.object({ type: z.literal("directive"), data: NextTurnDirectiveSchema }),
  z.object({ type: z.literal("facts"), data: z.array(SlotObservationSchema) }),
  /** En CADA turno. */
  z.object({ type: z.literal("breaker"), data: TriageVerdictSchema }),
  z.object({ type: z.literal("pager"), data: PagerAlertSchema }),
  z.object({ type: z.literal("diagnosis.delta"), textDelta: z.string() }),
  z.object({ type: z.literal("diagnosis.proposed"), data: DiagnosisProposalSchema }),
  z.object({ type: z.literal("doctor.decided"), data: DoctorApprovalSchema }),
  z.object({ type: z.literal("followup.checkin"), data: FollowUpCheckSchema }),
  z.object({ type: z.literal("followup.update"), data: DoctorUpdateSchema }),
  z.object({ type: z.literal("clock"), simulatedNowHours: z.number().min(0) }),
]);
export type StreamEvent = z.infer<typeof StreamEventSchema>;
