import { slotValueIssue, type FactSlotId, type PatientBase, type SlotObservation } from "@upa/contracts";
import { evalCondition, slotsInCondition, type FactLookup } from "./conditions";
import { isDeepFrozenProtocol } from "./protocol";
import type { Condition, ProtocolRule, ProtocolSlot, SlotConflict, SlotResolution, TriageProtocol } from "./types";

type Value = number | boolean;

export interface ConsolidatedFacts {
  /** Valor aceptado por slot. */
  readonly accepted: Map<FactSlotId, Value>;
  /** Slot sin valor aceptado que exige confirmación (confianza baja o conflicto). */
  readonly pending: Map<FactSlotId, SlotObservation>;
  readonly resolutions: SlotResolution[];
  readonly observations: SlotObservation[];
  /** Conflictos sin resolver, ordenados por slot. Con cualquiera de ellos el caso nunca llega a "ready". */
  readonly conflicts: SlotConflict[];
  /**
   * Reglas enclavadas (latch): dispararon en algún momento y solo evidencia autoritativa puede apagarlas.
   * El motor las trata como disparadas aunque el último dato del modelo diga lo contrario.
   */
  readonly latchedRuleIds: ReadonlySet<string>;
}

interface Row {
  readonly obs: SlotObservation;
  readonly index: number;
  readonly time: number;
  /** Tipo incorrecto o fuera de rango fisiológico. */
  readonly invalid: boolean;
}

/** Observación sintética de edad desde el perfil base (recencia mínima: cualquier dato posterior la reemplaza). */
export function baseAgeObservation(base: PatientBase): SlotObservation {
  return {
    id: "base:age_months",
    slot: "age_months",
    value: base.ageMonths,
    confidence: 1,
    quote: "Perfil base: " + base.ageMonths + " meses",
    source: "base_profile",
    extractedBy: "deterministic",
    observedAt: base.birthDate,
    turnId: "t-base",
    accepted: true,
  };
}

/**
 * La autoridad la da el CANAL, no lo que declare la observación: solo el extractor determinístico
 * (reglas, widget de medición, perfil base, acción del pediatra en la UI) es autoritativo. reduceTurn
 * fuerza extractedBy del modelo a "frontier"/"local-slm", así un LLM no puede atribuirse autoridad.
 */
export function isModelObservation(obs: SlotObservation): boolean {
  return obs.extractedBy !== "deterministic";
}

function timeOf(obs: SlotObservation): number {
  const t = Date.parse(obs.observedAt);
  return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
}

function compareValues(a: Value, b: Value): number {
  if (typeof a === "boolean" && typeof b === "boolean") return a === b ? 0 : a ? 1 : -1;
  return (a as number) - (b as number);
}

/**
 * Orden canónico (independiente del orden del array) entre observaciones del mismo instante:
 * autoritativa primero, mayor confianza, id, valor. El índice solo desempata copias idénticas.
 * Un duplicado del modelo nunca sube la confianza de un hecho de reglas.
 */
function betterRow(a: Row, b: Row): boolean {
  const am = isModelObservation(a.obs);
  const bm = isModelObservation(b.obs);
  if (am !== bm) return !am;
  if (a.obs.confidence !== b.obs.confidence) return a.obs.confidence > b.obs.confidence;
  if (a.obs.id !== b.obs.id) return a.obs.id < b.obs.id;
  const v = compareValues(a.obs.value as Value, b.obs.value as Value);
  if (v !== 0) return v > 0;
  return a.index < b.index;
}

function bestRow(rows: readonly Row[]): Row {
  let best = rows[0]!;
  for (const row of rows) if (betterRow(row, best)) best = row;
  return best;
}

const rulesBySlotCache = new WeakMap<TriageProtocol, Map<FactSlotId, ProtocolRule[]>>();

