import { labelSimilarity, trackHypotheses, type HypothesisSeries } from "../../core/hypothesisTrack";
import type { TurnRecord } from "../../engine/loop";
import { es } from "../../i18n/es-AR";
import { differentialOf, type Differential } from "../diagnosis";

/**
 * Paleta categórica del diferencial, en orden fijo por id de serie (el color sigue a la hipótesis).
 * Validada con dataviz/validate_palette.js --mode light --surface #fffdf9 --pairs all: cualquier
 * combinación de estas hipótesis puede quedar junta en el top 3, por eso se valida todos-contra-todos.
 * Amarillo y aqua quedan por debajo de 3:1 contra la tarjeta: los compensan las etiquetas directas y la tabla.
 */
export const HYPOTHESIS_COLORS = ["#257de0", "#ec4647", "#00b894", "#f2a600", "#008a17"] as const;
/** Hipótesis del top 3 actual sin color propio (más series que colores): neutro oscuro, sigue enfatizada. */
export const OVERFLOW_COLOR = "#5f6b73";
/** Hipótesis que ya no están en el top 3 actual. */
export const MUTED_COLOR = "#c3c9ce";

export type ChartReading = {
  key: string;
  /** Marca corta del eje x ("1", "2", …, "F"). */
  tick: string;
  /** Encabezado de la tabla ("T1", …, "F"). */
  column: string;
  /** Nombre largo ("Turno 3", "Lectura final"). */
  name: string;
  diff: Differential;
  /** Turno cuya pregunta y respuesta precedieron a esta lectura (null en la primera). */
  before: TurnRecord | null;
};

export type SeriesView = HypothesisSeries & {
  color: string;
  /** En el top 3 de la última lectura: color pleno, línea de 2 px y etiqueta directa. */
  current: boolean;
  latestP: number | null;
  /** Etiqueta con la que apareció en cada lectura (null = fuera del top 3). */
  labelsAt: (string | null)[];
};

export type EvolutionModel = {
  readings: ChartReading[];
  /** Orden de presentación: top 3 actual por p descendente, después el resto. */
  series: SeriesView[];
  /** id de la serie líder por lectura. */
  leaders: (number | null)[];
};

/** Lecturas = turnos con diferencial (aceptado, o el último intento con salida) + la lectura final como «F». */
export function buildEvolution(turns: readonly TurnRecord[], readout: TurnRecord | null): EvolutionModel {
  const readings: ChartReading[] = [];
  turns.forEach((t, i) => {
    const diff = differentialOf(t);
    if (!diff || diff.length === 0) return;
    readings.push({
      key: `t${t.turn}`,
      tick: String(t.turn),
      column: es.panel.tableTick(t.turn),
      name: es.panel.turnLabel(t.turn),
      diff,
      before: turns[i - 1] ?? null,
    });
  });
  const finalDiff = readout?.accepted?.hypothesis.differential;
  if (finalDiff && finalDiff.length > 0) {
    readings.push({
      key: "final",
      tick: es.readout.chartTick,
      column: es.readout.chartTick,
      name: es.readout.turnTitle,
      diff: finalDiff,
      before: turns[turns.length - 1] ?? null,
    });
  }

  const tracked = trackHypotheses(readings.map((r) => ({ key: r.key, differential: r.diff })));
  const slots = assignColorSlots(tracked, readings.length);
  const lastIdx = readings.length - 1;
  const views: SeriesView[] = tracked.map((s) => {
    const latestP = lastIdx >= 0 ? (s.points[lastIdx] ?? null) : null;
    const current = latestP !== null;
    const slot = slots.get(s.id);
    const color = slot !== undefined ? HYPOTHESIS_COLORS[slot] : undefined;
    const labelsAt = s.points.map((p, idx) => {
      if (p === null) return null;
      const diff = readings[idx]?.diff ?? [];
      let best: string | null = null;
      let bestSim = -1;
      for (const h of diff) {
        if (h.p !== p) continue;
        const sim = Math.max(...s.aliases.map((a) => labelSimilarity(a, h.label)));
        if (sim > bestSim) {
          best = h.label;
          bestSim = sim;
        }
      }
      return best ?? s.label;
    });
    return { ...s, current, latestP, labelsAt, color: current ? (color ?? OVERFLOW_COLOR) : MUTED_COLOR };
  });
  const lastSeen = (s: SeriesView) => {
    for (let i = s.points.length - 1; i >= 0; i--) if (s.points[i] !== null) return i;
    return -1;
  };
  views.sort((a, b) => {
    if (a.current !== b.current) return a.current ? -1 : 1;
    if (a.current) return (b.latestP ?? 0) - (a.latestP ?? 0);
    const seen = lastSeen(b) - lastSeen(a);
    if (seen !== 0) return seen;
    return Math.max(...b.points.map((p) => p ?? 0)) - Math.max(...a.points.map((p) => p ?? 0));
  });

  const leaders = readings.map((_, idx) => {
    let best: SeriesView | null = null;
    for (const s of views) {
      const p = s.points[idx];
      if (p !== null && p !== undefined && (best === null || p > (best.points[idx] ?? 0))) best = s;
    }
    return best?.id ?? null;
  });

  return { readings, series: views, leaders };
}

/**
 * Asigna a cada hipótesis un lugar de la paleta recorriendo las lecturas en orden: al aparecer por
 * primera vez toma el lugar libre más bajo (libre = no lo usa ninguna hipótesis presente en la lectura
 * anterior ni en la actual). Es función solo de la historia, así que una lectura nueva nunca repinta
 * las anteriores, y el color nunca depende del ranking. Como a lo sumo hay 3 vivas a la vez, el top 3
 * actual siempre tiene color propio aunque el modelo haya pasado por muchas hipótesis.
 */
function assignColorSlots(series: readonly HypothesisSeries[], readingCount: number): Map<number, number> {
  const slotOf = new Map<number, number>();
  const aliveAt = (idx: number) => (idx < 0 ? [] : series.filter((s) => s.points[idx] !== null && s.points[idx] !== undefined));
  for (let idx = 0; idx < readingCount; idx++) {
    const held = new Set<number>();
    for (const s of aliveAt(idx - 1)) {
      const slot = slotOf.get(s.id);
      if (slot !== undefined) held.add(slot);
    }
    const alive = aliveAt(idx);
    // Primero conservan su lugar las que ya tenían uno (y no se lo ocupó otra viva); después, las nuevas.
    const pending: HypothesisSeries[] = [];
    for (const s of alive) {
      const slot = slotOf.get(s.id);
      const wasAlive = idx > 0 && s.points[idx - 1] !== null;
      if (slot !== undefined && (wasAlive || !held.has(slot))) held.add(slot);
      else pending.push(s);
    }
    for (const s of pending) {
      let slot = 0;
      while (held.has(slot) && slot < HYPOTHESIS_COLORS.length) slot++;
      if (slot >= HYPOTHESIS_COLORS.length) {
        slotOf.delete(s.id);
        continue;
      }
      slotOf.set(s.id, slot);
      held.add(slot);
    }
  }
  return slotOf;
}

/** Color de la barrita de la tabla: una sola tinta (pizarra), más oscura cuanto mayor es p. */
export function magnitudeColor(p: number): string {
  const t = Math.max(0, Math.min(1, p));
  const from = [0xc7, 0xcf, 0xd5];
  const to = [0x2f, 0x3d, 0x48];
  const c = from.map((f, i) => Math.round(f + ((to[i] ?? f) - f) * t));
  return `rgb(${c.join(",")})`;
}
