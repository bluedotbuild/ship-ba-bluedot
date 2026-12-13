"use client";

import { useState } from "react";

const AGENT_PROMPT =
  'Sos un agente con navegador. Probá https://shipba.bluedot.build: una demo de triage pediátrico con casos sintéticos que compara tres formas de elegir las preguntas sobre el mismo protocolo (Graph: árbol fijo; Jev: ganancia de información; Harness: un LLM elige).\n1. Leé https://shipba.bluedot.build/llms.txt y AGENTS.md del repo público https://github.com/bluedotbuild/ship-ba-bluedot.\n2. /graph: el caso «Tos con respiración rápida, 2 años (mismo caso que Harness)» ya está cargado. Tocá «Enviar relato» y respondé: frecuencia respiratoria 32, tiraje «No», temperatura 38,2.\n   Verificá: preguntas fijas en el mismo orden y el cartel «Triage completo · Listo para diagnóstico y firma».\n   Después elegí «Bebé 2m fiebre neonatal» y enviá el relato: tiene que dispararse la urgencia en el primer turno y el caso queda cerrado.\n3. /jev: elegí «★ Tos con respiración rápida, 2 años», «Empezar consulta» y «Enviar consulta». Respondé las de seguridad (32, «No», 38,2) y las que elige Jev.\n   Verificá: en «Jev en vivo» cada pregunta muestra sus bits y los % cambian con cada respuesta (▲/▼).\n   Al cortar, la vista médico muestra 3 diagnósticos con %; elegí uno y «Enviar tratamiento»: tiene que quedar firmado.\n   Repetí con «Bebé 2m fiebre neonatal»: urgencia sin preguntas de Jev.\n4. /harness: elegí la viñeta «Tos con respiración rápida, 2 años», modo Manual. Con el motor Panel (LLM real) tarda unos minutos por caso; si apurás, usá el motor Mock (guionado, sin red).\n   Respondé el chequeo de seguridad y las preguntas del panel. Verificá que a la derecha se vea cada rol por turno y al final un resumen para el clínico.\n5. Opcional: GET https://shipba.bluedot.build/api/health tiene que devolver "ok": true.\nReportá una tabla corta:\n| Ruta | ¿Funcionó? | ¿Detectó urgencia? | Diagnóstico principal | Nº de preguntas | Latencia aprox. |\ncon una fila por /graph, /jev y /harness (y el caso neonatal donde aplique).\nDespués de la tabla, listá cualquier bug que encuentres: ruta, pasos para reproducirlo, qué esperabas y qué pasó.\nNo uses datos reales de pacientes: son casos sintéticos.';

/** Botón «Que lo pruebe tu agent»: copia un prompt para un agente con navegador. El estado se muestra con ícono + texto. */
export function AgentPromptButton() {
  const [state, setState] = useState<"idle" | "copied" | "error">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(AGENT_PROMPT);
      setState("copied");
    } catch {
      setState("error");
    }
    window.setTimeout(() => setState("idle"), 3000);
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void copy()}
          className="btn btn-primary"
        >
          <span aria-hidden="true">🤖</span> Que lo pruebe tu agent
        </button>
        <span
          role="status"
          aria-live="polite"
          className="text-sm font-semibold text-ink"
        >
          {state === "copied" && (
            <>
              <span aria-hidden="true">✓ </span>Copiado: pegalo en tu agente
            </>
          )}
          {state === "error" && (
            <>
              <span aria-hidden="true">⚠ </span>No se pudo copiar: copialo de
              abajo
            </>
          )}
        </span>
      </div>
      <details className="rounded-xl border border-line bg-white p-3">
        <summary className="cursor-pointer text-sm font-semibold text-ink">
          <span aria-hidden="true">▸ </span>Ver el prompt
        </summary>
        <pre className="mt-2 max-w-full overflow-x-auto whitespace-pre-wrap break-words font-mono text-xs text-ink-soft">
          {AGENT_PROMPT}
        </pre>
      </details>
    </div>
  );
}