function rulesBySlotOf(protocol: TriageProtocol): Map<FactSlotId, ProtocolRule[]> {
  const cached = rulesBySlotCache.get(protocol);
  if (cached) return cached;
  const map = new Map<FactSlotId, ProtocolRule[]>();
  for (const rule of protocol.rules) {
    for (const slot of slotsInCondition(rule.when)) map.set(slot, [...(map.get(slot) ?? []), rule]);
  }
  // Solo protocolos congelados: uno mutable podría cambiar sus reglas y dejar un índice viejo.
  if (isDeepFrozenProtocol(protocol)) rulesBySlotCache.set(protocol, map);
  return map;
}

/** 2 = con este valor alguna regla dispara ya; 1 = podría disparar (faltan datos); 0 = ninguna regla puede. */
function dangerOf(rules: readonly ProtocolRule[], slot: FactSlotId, value: Value, ctx: ReadonlyMap<FactSlotId, Value>): 0 | 1 | 2 {
  const get: FactLookup = (s) => (s === slot ? value : ctx.get(s));
  let danger: 0 | 1 | 2 = 0;
  for (const rule of rules) {
    const r = evalCondition(rule.when, get);
    if (r === true) return 2;
    if (r === null) danger = 1;
  }
  return danger;
}

/**
 * true si pasar de "from" a "to" deja de satisfacer algún átomo (y no gana ninguno) (comparación / banda de edad) del slot en alguna regla.
 * Las condiciones no tienen negación (son monótonas en sus átomos): si "to" no pierde ningún átomo, no puede bajar el
 * riesgo de ninguna regla, disparada o potencial, sea cual sea el resto de la evidencia.
 */
function lowersRisk(rules: readonly ProtocolRule[], slot: FactSlotId, from: Value, to: Value): boolean {
  let lost = false;
  let gained = false;
  const visit = (c: Condition): void => {
    if (c.type === "all" || c.type === "any") return c.of.forEach(visit);
    const touches = c.type === "comparison" ? c.slot === slot : slot === "age_months";
    if (!touches) return;
    const holds = (v: Value) => evalCondition(c, (s) => (s === slot ? v : undefined)) === true;
    if (holds(from) && !holds(to)) lost = true;
    if (!holds(from) && holds(to)) gained = true;
  };
  for (const rule of rules) visit(rule.when);
  // Si además gana un átomo (p. ej. FR 45 → 0: deja taquipnea pero entra en apnea) se acepta: el latch sostiene lo perdido.
  return lost && !gained;
}

function isValid(slot: ProtocolSlot, value: unknown): boolean {
  const kindOk = slot.kind === "number" ? typeof value === "number" : typeof value === "boolean";
  return kindOk && slotValueIssue(slot.id, value) === null;
}

const tick = (v: unknown) => "\u0060" + String(v) + "\u0060";

/** Estado vigente de la evidencia al cerrar cada instante. */
interface Snapshot {
  eff: Map<FactSlotId, Row>;
  pending: Map<FactSlotId, Row>;
  /** same_turn_conflict abiertos o model_downgrade_blocked vigentes. */
  conflicts: Map<FactSlotId, SlotConflict>;
}

const clone = (s: Snapshot): Snapshot => ({ eff: new Map(s.eff), pending: new Map(s.pending), conflicts: new Map(s.conflicts) });
const valuesOf = (eff: ReadonlyMap<FactSlotId, Row>) => new Map([...eff].map(([k, r]) => [k, r.obs.value as Value]));

/**
 * Consolidación determinística, independiente del orden del array de entrada. Recorre la evidencia instante por
 * instante (observedAt asignado por el orquestador = un turno):
 *
 * - Entre turnos gana el más reciente.
 * - Mismo turno con valores distintos → conflicto: el slot queda sin aceptar y se sostiene como pendiente el valor
 *   más peligroso. El conflicto solo se cierra con evidencia autoritativa y confiable; otra afirmación del modelo no lo borra.
 * - Una medición nueva inválida (fuera de rango) deja el slot sin valor (hay que repetirla) y no borra una confirmación pendiente.
 * - Veto irrevocable por LATCH de regla: una regla queda enclavada si es verdadera en algún estado S_t (o en el estado
 *   puramente autoritativo) proyectado SOLO con los cambios autoritativos y confiables posteriores. Es decir: el modelo,
 *   un dato con confianza baja, un conflicto o un dato inválido nunca apagan una alerta; solo la evidencia autoritativa.
 */
