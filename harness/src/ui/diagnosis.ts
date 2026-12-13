import type { PanelOutput } from "../core/types";
import { findMatching } from "../core/hypothesisTrack";
import type { TurnRecord } from "../engine/loop";

export type Differential = PanelOutput["hypothesis"]["differential"];
export type Hypothesis = Differential[number];

/** Diferencial de un turno: la salida aceptada (o el último intento con salida si hubo fallback). */
export function differentialOf(t: TurnRecord): Differential | null {
  if (t.accepted) return t.accepted.hypothesis.differential;
  const lastWithOutput = [...t.attempts].reverse().find((a) => a.output !== null);
  return lastWithOutput?.output?.hypothesis.differential ?? null;
}

/** Diferencial del turno anterior más cercano que tenga salida (para calcular deltas). */
export function previousDifferential(turns: readonly TurnRecord[], index: number): Differential | null {
  for (let i = index - 1; i >= 0; i--) {
    const t = turns[i];
    const d = t ? differentialOf(t) : null;
    if (d) return d;
  }
  return null;
}

export type Delta = { kind: "new" } | { kind: "up" | "down" | "same"; pp: number };

/**
 * Cambio de una hipótesis respecto de la lectura anterior, en puntos porcentuales.
 * Empareja por similitud de etiqueta (no igualdad exacta): un renombre no cuenta como «nueva».
 */
export function deltaOf(h: Hypothesis, prev: Differential | null): Delta | null {
  if (!prev) return null;
  const before = findMatching(h.label, prev);
  if (!before) return { kind: "new" };
  const pp = Math.round((h.p - before.p) * 100);
  return { kind: pp > 0 ? "up" : pp < 0 ? "down" : "same", pp };
}

export type Reading = { record: TurnRecord; diff: Differential; isReadout: boolean };

export type DiagnosisView = {
  current: Reading;
  previous: Reading | null;
  /** Probabilidad no asignada al top 3 (1 − suma), acotada a [0, 1]. */
  remaining: number;
  sorted: Differential;
};

/**
 * Fuente del «Diagnóstico del panel»: la lectura final si existe (y fue aceptada),
 * si no, el último turno aceptado. La lectura anterior es el turno aceptado previo.
 */
export function diagnosisView(turns: readonly TurnRecord[], readout: TurnRecord | null): DiagnosisView | null {
  const accepted = turns.filter((t) => t.accepted !== null && t.accepted.hypothesis.differential.length > 0);
  let current: Reading | null = null;
  let previous: Reading | null = null;
  const toReading = (record: TurnRecord, isReadout: boolean): Reading | null =>
    record.accepted ? { record, diff: record.accepted.hypothesis.differential, isReadout } : null;

  if (readout?.accepted && readout.accepted.hypothesis.differential.length > 0) {
    current = toReading(readout, true);
    const last = accepted[accepted.length - 1];
    previous = last ? toReading(last, false) : null;
  } else {
    const last = accepted[accepted.length - 1];
    const before = accepted[accepted.length - 2];
    current = last ? toReading(last, false) : null;
    previous = before ? toReading(before, false) : null;
  }
  if (!current) return null;
  const sorted = [...current.diff].sort((a, b) => b.p - a.p).slice(0, 3);
  const sum = sorted.reduce((acc, d) => acc + d.p, 0);
  return { current, previous, remaining: Math.max(0, Math.min(1, 1 - sum)), sorted };
}
