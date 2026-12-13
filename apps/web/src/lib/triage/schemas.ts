import { z } from "zod";
import { BranchSchema, FactSlotIdSchema, IsoSchema, PatientBaseSchema, SlotObservationSchema, slotValueIssue } from "@upa/contracts";
import { JEV_QUESTION_BANK } from "@upa/triage-core";

/** Límites duros de la API (anti-abuso). El presupuesto de turnos del protocolo es 8: 24 deja margen para confirmaciones. */
export const MAX_AUDIT_TURNS = 24;
export const MAX_BODY_BYTES = 512 * 1024;
export const MAX_TEXT_CHARS = 2000;

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/, "hex SHA-256 de 64 caracteres");
export const CaseIdSchema = z.string().regex(/^[A-Za-z0-9_-]{6,80}$/, "caseId: 6 a 80 caracteres [A-Za-z0-9_-]");
const ShortText = (max: number) => z.string().trim().min(1).max(max);

/** Perfil base que manda el cliente. ageMonths se ignora: el servidor lo deriva de birthDate al instante del turno. */
export const PatientBaseInputSchema = z.object({
  childName: ShortText(80),
  birthDate: IsoSchema,
  weightKg: z.number().min(0.5).max(150),
  conditions: z.array(ShortText(120)).max(20).default([]),
  allergies: z.array(ShortText(120)).max(20).default([]),
  ageMonths: z.number().int().min(0).max(216).optional(),
});
export type PatientBaseInput = z.infer<typeof PatientBaseInputSchema>;

const SlotValue = z.union([z.number().finite(), z.boolean()]);

/** Slots que el padre responde. age_months queda afuera: la edad sale solo de birthDate (patientBase). */
export const AnswerableSlotSchema = FactSlotIdSchema.exclude(["age_months"]);

const slotAnswer = <K extends string>(kind: K) =>
  z
    .object({ kind: z.literal(kind), slot: AnswerableSlotSchema, value: SlotValue })
    .superRefine((v, ctx) => {
      const issue = slotValueIssue(v.slot, v.value);
      if (issue) ctx.addIssue({ code: "custom", message: issue, path: ["value"] });
    });

/**
 * Entrada de un turno del padre:
 * - text: texto libre (extractor determinístico + LLM opcional).
 * - widget: respuesta estructurada de un micro-widget (autoritativa, sin LLM).
 * - confirm: el padre confirma un dato en conflicto o de baja confianza (autoritativa, sin LLM).
 * - tap_counter: medición guiada de FR; el servidor recalcula las rpm desde los taps.
 */
export const TurnInputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), text: ShortText(MAX_TEXT_CHARS) }),
  slotAnswer("widget"),
  slotAnswer("confirm"),
  /** "No sé": no aporta evidencia; el slot sigue abierto. */
  z.object({ kind: z.literal("unsure"), slot: AnswerableSlotSchema }),
  z.object({
    kind: z.literal("tap_counter"),
    slot: z.literal("respiratory_rate"),
    tapTimestampsMs: z.array(z.number().finite().min(0)).max(300),
    windowSeconds: z.union([z.literal(15), z.literal(30), z.literal(60)]),
    /** Lo que calculó el cliente: solo informativo, nunca se usa como evidencia. */
    reportedRpm: z.number().finite().min(0).optional(),
  }),
]);
export type TurnInputRequest = z.infer<typeof TurnInputSchema>;

const DecisionFactSchema = z.object({ slot: FactSlotIdSchema, value: z.union([z.number().finite(), z.boolean()]) });

/** DecisionPayloadV2 de @upa/triage-core (computeDecisionHash además lo canonicaliza y rechaza duplicados). */
export const DecisionPayloadSchema = z.object({
  schemaVersion: z.literal(2),
  engineVersion: z.string().min(1).max(80),
  protocolSha256: Hex64,
  confidenceThreshold: z.number().min(0).max(1),
  screenSlots: z.array(FactSlotIdSchema).max(32),
  status: z.enum(["collecting", "confirming", "tripped", "ready"]),
  branch: BranchSchema.nullable(),
  normalizedFacts: z.array(DecisionFactSchema).max(32),
  pendingFacts: z.array(DecisionFactSchema).max(32),
  conflictSlots: z.array(FactSlotIdSchema).max(32),
  missingRequired: z.array(FactSlotIdSchema).max(32),
  flippableSlots: z.array(FactSlotIdSchema).max(32),
  triggeredRuleIds: z.array(z.string().min(1).max(80)).max(32),
  potentialRuleId: z.string().max(80).nullable(),
  isComplete: z.boolean(),
  isTerminal: z.boolean(),
  canProceedToDiagnosis: z.boolean(),
  needsManualReview: z.boolean(),
});

