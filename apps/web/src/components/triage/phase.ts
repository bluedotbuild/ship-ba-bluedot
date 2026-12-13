import type { CounterfactualEvaluation } from "@upa/triage-core";

/**
 * Política en 2 fases explícitas, derivada SOLO de la salida del motor (nunca del LLM):
 * - SAFETY_GATE: todavía hay datos que podrían disparar una urgencia (flippable), conflictos o confirmaciones.
 * - INFO_GAIN: ninguna urgencia es posible con lo que falta; se completan obligatorios para separar diferenciales.
 * - TRIPPED / READY_FOR_DX: terminales.
 */
export type TriagePhase = "SAFETY_GATE" | "INFO_GAIN" | "TRIPPED" | "READY_FOR_DX" | "MANUAL_REVIEW";

export function derivePhase(e: CounterfactualEvaluation): TriagePhase {
  if (e.status === "tripped") return "TRIPPED";
  if (e.canProceedToDiagnosis) return "READY_FOR_DX";
  // Presupuesto de turnos agotado sin cierre: el motor deja de preguntar y deriva a Pablo.
  if (e.needsManualReview) return "MANUAL_REVIEW";
  if (e.flippableSlots.length > 0 || e.conflicts.length > 0 || e.status === "confirming") return "SAFETY_GATE";
  if (e.missingRequired.length > 0) return "INFO_GAIN";
  // Sin flippable ni obligatorios pero sin cierre (ej. presupuesto agotado): sigue bajo la compuerta de seguridad.
  return "SAFETY_GATE";
}

export const PHASE_META: Readonly<Record<TriagePhase, { icon: string; label: string; className: string }>> = {
  SAFETY_GATE: { icon: "⛨", label: "Fase 1 · Safety Gate — descartando urgencias", className: "border-indigo-800 bg-indigo-50 text-indigo-950" },
  INFO_GAIN: { icon: "◈", label: "Fase 2 · Info Gain — separando diferenciales", className: "border-violet-800 bg-violet-50 text-violet-950" },
  TRIPPED: { icon: "⚠", label: "Urgencia disparada — Circuit Breaker", className: "border-orange-700 bg-orange-50 text-orange-950" },
  MANUAL_REVIEW: { icon: "☰", label: "Revisión manual de Pablo — presupuesto de turnos agotado", className: "border-slate-700 bg-slate-100 text-slate-900" },
  READY_FOR_DX: { icon: "✓", label: "Listo para diagnóstico y firma de Pablo", className: "border-blue-800 bg-blue-50 text-blue-950" },
};
