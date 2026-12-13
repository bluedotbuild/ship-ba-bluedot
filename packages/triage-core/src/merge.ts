import type { FactSlotId, FactValue, SlotObservation } from "@upa/contracts";

export interface FactConflict {
  readonly slot: FactSlotId;
  readonly turnId: string;
  readonly ruleValue: FactValue;
  readonly modelValue: FactValue;
  readonly ruleObservationId: string;
  readonly modelObservationId: string;
}

export interface MergeResult {
  /** Unión ordenada por observedAt (estable). Nunca falta un hecho del extractor por reglas. */
  readonly facts: SlotObservation[];
  readonly fromRules: number;
  readonly fromModel: number;
  /** Hechos del modelo que repetían exactamente uno de reglas (mismo slot, turno y valor). */
  readonly duplicates: number;
  /** Mismo slot y turno con valores distintos: se conservan los dos y el motor exige confirmación (nunca elige por orden). */
  readonly conflicts: FactConflict[];
}

const keyOf = (o: SlotObservation) => o.slot + "|" + o.turnId;

/**
 * Suma los hechos del extractor por reglas y del modelo (nube o WebLLM); el modelo nunca borra a las reglas.
 * - Un duplicado exacto del modelo no se agrega dos veces y NO sube la confianza del hecho de reglas.
 * - El observedAt de un hecho del modelo en un turno que también tiene hechos de reglas se alinea al de reglas
 *   (lo asigna el servidor, nunca el LLM), así el motor los ve como simultáneos y detecta el conflicto.
 * - Los conflictos se conservan y se reportan, ordenados por slot.
 */
export function mergeRuleAndModelFacts(
  ruleFacts: readonly SlotObservation[],
  modelFacts: readonly SlotObservation[],
): MergeResult {
  // Ids únicos: un id repetido haría depender el resultado del orden del array.
  const seen = new Set<string>();
  for (const f of [...ruleFacts, ...modelFacts]) {
    if (seen.has(f.id)) throw new Error("mergeRuleAndModelFacts: id de observación repetido: " + f.id);
    seen.add(f.id);
  }
  // Un turno = un instante asignado por el servidor. Dos instantes para el mismo turno es un input inconsistente.
  const turnTime = new Map<string, string>();
  const checkTurn = (f: SlotObservation, channel: string) => {
    const t = turnTime.get(f.turnId);
    if (t !== undefined && Date.parse(t) !== Date.parse(f.observedAt)) {
      throw new Error("mergeRuleAndModelFacts: el turno " + f.turnId + " tiene más de un observedAt en " + channel + " (" + t + " / " + f.observedAt + ")");
    }
    if (t === undefined) turnTime.set(f.turnId, f.observedAt);
  };
  ruleFacts.forEach((f) => checkTurn(f, "reglas"));
  const ruleTurns = new Map(turnTime);
  const modelTurns = new Map<string, string>();
  for (const f of modelFacts) {
    if (ruleTurns.has(f.turnId)) continue; // se alinea al instante de reglas (servidor)
    const t = modelTurns.get(f.turnId);
    if (t !== undefined && Date.parse(t) !== Date.parse(f.observedAt)) {
      throw new Error("mergeRuleAndModelFacts: el turno " + f.turnId + " tiene más de un observedAt en modelo (" + t + " / " + f.observedAt + ")");
    }
    if (t === undefined) modelTurns.set(f.turnId, f.observedAt);
  }

  const out: SlotObservation[] = ruleFacts.map((f) => ({ ...f }));
  const ruleByKey = new Map<string, number[]>();
  out.forEach((f, i) => ruleByKey.set(keyOf(f), [...(ruleByKey.get(keyOf(f)) ?? []), i]));
  let duplicates = 0;
  let fromModel = 0;
  const conflicts: FactConflict[] = [];

  for (const raw of modelFacts) {
    const serverTime = ruleTurns.get(raw.turnId);
    // El canal del modelo nunca es autoritativo, declare lo que declare.
    const m: SlotObservation = {
      ...raw,
      observedAt: serverTime ?? raw.observedAt,
      extractedBy: raw.extractedBy === "deterministic" ? "frontier" : raw.extractedBy,
    };
    const same = ruleByKey.get(keyOf(m)) ?? [];
    if (same.some((i) => out[i]!.value === m.value)) {
      duplicates++;
      continue;
    }
    for (const i of same) {
      const r = out[i]!;
      conflicts.push({ slot: m.slot, turnId: m.turnId, ruleValue: r.value, modelValue: m.value, ruleObservationId: r.id, modelObservationId: m.id });
    }
    out.push(m);
    fromModel++;
  }

  const indexed = out.map((f, i) => {
    const t = Date.parse(f.observedAt);
    return { f, i, t: Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t };
  });
  indexed.sort((a, b) => (a.t === b.t ? a.i - b.i : a.t < b.t ? -1 : 1));
  return {
    facts: indexed.map((x) => x.f),
    fromRules: ruleFacts.length,
    fromModel,
    duplicates,
    conflicts: conflicts.sort((a, b) => (a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : a.modelObservationId < b.modelObservationId ? -1 : 1)),
  };
}
