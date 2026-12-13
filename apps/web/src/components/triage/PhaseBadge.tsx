import type { CounterfactualEvaluation } from "@upa/triage-core";
import { derivePhase, PHASE_META } from "./phase";

/** Badge de fase (ícono + texto + color deutan-safe), derivado en vivo de la salida del motor. */
export function PhaseBadge({ evaluation, size = "lg" }: { evaluation: CounterfactualEvaluation; size?: "sm" | "lg" }) {
  const phase = derivePhase(evaluation);
  const m = PHASE_META[phase];
  return (
    <span
      role="status"
      aria-label={"Fase actual: " + m.label}
      data-phase={phase}
      className={"inline-flex items-center gap-1.5 rounded-full border-2 font-bold " + m.className + (size === "lg" ? " px-3 py-1 text-sm" : " px-2 py-0.5 text-xs")}
    >
      <span aria-hidden="true">{m.icon}</span>
      {m.label}
      <span className="font-mono font-normal opacity-70">({phase})</span>
    </span>
  );
}
