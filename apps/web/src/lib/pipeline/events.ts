import { z } from "zod";
import { JEV_QUESTION_BANK } from "@upa/triage-core";
import { PatientBaseInputSchema, TurnInputSchema } from "@/lib/triage/schemas";

/**
 * Pipeline conectado Graph → Jev → LLM. Eventos que manda el navegador; el servidor los re-ejecuta con el motor
 * (@upa/triage-core) y arma UNA cadena de auditoría SHA-256 donde cada turno lleva la etapa que lo preguntó (turnId).
 */
export type PipelineStage = "graph" | "jev" | "llm";

export const PIPELINE_VERSION = "pipeline-v1";
/** Tope de preguntas nuevas del LLM en la etapa 3. */
export const LLM_MAX_TURNS = 3;

const bankIds = JEV_QUESTION_BANK.filter((q) => !q.coreSlot).map((q) => q.id) as [string, ...string[]];

export const PipelineEventSchema = z.discriminatedUnion("kind", [
  /** Etapa 1: relato o respuesta a una pregunta del protocolo (mismo formato que /api/consult). */
  z.object({ kind: z.literal("graph"), turnInput: TurnInputSchema }),
  /** Etapa 1: «No sé» en una pregunta del protocolo. */
  z.object({ kind: z.literal("graph_skip"), slot: z.string().min(1).max(60) }),
  /** Etapa 2: respuesta a la pregunta que eligió Jev. */
  z.object({ kind: z.literal("jev"), questionId: z.enum(bankIds), answer: z.enum(["yes", "no", "unsure"]) }),
  /** Etapa 3: respuesta a la pregunta nueva del LLM. `text` null = no se pudo preguntar (LLM sin respuesta) → pasa al diagnóstico. */
  z.object({
    kind: z.literal("llm"),
    questionId: z.string().min(1).max(60),
    text: z.string().min(1).max(300).nullable(),
    answer: z.enum(["yes", "no", "unsure"]).nullable(),
    source: z.enum(["llm", "mock"]),
    /** Texto exacto de la pregunta que se respondió, tal como la emitió el servidor, con su sello. */
    questionText: z.string().min(1).max(300).optional(),
    questionSeal: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  }),
]);
export type PipelineEvent = z.infer<typeof PipelineEventSchema>;

export const PipelineRunRequestSchema = z.object({
  patientBase: PatientBaseInputSchema,
  events: z.array(PipelineEventSchema).max(40).default([]),
  /** Id aleatorio de esta consulta (lo genera el navegador al empezar). Separa consultas del mismo paciente. */
  consultationId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/).optional(),
  /** Instante de inicio de la consulta (ISO). Hace que los timestamps y hashes de turnos previos no cambien al re-ejecutar. */
  startedAt: z.string().datetime({ offset: true }).optional(),
});
export type PipelineRunRequest = z.infer<typeof PipelineRunRequestSchema>;

/** Etapa codificada en el turnId (entra al traceHash: cambiar la etapa de un turno rompe la cadena). */
export function stageOfTurnId(turnId: string): PipelineStage | "base" {
  const m = /^p\d+-(graph|jev|llm)(?:-|$)/.exec(turnId);
  return m ? (m[1] as PipelineStage) : "base";
}
