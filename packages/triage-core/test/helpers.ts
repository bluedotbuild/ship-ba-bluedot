import type { SlotObservation } from "@upa/contracts";

let n = 0;
export function obs(
  slot: SlotObservation["slot"],
  value: SlotObservation["value"],
  opts: Partial<Omit<SlotObservation, "slot" | "value">> = {},
): SlotObservation {
  n++;
  return {
    id: opts.id ?? "obs-" + n,
    slot,
    value,
    confidence: opts.confidence ?? 0.95,
    quote: opts.quote ?? null,
    source: opts.source ?? "parent_text",
    extractedBy: opts.extractedBy ?? "frontier",
    observedAt: opts.observedAt ?? "2026-12-13T03:00:00-03:00",
    turnId: opts.turnId ?? "t-consult",
    accepted: opts.accepted ?? false,
  };
}

/** Signos vitales normales para un lactante de 8 meses (+ tiraje medido). */
export function calmInfant(overrides: { age?: number; temp?: number; rr?: number; retractions?: boolean } = {}): SlotObservation[] {
  return [
    obs("age_months", overrides.age ?? 8, { source: "base_profile", extractedBy: "deterministic", confidence: 1 }),
    obs("temperature_c", overrides.temp ?? 38.2),
    obs("respiratory_rate", overrides.rr ?? 36),
    obs("intercostal_retractions", overrides.retractions ?? false, { source: "measured_widget", extractedBy: "deterministic" }),
  ];
}
