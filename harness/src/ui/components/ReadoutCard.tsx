import type { TurnRecord } from "../../engine/loop";
import { es } from "../../i18n/es-AR";
import { previousDifferential } from "../diagnosis";
import type { ReadoutStatus } from "../useCase";
import { TurnCard } from "./TurnCard";

type Props = { status: ReadoutStatus; record: TurnRecord | null; turns: readonly TurnRecord[]; target: number };

/** Lectura final del panel para el clínico, posterior a una emergencia determinística o manual. */
export function ReadoutCard({ status, record, turns, target }: Props) {
  if (status === "idle") return null;
  const summary = record?.accepted?.final?.summary_for_clinician;
  const prev = previousDifferential(turns, turns.length);

  return (
    <section className="card shrink-0 overflow-hidden border-2 border-ink/15">
      <header className="flex items-start gap-3 border-b border-line-soft bg-[#f3f1ea] px-5 py-3.5">
        <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-ink text-xs font-bold text-white">
          {es.readout.chartTick}
        </span>
        <h3 className="text-sm leading-snug font-semibold text-ink">{es.readout.heading}</h3>
      </header>
      <div className="space-y-3 px-5 py-4">
        {status === "loading" && (
          <div className="flex items-center gap-2.5 text-sm text-ink-mute" aria-live="polite">
            <span className="flex gap-1">
              <span className="thinking-dot h-1.5 w-1.5 rounded-full bg-ink-mute" />
              <span className="thinking-dot h-1.5 w-1.5 rounded-full bg-ink-mute [animation-delay:150ms]" />
              <span className="thinking-dot h-1.5 w-1.5 rounded-full bg-ink-mute [animation-delay:300ms]" />
            </span>
            {es.readout.loading}
          </div>
        )}
        {status === "error" && (
          <p className="rounded-lg border border-warn/40 bg-warn-tint px-3.5 py-2.5 text-[13px] text-[#7a4f0e]">{es.readout.error}</p>
        )}
        {status === "done" && (
          <div className="rounded-xl bg-white px-4 py-3 ring-1 ring-line">
            <h4 className="eyebrow mb-1.5">{es.readout.clinicianSummary}</h4>
            <p className="text-[14px] leading-relaxed whitespace-pre-line text-ink-soft">
              {summary?.trim() ? summary : <span className="italic">{es.readout.noClinicianSummary}</span>}
            </p>
          </div>
        )}
        {record && <TurnCard record={record} prev={prev} title={es.readout.turnTitle} open={status === "done"} target={target} />}
      </div>
    </section>
  );
}
