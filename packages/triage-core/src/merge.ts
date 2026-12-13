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
  /** Mismo slot y turno con valores distintos: se conservan los dos y el motor decide por recencia/confianza. */
  readonly conflicts: FactConflict[];
}

const keyOf = (o: SlotObservation) => o.slot + "|" + o.turnId;

/**
 * Fix del bug de Codex en upa-jev: antes, si el LLM (nube o WebLLM) devolvía algo, se descartaba
 * el extractor por reglas. Ahora se SUMAN. Un duplicado exacto del modelo no se agrega dos veces
 * (si traía más confianza, el hecho de reglas la toma). Los conflictos se conservan y se reportan.
 */
export function mergeRuleAndModelFacts(
  ruleFacts: readonly SlotObservation[],
  modelFacts: readonly SlotObservation[],
): MergeResult {
  const out: SlotObservation[] = ruleFacts.map((f) => ({ ...f }));
  const ruleByKey = new Map<string, number[]>();
  out.forEach((f, i) => {
    const list = ruleByKey.get(keyOf(f)) ?? [];
    list.push(i);
    ruleByKey.set(keyOf(f), list);
  });
  const ids = new Set(out.map((f) => f.id));
  let duplicates = 0;
  let fromModel = 0;
  const conflicts: FactConflict[] = [];

  for (const m of modelFacts) {
    const same = ruleByKey.get(keyOf(m)) ?? [];
    const dup = same.find((i) => out[i]!.value === m.value);
    if (dup !== undefined) {
      duplicates++;
      const r = out[dup]!;
      if (m.confidence > r.confidence) out[dup] = { ...r, confidence: m.confidence };
      continue;
    }
    for (const i of same) {
      const r = out[i]!;
      conflicts.push({
        slot: m.slot,
        turnId: m.turnId,
        ruleValue: r.value,
        modelValue: m.value,
        ruleObservationId: r.id,
        modelObservationId: m.id,
      });
    }
    let id = m.id;
    if (ids.has(id)) id = id + ":model";
    ids.add(id);
    out.push({ ...m, id });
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
    conflicts,
  };
}
