import type { Trace } from "../engine/loop";

/** Descarga la traza como JSON. Exportación manual; no se persiste nada. */
export function downloadTrace(trace: Trace): void {
  const blob = new Blob([JSON.stringify(trace, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const stamp = trace.ended_at.replace(/[:.]/g, "-");
  a.href = url;
  a.download = `traza-${trace.scenario_id}-${trace.engine}-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
