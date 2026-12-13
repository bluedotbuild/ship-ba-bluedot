/** Reloj inyectable: el servidor es la única fuente de observedAt (lo que diga el LLM o el cliente se ignora). */
export type Clock = () => number;
export const systemClock: Clock = () => Date.now();

const AR_OFFSET_MS = -3 * 60 * 60 * 1000;
const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** ISO-8601 con zona explícita de Buenos Aires (-03:00, sin horario de verano). Ej.: 2026-12-13T03:00:40.000-03:00 */
export function toBuenosAiresIso(ms: number): string {
  const d = new Date(ms + AR_OFFSET_MS);
  return (
    d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()) +
    "T" + pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes()) + ":" + pad(d.getUTCSeconds()) + "." + pad(d.getUTCMilliseconds(), 3) +
    "-03:00"
  );
}
