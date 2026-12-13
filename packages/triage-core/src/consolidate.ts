import type { FactSlotId, PatientBase, SlotObservation } from "@upa/contracts";
import type { ProtocolSlot, SlotResolution, TriageProtocol } from "./types";

export interface ConsolidatedFacts {
  /** Valor aceptado por slot (confianza >= umbral, el más reciente). */
  readonly accepted: Map<FactSlotId, number | boolean>;
  /** El más reciente tiene confianza baja: no se acepta, se confirma. */
  readonly pending: Map<FactSlotId, SlotObservation>;
  readonly resolutions: SlotResolution[];
  readonly observations: SlotObservation[];
}

interface Row {
  obs: SlotObservation;
  index: number;
  time: number;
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

function timeOf(obs: SlotObservation): number {
  const t = Date.parse(obs.observedAt);
  return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
}

/**
 * Orden de recencia: gana el MÁS RECIENTE (observedAt). Empate → mayor confianza.
 * Empate total → el que llegó después en el input.
 */
export function isNewer(a: Row, b: Row): boolean {
  if (a.time !== b.time) return a.time > b.time;
  if (a.obs.confidence !== b.obs.confidence) return a.obs.confidence > b.obs.confidence;
  return a.index > b.index;
}

function valueMatches(slot: ProtocolSlot, value: unknown): value is number | boolean {
  if (slot.kind === "number") return typeof value === "number" && Number.isFinite(value);
  return typeof value === "boolean";
}

export function consolidateObservations(
  protocol: TriageProtocol,
  facts: readonly SlotObservation[],
  options: { base?: PatientBase | null; confidenceThreshold: number },
): ConsolidatedFacts {
  const all: SlotObservation[] = options.base ? [baseAgeObservation(options.base), ...facts] : [...facts];
  const slotsById = new Map<FactSlotId, ProtocolSlot>();
  for (const slot of protocol.slots) slotsById.set(slot.id, slot);

  const valid = new Map<FactSlotId, Row[]>();
  const rejected = new Map<FactSlotId, string[]>();
  all.forEach((obs, index) => {
    const slot = slotsById.get(obs.slot);
    if (!slot || !valueMatches(slot, obs.value)) {
      const list = rejected.get(obs.slot) ?? [];
      list.push(obs.id);
      rejected.set(obs.slot, list);
      return;
    }
    const list = valid.get(obs.slot) ?? [];
    list.push({ obs, index, time: timeOf(obs) });
    valid.set(obs.slot, list);
  });

  const accepted = new Map<FactSlotId, number | boolean>();
  const pending = new Map<FactSlotId, SlotObservation>();
  const resolutions: SlotResolution[] = [];
  const acceptedIndexes = new Set<number>();

  for (const slot of protocol.slots) {
    const rows = valid.get(slot.id) ?? [];
    let winner: Row | null = null;
    for (const row of rows) if (!winner || isNewer(row, winner)) winner = row;
    const rejectedIds = rejected.get(slot.id) ?? [];
    if (!winner) {
      resolutions.push({ slot: slot.id, status: "missing", winner: null, supersededIds: [], rejectedIds });
      continue;
    }
    const supersededIds = rows.filter((row) => row !== winner).map((row) => row.obs.id);
    const lowConfidence = slot.critical && winner.obs.confidence < options.confidenceThreshold;
    if (lowConfidence) {
      pending.set(slot.id, winner.obs);
    } else {
      accepted.set(slot.id, winner.obs.value as number | boolean);
      acceptedIndexes.add(winner.index);
    }
    resolutions.push({
      slot: slot.id,
      status: lowConfidence ? "pending_confirmation" : "accepted",
      winner: winner.obs,
      supersededIds,
      rejectedIds,
    });
  }

  const offset = options.base ? 1 : 0;
  const observations = facts.map((obs, i) => ({ ...obs, accepted: acceptedIndexes.has(i + offset) }));
  return { accepted, pending, resolutions, observations };
}
