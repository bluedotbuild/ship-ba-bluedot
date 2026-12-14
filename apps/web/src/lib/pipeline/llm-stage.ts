import { createHash } from "node:crypto";
import { currentByok, llmModelFor, redactSecrets, safeErrorMessage } from "@/lib/triage/byok";
import { generateText, Output } from "ai";
import { z } from "zod";
import { JEV_QUESTION_BANK, jevQuestion, type JevBankAnswer } from "@upa/triage-core";
import { DEFAULT_TRIAGE_MODEL, hasGatewayAuth } from "@/lib/triage/extractor";

/**
 * Etapa 3 del pipeline: el LLM hace preguntas nuevas hasta que corta. Detrás del mismo corte que el resto
 * (hasGatewayAuth respeta LLM_DISABLED): sin LLM, un guion simulado determinístico (mock), sin red.
 */

export interface LlmQuestion {
  readonly id: string;
  readonly text: string;
  readonly help: string | null;
}

export type LlmNext =
  | { kind: "ask"; question: LlmQuestion; source: "llm" | "mock"; note?: string | null }
  | { kind: "stop"; source: "llm" | "mock"; note: string | null };

export interface LlmStageInput {
  readonly ageMonths: number;
  readonly facts: readonly { slot: string; value: number | boolean }[];
  readonly bankAnswers: readonly JevBankAnswer[];
  readonly transcript: readonly { question: string; answer: string }[];
  readonly asked: readonly string[];
  readonly turnsLeft: number;
  readonly posterior: readonly { id: string; label: string; probability: number }[];
}

/** true si la etapa 3 puede usar el LLM real (hay credencial y el corte no está activo). */
export function llmStageAvailable(env: Record<string, string | undefined> = process.env): boolean {
  // BYOK: la key del visitante habilita el LLM real solo para su pedido, aunque el LLM del proyecto esté apagado.
  return currentByok() !== null || hasGatewayAuth(env);
}

/** Mock: preguntas del banco de Jev que todavía no se respondieron, en orden fijo; determinístico y sin red. */
export function mockNextLlmQuestion(input: LlmStageInput): LlmNext {
  const answered = new Set(input.bankAnswers.map((a) => a.questionId));
  const asked = new Set(input.asked);
  const q = JEV_QUESTION_BANK.find((b) => !b.coreSlot && !answered.has(b.id) && !asked.has(b.id));
  if (!q || input.turnsLeft <= 0) return { kind: "stop", source: "mock", note: null };
  return { kind: "ask", question: { id: q.id, text: q.text, help: q.help }, source: "mock" };
}

const LlmOutSchema = z.object({
  action: z.enum(["ask", "stop"]),
  question: z.string().max(240).nullable(),
});

const cache = new Map<string, LlmNext>();

export async function nextLlmQuestion(input: LlmStageInput): Promise<LlmNext> {
  if (!llmStageAvailable() || input.turnsLeft <= 0) return mockNextLlmQuestion(input);
  // La caché separa simulado/real y cada key de visitante (huella, nunca la key) para no mezclar respuestas.
  const byok = currentByok();
  const who = byok ? "byok:" + createHash("sha256").update(byok.key).digest("hex").slice(0, 16) : "server";
  const key = JSON.stringify([who, input.ageMonths, input.facts, input.bankAnswers, input.transcript, input.asked, input.turnsLeft]);
  const hit = cache.get(key);
  if (hit) return hit;
  let out: LlmNext;
  try {
    const result = await generateText({
      model: llmModelFor(process.env.TRIAGE_PIPELINE_MODEL || DEFAULT_TRIAGE_MODEL),
      system:
        "Sos el asistente de un pediatra en la última etapa de un interrogatorio. El protocolo y Jev ya preguntaron lo suyo. " +
        "Decidí si hace falta UNA pregunta nueva y breve para el padre o la madre (action=ask y question), o si ya alcanza para proponer el diagnóstico (action=stop). " +
        "No repitas preguntas ya hechas, no des indicaciones ni diagnostiques en la pregunta. La urgencia la decide el protocolo, no vos.",
      prompt: JSON.stringify({
        ageMonths: input.ageMonths,
        facts: input.facts,
        respuestasPrevias: input.bankAnswers.map((a) => ({ pregunta: jevQuestion(a.questionId)?.text ?? a.questionId, respuesta: a.answer })),
        preguntasDelLlm: input.transcript,
        turnosRestantes: input.turnsLeft,
        probabilidadJev: input.posterior.slice(0, 3),
      }),
      output: Output.object({ schema: LlmOutSchema }),
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(12000),
    });
    const o = result.output;
    const text = o.question?.trim();
    out = o.action === "ask" && text
      ? { kind: "ask", question: { id: "llm-" + (input.asked.length + 1), text, help: null }, source: "llm" }
      : { kind: "stop", source: "llm", note: null };
  } catch (e) {
    const m = mockNextLlmQuestion(input);
    out = { ...m, note: "El LLM no respondió: la etapa 3 sigue en modo simulado." } as LlmNext;
    void e;
  }
  cache.set(key, out);
  return out;
}