export function consolidateObservations(
  protocol: TriageProtocol,
  facts: readonly SlotObservation[],
  options: { base?: PatientBase | null; confidenceThreshold: number },
): ConsolidatedFacts {
  const all: SlotObservation[] = options.base ? [baseAgeObservation(options.base), ...facts] : [...facts];
  const slotsById = new Map<FactSlotId, ProtocolSlot>();
  for (const slot of protocol.slots) slotsById.set(slot.id, slot);
  const rulesBySlot = rulesBySlotOf(protocol);

  const rowsBySlot = new Map<FactSlotId, Row[]>();
  const unknownIds = new Map<FactSlotId, string[]>();
  const instants = new Set<number>();
  all.forEach((obs, index) => {
    const slot = slotsById.get(obs.slot);
    if (!slot) {
      unknownIds.set(obs.slot, [...(unknownIds.get(obs.slot) ?? []), obs.id]);
      return;
    }
    const row: Row = { obs, index, time: timeOf(obs), invalid: !isValid(slot, obs.value) };
    rowsBySlot.set(obs.slot, [...(rowsBySlot.get(obs.slot) ?? []), row]);
    instants.add(row.time);
  });
  const timeline = [...instants].sort((a, b) => a - b);

  let snap: Snapshot = { eff: new Map(), pending: new Map(), conflicts: new Map() };
  /** Estado aceptado después de cada instante (states[0] = antes del primero). */
  const states: Map<FactSlotId, Value>[] = [new Map()];
  /** Cambios autoritativos + confiables + sin conflicto de cada instante. */
  const strongEvents: Map<FactSlotId, Value>[] = [];
  /**
   * Estado ANCLADO: como eff, pero un dato del modelo nunca reemplaza un valor autoritativo (solo completa slots
   * sin autoridad). Evita que el modelo impida que una alerta nazca contradiciendo, en el mismo turno, otro dato
   * autoritativo (p. ej. edad del perfil) mientras aporta el dato que la dispara.
   */
  let anchored = new Map<FactSlotId, Row>();
  const anchoredStates: Map<FactSlotId, Value>[] = [new Map()];

  for (const time of timeline) {
    const prevValues = valuesOf(snap.eff);
    const next = clone(snap);
    const strongAt = new Map<FactSlotId, Value>();
    // Contexto para medir peligro en conflictos: estado previo + valores sin conflicto de ESTE instante.
    const ctx = new Map(prevValues);
    for (const slot of protocol.slots) {
      const vals = new Set((rowsBySlot.get(slot.id) ?? []).filter((r) => r.time === time && !r.invalid).map((r) => r.obs.value as Value));
      if (vals.size === 1) ctx.set(slot.id, [...vals][0]!);
    }

    for (const slot of protocol.slots) {
      const rows = (rowsBySlot.get(slot.id) ?? []).filter((r) => r.time === time);
      if (rows.length === 0) continue;
      const valid = rows.filter((r) => !r.invalid);
      if (valid.length === 0) {
        // Medición nueva inválida: el slot queda sin valor (hay que repetirla); una confirmación pendiente sigue pendiente.
        next.eff.delete(slot.id);
        continue;
      }
      const values: Value[] = [];
      for (const r of valid) if (!values.includes(r.obs.value as Value)) values.push(r.obs.value as Value);
      values.sort(compareValues);
      const rules = rulesBySlot.get(slot.id) ?? [];

      if (values.length > 1) {
        let held: Row | null = null;
        let heldDanger = -1;
        for (const r of valid) {
          const d = dangerOf(rules, slot.id, r.obs.value as Value, ctx);
          if (d > heldDanger || (d === heldDanger && held && betterRow(r, held))) {
            held = r;
            heldDanger = d;
          }
        }
        next.eff.delete(slot.id);
        next.pending.set(slot.id, held!);
        next.conflicts.set(slot.id, {
          slot: slot.id,
          kind: "same_turn_conflict",
          observationIds: valid.map((r) => r.obs.id).sort(),
          values,
          heldValue: held!.obs.value as Value,
          explanation:
            "Valores distintos para " + tick(slot.id) + " en el mismo turno (" + values.map(String).join(" vs ") +
            "): se pide confirmación autoritativa; nunca se elige por orden ni por confianza.",
        });
        continue;
      }

      const row = bestRow(valid);
      const reliable = !slot.critical || row.obs.confidence >= options.confidenceThreshold;
      const strong = !isModelObservation(row.obs) && reliable;
      if (strong) strongAt.set(slot.id, row.obs.value as Value);
      const open = next.conflicts.get(slot.id);
      if (open && open.kind === "same_turn_conflict" && !strong) continue; // el modelo no cierra un conflicto
      // El modelo no puede BAJAR el peligro de un valor autoritativo vigente (ni de una regla potencial: sacaría
      // preguntas decisivas del grafo). Se sostiene el valor autoritativo y se pide confirmación.
      // Se compara contra TODO valor vivo del slot: el anclado (último autoritativo; un duplicado del modelo no le quita
      // la procedencia), el vigente y el pendiente de confirmación. Ni el modelo puede bajar su propio dato sin confirmación.
      const prev = isModelObservation(row.obs)
        ? [anchored.get(slot.id), next.eff.get(slot.id), next.pending.get(slot.id)].find(
            (c) => c !== undefined && c.obs.value !== row.obs.value && lowersRisk(rules, slot.id, c.obs.value as Value, row.obs.value as Value),
          )
        : undefined;
      if (prev) {
        next.conflicts.set(slot.id, {
          slot: slot.id,
          kind: "model_downgrade_blocked",
          observationIds: [prev.obs.id, row.obs.id].sort(),
          values: [prev.obs.value as Value, row.obs.value as Value].sort(compareValues),
          heldValue: prev.obs.value as Value,
          explanation:
            "El modelo informó " + tick(slot.id + " = " + String(row.obs.value)) + ", que baja el riesgo frente al dato previo " +
            tick(String(prev.obs.value)) + ": se sostiene el dato previo hasta confirmación de reglas, medición o pediatra.",
        });
        continue;
      }
      next.conflicts.delete(slot.id);
      if (reliable) {
        next.eff.set(slot.id, row);
        next.pending.delete(slot.id);
      } else {
        next.eff.delete(slot.id);
        next.pending.set(slot.id, row);
      }
    }

    const nextAnchored = new Map(anchored);
    for (const slot of protocol.slots) {
      if (!(rowsBySlot.get(slot.id) ?? []).some((r) => r.time === time)) continue;
      const prev = anchored.get(slot.id);
      const row = next.eff.get(slot.id);
      if (!row) continue; // sin valor vigente (baja confianza, conflicto, inválido): el ancla no se pierde
      if (prev && !isModelObservation(prev.obs) && isModelObservation(row.obs)) continue;
      nextAnchored.set(slot.id, row);
    }
    anchored = nextAnchored;

    snap = next;
    states.push(valuesOf(snap.eff));
    anchoredStates.push(valuesOf(anchored));
    strongEvents.push(strongAt);
  }

  // Latch: S_t proyectado solo con cambios autoritativos posteriores. states[0] = vacío → estado puramente autoritativo.
  const final = valuesOf(snap.eff);
  const latchedBy = new Map<string, Map<FactSlotId, Value>>();
  // En cada instante, cada slot puede tomar su valor vigente o su valor anclado (el autoritativo que el modelo
  // contradijo): la regla se enclava si ALGUNA combinación la dispara. Los cambios autoritativos posteriores fijan el slot.
  for (let i = 0; i < states.length; i++) {
    const cand = new Map<FactSlotId, Value[]>();
    for (const src of [states[i]!, anchoredStates[i]!]) {
      for (const [slot, value] of src) {
        const list = cand.get(slot) ?? [];
        if (!list.includes(value)) list.push(value);
        cand.set(slot, list);
      }
    }
    for (let j = i; j < strongEvents.length; j++) for (const [slot, value] of strongEvents[j]!) cand.set(slot, [value]);
    for (const rule of protocol.rules) {
      if (latchedBy.has(rule.id)) continue;
      const slots = [...slotsInCondition(rule.when)].sort();
      const pick = new Map<FactSlotId, Value>();
      const search = (k: number): boolean => {
        if (k === slots.length) return evalCondition(rule.when, (x) => pick.get(x)) === true;
        const options = cand.get(slots[k]!) ?? [];
        if (options.length === 0) return search(k + 1);
        for (const v of [...options].sort(compareValues)) {
          pick.set(slots[k]!, v);
          if (search(k + 1)) return true;
        }
        pick.delete(slots[k]!);
        return false;
      };
      if (search(0)) {
        const proj = new Map<FactSlotId, Value>();
        for (const [slot, list] of cand) proj.set(slot, list[0]!);
        for (const [slot, v] of pick) proj.set(slot, v);
        latchedBy.set(rule.id, proj);
      }
    }
  }
  for (const rule of protocol.rules) {
    const proj = latchedBy.get(rule.id);
    if (!proj || evalCondition(rule.when, (x) => final.get(x)) === true) continue;
    // Enclavada pero el estado actual no la sostiene: el modelo (u otra evidencia no autoritativa) intentó apagarla.
    for (const slot of slotsInCondition(rule.when)) {
      const held = proj.get(slot);
      const current = final.get(slot);
      if (held === undefined || held === current || snap.conflicts.get(slot)?.kind === "model_downgrade_blocked") continue;
      const rows = (rowsBySlot.get(slot) ?? []).filter((r) => !r.invalid);
      snap.conflicts.set(slot, {
        slot,
        kind: "model_downgrade_blocked",
        observationIds: rows.filter((r) => r.obs.value === held || r === snap.eff.get(slot) || r === snap.pending.get(slot)).map((r) => r.obs.id).sort(),
        values: [...new Set([held, ...(current === undefined ? [] : [current])])].sort(compareValues),
        heldValue: held,
        explanation:
          "La alerta " + tick(rule.id) + " se disparó con " + tick(slot + " = " + String(held)) +
          " y ninguna evidencia autoritativa la corrigió: el modelo nunca apaga una alerta; queda enclavada hasta confirmación de reglas, medición o pediatra.",
      });
    }
  }

  const accepted = new Map<FactSlotId, Value>();
  const pending = new Map<FactSlotId, SlotObservation>();
  const resolutions: SlotResolution[] = [];
  const acceptedIndexes = new Set<number>();

  for (const slot of protocol.slots) {
    const rows = rowsBySlot.get(slot.id) ?? [];
    const rejectedIds = [...rows.filter((r) => r.invalid).map((r) => r.obs.id), ...(unknownIds.get(slot.id) ?? [])].sort();
    const eff = snap.eff.get(slot.id) ?? null;
    const pend = snap.pending.get(slot.id) ?? null;
    const winner = eff ?? pend;
    const supersededIds = rows.filter((r) => !r.invalid && r !== winner).map((r) => r.obs.id).sort();
    const conflict = snap.conflicts.get(slot.id);
    if (eff) {
      accepted.set(slot.id, eff.obs.value as Value);
      acceptedIndexes.add(eff.index);
      resolutions.push({ slot: slot.id, status: "accepted", winner: { ...eff.obs, accepted: true }, supersededIds, rejectedIds });
    } else if (pend) {
      pending.set(slot.id, pend.obs);
      const status = conflict?.kind === "same_turn_conflict" ? "conflict" : "pending_confirmation";
      resolutions.push({ slot: slot.id, status, winner: { ...pend.obs, accepted: false }, supersededIds, rejectedIds });
    } else {
      resolutions.push({ slot: slot.id, status: "missing", winner: null, supersededIds, rejectedIds });
    }
  }

  const conflicts = [...snap.conflicts.values()].sort((a, b) => (a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : 0));
  const offset = options.base ? 1 : 0;
  const observations = facts.map((obs, i) => ({ ...obs, accepted: acceptedIndexes.has(i + offset) }));
  return { accepted, pending, resolutions, observations, conflicts, latchedRuleIds: new Set(latchedBy.keys()) };
}
