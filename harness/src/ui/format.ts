import type { Answer, Question } from "../core/types";
import { es } from "../i18n/es-AR";

/** Texto legible de una respuesta, para el chat y las tarjetas del panel. */
export function answerLabel(question: Question, answer: Answer): string {
  if (answer.unsure) return es.caregiver.unsure;
  const label = (c: string) => question.options.find((o) => o.code === c)?.label ?? c;
  const parts: string[] = [];
  if (answer.code !== undefined) parts.push(label(answer.code));
  if (answer.codes !== undefined) parts.push(answer.codes.length ? answer.codes.map(label).join(", ") : es.caregiver.noneOfThese);
  if (answer.value !== undefined) parts.push(question.unit ? `${answer.value} ${question.unit}` : String(answer.value));
  if (answer.text) parts.push(parts.length ? `“${answer.text}”` : answer.text);
  return parts.join(" — ");
}

export function pct(p: number): string {
  return `${Math.round(p * 100)}%`;
}

export function totalLatency(attempts: readonly { latency_ms: number }[]): number {
  return attempts.reduce((acc, a) => acc + a.latency_ms, 0);
}

/** Id DOM del TurnCard de un turno (el árbol de preguntas lo usa para saltar a la tarjeta). */
export function turnCardId(turn: number): string {
  return `turn-card-${turn}`;
}
