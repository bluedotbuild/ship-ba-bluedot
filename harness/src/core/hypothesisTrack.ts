import { normalizeText } from "./validate";

/**
 * Seguimiento de hipótesis entre turnos. El modelo a veces renombra una misma hipótesis
 * ("Otitis media aguda derecha" → "Otitis media aguda"); esto las une en una sola serie
 * para que el gráfico y los deltas muestren su evolución real.
 */

const STOPWORDS = new Set(["de", "del", "la", "el", "los", "las", "y", "o", "u", "con", "sin", "por", "en", "a", "un", "una", "e"]);

export function labelTokens(label: string): Set<string> {
  return new Set(
    normalizeText(label.replace(/[/()\-–—,]/g, " "))
      .split(" ")
      .filter((t) => t.length > 1 && !STOPWORDS.has(t)),
  );
}

/** 1 = misma hipótesis; 0 = nada en común. Subconjunto (p.ej. "Otitis" ⊂ "Otitis media aguda") cuenta como 0.9. */
export function labelSimilarity(a: string, b: string): number {
  if (normalizeText(a) === normalizeText(b)) return 1;
  const ta = labelTokens(a);
  const tb = labelTokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  if (inter === 0) return 0;
  if (inter === Math.min(ta.size, tb.size)) return 0.9;
  return inter / (ta.size + tb.size - inter);
}

export const SAME_HYPOTHESIS_THRESHOLD = 0.5;

export type Reading = { key: string; differential: readonly { label: string; p: number }[] };

export type HypothesisSeries = {
  /** Índice estable por orden de aparición: sirve para asignar el color (el color sigue a la hipótesis). */
  id: number;
  /** Etiqueta más reciente. */
  label: string;
  /** Todas las etiquetas con las que apareció. */
  aliases: string[];
  /** p por lectura (mismo largo que readings); null = fuera del top 3 en esa lectura. */
  points: (number | null)[];
};

/** Une las hipótesis de cada lectura con las series existentes (cada serie, a lo sumo una vez por lectura). */
export function trackHypotheses(readings: readonly Reading[]): HypothesisSeries[] {
  const series: HypothesisSeries[] = [];
  readings.forEach((r, idx) => {
    const used = new Set<number>();
    // Pares (hipótesis, serie) ordenados por similitud: emparejamiento codicioso del mejor al peor.
    const pairs: { h: number; s: number; sim: number }[] = [];
    r.differential.forEach((h, hi) => {
      series.forEach((s, si) => {
        const sim = Math.max(...s.aliases.map((a) => labelSimilarity(a, h.label)));
        if (sim >= SAME_HYPOTHESIS_THRESHOLD) pairs.push({ h: hi, s: si, sim });
      });
    });
    pairs.sort((a, b) => b.sim - a.sim);
    const assigned = new Map<number, number>();
    for (const p of pairs) {
      if (assigned.has(p.h) || used.has(p.s)) continue;
      assigned.set(p.h, p.s);
      used.add(p.s);
    }
    r.differential.forEach((h, hi) => {
      let si = assigned.get(hi);
      if (si === undefined) {
        si = series.length;
        series.push({ id: si, label: h.label, aliases: [], points: Array<number | null>(idx).fill(null) });
      }
      const s = series[si]!;
      s.label = h.label;
      if (!s.aliases.includes(h.label)) s.aliases.push(h.label);
      s.points[idx] = h.p;
    });
    for (const s of series) if (s.points.length <= idx) s.points[idx] = null;
  });
  return series;
}

/** Busca en un diferencial anterior la hipótesis equivalente a `label` (para deltas entre turnos). */
export function findMatching<T extends { label: string }>(label: string, previous: readonly T[]): T | undefined {
  let best: T | undefined;
  let bestSim = 0;
  for (const h of previous) {
    const sim = labelSimilarity(label, h.label);
    if (sim >= SAME_HYPOTHESIS_THRESHOLD && sim > bestSim) {
      best = h;
      bestSim = sim;
    }
  }
  return best;
}
