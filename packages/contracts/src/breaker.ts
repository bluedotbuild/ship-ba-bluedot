import { z } from "zod";
import { IsoSchema, NonEmpty } from "./common";

export const ProtocolRefSchema = z.object({
  id: NonEmpty,
  version: NonEmpty,
  /** SHA-256 hex (64 chars) del protocolo ejecutado. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/, "sha256 hex de 64 caracteres"),
  draftPendingClinicalReview: z.boolean(),
});
export type ProtocolRef = z.infer<typeof ProtocolRefSchema>;

export const BRANCHES = ["A_GUIDANCE", "B_URGENT", "C_READY_FOR_DX"] as const;
export const BranchSchema = z.enum(BRANCHES);
export type Branch = z.infer<typeof BranchSchema>;

export const ENGINE_STATES = [
  "COLLECTING_FACTS",
  "AWAITING_CONFIRMATION",
  "URGENT_ESCALATION",
  "READY_FOR_DOCTOR",
] as const;

/**
 * Veredicto del circuit breaker determinístico. Corre en CADA turno
 * (base, consulta, cada respuesta, cada check-in) y lo decide el motor, no el LLM.
 */
export const TriageVerdictSchema = z
  .object({
    status: z.enum(["collecting", "confirming", "tripped", "ready"]),
    /** null mientras recaba. */
    branch: BranchSchema.nullable(),
    engineState: z.enum(ENGINE_STATES),
    triggeredRuleId: z.string().nullable(),
    triggeredReason: z.string().nullable(),
    /** Red flag con confianza baja → confirmación forzada antes del Pager. */
    potentialRuleId: z.string().nullable(),
    urgentGuidance: z.string().nullable(),
    pagerEventId: z.string().nullable(),
    protocol: ProtocolRefSchema,
    evaluatedAtTurn: z.number().int().min(0),
    /** Se muestra en pantalla. */
    latencyMs: z.number().min(0),
    ranOn: z.enum(["device", "server"]),
  })
  .refine((v) => v.status !== "collecting" || v.branch === null, {
    message: "mientras recaba (collecting) la rama es null",
    path: ["branch"],
  })
  .refine((v) => v.status !== "tripped" || (v.branch === "B_URGENT" && v.triggeredRuleId !== null), {
    message: "tripped exige rama B_URGENT y triggeredRuleId",
    path: ["status"],
  });
export type TriageVerdict = z.infer<typeof TriageVerdictSchema>;
/** Alias del blueprint (§4). */
export const BreakerVerdictSchema = TriageVerdictSchema;
export type BreakerVerdict = TriageVerdict;

export const PAGER_STATES = ["sent", "delivered", "acked"] as const;
/** Alerta al pediatra. Estados sent → delivered → acked (nunca mostrar "enviado" como "recibido"). */
export const PagerAlertSchema = z.object({
  pagerEventId: NonEmpty,
  ruleId: NonEmpty,
  state: z.enum(PAGER_STATES),
});
export type PagerAlert = z.infer<typeof PagerAlertSchema>;

export const PagerAckSchema = z.object({ pagerEventId: NonEmpty, ackedAt: IsoSchema, doctorId: NonEmpty });
export type PagerAck = z.infer<typeof PagerAckSchema>;