/**
 * Turno de auditoría tal como lo devuelve /api/consult. La forma se valida acá; la integridad (hashes, cadena,
 * re-ejecución del motor) la valida verifyCaseAuditChain. Las claves desconocidas se descartan, lo que cambia el
 * inputHash: agregar campos a la evidencia también se detecta como alteración.
 */
export const AuditTurnSchema = z.object({
  schemaVersion: z.literal(2),
  caseId: CaseIdSchema,
  seq: z.number().int().min(1),
  turnId: ShortText(120),
  observedAt: IsoSchema,
  inputHash: Hex64,
  decisionHash: Hex64,
  ranOn: z.enum(["device", "server"]),
  pagerEventId: z.string().max(120).nullable(),
  input: z.object({
    ruleFacts: z.array(SlotObservationSchema).max(64),
    modelFacts: z.array(SlotObservationSchema).max(64),
    base: PatientBaseSchema.nullable(),
    screenSlots: z.array(FactSlotIdSchema).max(32),
    confidenceThreshold: z.number().min(0).max(1),
    turnBudget: z.number().int().min(1).max(64),
  }),
  decision: DecisionPayloadSchema,
  previousHash: Hex64,
  traceHash: Hex64,
});

export const AuditTrailSchema = z.array(AuditTurnSchema).max(MAX_AUDIT_TURNS);

export const ConsultRequestSchema = z
  .object({
    caseId: CaseIdSchema.optional(),
    /** Revisión que el cliente cree vigente (= cantidad de turnos). Si no coincide → 409 (doble click / pestaña vieja). */
    revision: z.number().int().min(0).optional(),
    patientBase: PatientBaseInputSchema.optional(),
    turnInput: TurnInputSchema,
    /** Modo stateless: la cadena completa + el sello del servidor sobre su head. */
    auditTrail: AuditTrailSchema.optional(),
    headSeal: Hex64.optional(),
  })
  .refine((r) => r.caseId !== undefined || r.patientBase !== undefined, {
    message: "un caso nuevo necesita patientBase",
    path: ["patientBase"],
  });
export type ConsultRequestBody = z.infer<typeof ConsultRequestSchema>;

/** Respuestas al banco de preguntas de Jev (no son hechos del protocolo: no entran al decisionHash). */
export const BankAnswersSchema = z
  .array(z.object({ questionId: z.enum(JEV_QUESTION_BANK.filter((q) => !q.coreSlot).map((q) => q.id) as [string, ...string[]]), answer: z.enum(["yes", "no", "unsure"]), source: z.enum(["relato", "pregunta"]) }))
  .max(16)
  .refine((list) => new Set(list.map((a) => a.questionId)).size === list.length, { message: "bankAnswers: una respuesta por pregunta" });

export const DiagnoseRequestSchema = z.object({
  caseId: CaseIdSchema,
  revision: z.number().int().min(1),
  auditTrail: AuditTrailSchema.min(1),
  headSeal: Hex64.optional(),
  bankAnswers: BankAnswersSchema.optional(),
});
export type DiagnoseRequestBody = z.infer<typeof DiagnoseRequestSchema>;

export const SignRequestSchema = z.object({
  caseId: CaseIdSchema,
  revision: z.number().int().min(1),
  auditTrail: AuditTrailSchema.min(1),
  headSeal: Hex64.optional(),
  proposalHash: Hex64,
  /** Modo stateless: la propuesta completa + el sello del servidor (si la instancia no la tiene en memoria). */
  proposal: z.looseObject({}).optional(),
  proposalSeal: Hex64.optional(),
  selectedDiagnosisId: ShortText(120),
  selectedTreatmentId: ShortText(120),
  clinicianName: ShortText(120),
});
export type SignRequestBody = z.infer<typeof SignRequestSchema>;
