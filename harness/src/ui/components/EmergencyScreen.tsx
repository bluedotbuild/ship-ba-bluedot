import { EMERGENCY_MESSAGE, type Outcome } from "../../engine/loop";
import { es } from "../../i18n/es-AR";
import type { Answer } from "../../core/types";
import { RED_FLAGS, describeTriggered, triggeredRedFlagDetails } from "../../safety/redFlags";
import type { UseCase } from "../useCase";
import { ChatHistory } from "./CaregiverView";
import { PanelView } from "./PanelView";

function Reason({ outcome, answers }: { outcome: Outcome; answers: readonly Answer[] }) {
  // "Color: Azulado": la pregunta del chequeo y la opción negativa que eligió el cuidador.
  const details = triggeredRedFlagDetails(answers);
  const flagText = (id: string) => {
    const t = details.find((d) => d.def.id === id);
    return t ? describeTriggered(t) : (RED_FLAGS.find((f) => f.id === id)?.text ?? id);
  };
  const title =
    outcome.reason === "deterministic_emergency"
      ? es.emergency.reasonFlags
      : outcome.reason === "manual_emergency"
        ? es.emergency.reasonManual
        : es.emergency.reasonPanel;
  return (
    <div className="rounded-xl border border-alert/30 bg-alert-tint px-4 py-3">
      <h3 className="eyebrow mb-1 text-alert-deep">{es.emergency.reasonHeading}</h3>
      <p className="text-sm font-semibold text-alert-deep">{title}</p>
      {outcome.red_flags.length > 0 && (
        <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-sm text-alert-deep">
          {outcome.red_flags.map((id) => (
            <li key={id}>{flagText(id)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Emergencia: se muestra al instante y no depende de ningún modelo.
 * Columna izquierda = lo que ve el cuidador (mensaje + motivo + historial);
 * columna derecha = el panel completo (turnos y lectura final), que nunca llega al cuidador.
 */
export function EmergencyScreen({ kase }: { kase: UseCase }) {
  const { snap, showSummary } = kase;
  const outcome = snap.outcome;
  if (!outcome) return null;
  const note =
    outcome.reason === "manual_emergency"
      ? es.emergency.manualNote
      : outcome.reason === "deterministic_emergency"
        ? es.emergency.flagsNote
        : es.emergency.panelNote;
  const message = outcome.reason === "panel_emergency" ? outcome.caregiver_message : EMERGENCY_MESSAGE;

  return (
    <div className="rise-in grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <section className="flex h-[calc(100vh-13rem)] min-h-[520px] flex-col gap-4 overflow-y-auto pr-1 pb-6">
        <div className="shrink-0 overflow-hidden rounded-3xl border-2 border-alert bg-white shadow-2xl" role="alert">
          <div className="bg-alert px-7 py-6 text-white">
            <div className="flex items-center gap-3">
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/15">
                <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                  <path d="M12 8v5M12 16.5v.5" />
                  <path d="M10.3 3.9 2.6 17.2A2 2 0 0 0 4.3 20h15.4a2 2 0 0 0 1.7-2.8L13.7 3.9a2 2 0 0 0-3.4 0Z" />
                </svg>
              </div>
              <div>
                <p className="text-xs font-bold tracking-widest text-white/80 uppercase">{es.emergency.eyebrow}</p>
                <h2 className="font-display text-3xl leading-tight">{es.emergency.title}</h2>
              </div>
            </div>
          </div>
          <div className="space-y-4 px-7 py-6">
            <p className="text-xl leading-relaxed font-medium text-ink">{message}</p>
            <p className="text-sm text-ink-mute">{note}</p>
            <Reason outcome={outcome} answers={snap.screening.map((x) => x.answer)} />
            <div className="flex justify-end border-t border-line-soft pt-4">
              <button type="button" className="btn btn-primary" onClick={showSummary}>
                {es.emergency.toSummary}
              </button>
            </div>
          </div>
        </div>

        <details className="group card shrink-0 overflow-hidden">
          <summary className="flex cursor-pointer items-center justify-between gap-3 px-5 py-3.5 select-none hover:bg-[#fbfaf6]">
            <span className="text-sm font-semibold text-ink">{es.emergency.historyToggle}</span>
            <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-ink-mute transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
              <path d="m6 9 6 6 6-6" />
            </svg>
          </summary>
          <div className="space-y-3.5 border-t border-line-soft px-5 py-5">
            <ChatHistory kase={kase} />
          </div>
        </details>
      </section>

      <PanelView kase={kase} />
    </div>
  );
}
