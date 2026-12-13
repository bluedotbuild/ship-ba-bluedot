import type { ReactNode } from "react";
import { leaderProbability } from "../../core/types";
import { computeStats } from "../../engine/loop";
import { RED_FLAGS } from "../../safety/redFlags";
import { es } from "../../i18n/es-AR";
import { diagnosisView } from "../diagnosis";
import { pct } from "../format";
import { roleMeta } from "../roles";
import { downloadTrace } from "../trace";
import type { UseCase } from "../useCase";
import { DiagnosisCard } from "./DiagnosisCard";
import { DifferentialChart } from "./DifferentialChart";
import { ReadoutCard } from "./ReadoutCard";
import { StudiesList } from "./StudiesList";
import { TurnList } from "./TurnList";

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-xl border border-line-soft bg-white px-4 py-3">
      <div className="eyebrow">{label}</div>
      <div className="mt-1 text-lg font-semibold text-ink tabular-nums">{value}</div>
    </div>
  );
}

const DISPOSITION_STYLE = {
  emergency: "bg-alert text-white",
  urgent_today: "bg-[#e0861a] text-white",
  see_doctor_soon: "bg-brand text-white",
  home_care_watch: "bg-ok text-white",
} as const;

export function SummaryScreen({ kase }: { kase: UseCase }) {
  const { snap, buildTrace, reset } = kase;
  const outcome = snap.outcome;
  const setup = snap.setup;
  if (!outcome || !setup) return null;

  const stats = computeStats(snap.screening, snap.turns, snap.totalMs);
  const flagText = (id: string) => RED_FLAGS.find((f) => f.id === id)?.text ?? id;
  const readoutSummary = snap.readout?.accepted?.final?.summary_for_clinician?.trim() || null;
  const target = setup.certaintyTarget;
  const view = diagnosisView(snap.turns, snap.readout);
  const latest = view?.current.record ?? null;
  const studies = latest?.accepted && latest.roles.studies ? latest.accepted.studies : null;
  const finalP = snap.readout?.accepted ? leaderProbability(snap.readout.accepted) : stats.final_leader_p;
  const certaintyApplies = outcome.reason === "max_turns" || outcome.reason === "panel_final";
  const belowTarget = certaintyApplies && (finalP === null || finalP < target);
  const belowWhy =
    finalP === null
      ? es.summary.belowTargetNoReading
      : outcome.reason === "max_turns"
        ? es.summary.belowTargetMaxTurns
        : es.summary.belowTargetLastTurn;

  const onExport = () => {
    const trace = buildTrace();
    if (trace) downloadTrace(trace);
  };

  return (
    <div className="rise-in mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-3xl text-ink">{es.summary.heading}</h2>
          <p className="mt-1 text-sm text-ink-mute">
            {setup.scenario.title} · {es.summary.engine}: {es.engineNames[setup.engine]} · {es.summary.mode}:{" "}
            {es.modeNames[setup.mode]}
          </p>
        </div>
        <button type="button" className="btn btn-ghost" onClick={reset}>
          {es.summary.restart}
        </button>
      </div>

      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-line-soft px-6 py-5">
          <span className="eyebrow">{es.summary.disposition}</span>
          {outcome.disposition ? (
            <span className={`rounded-full px-3.5 py-1.5 text-sm font-bold ${DISPOSITION_STYLE[outcome.disposition]}`}>
              {es.dispositions[outcome.disposition]}
            </span>
          ) : (
            <span className="rounded-full bg-line-soft px-3.5 py-1.5 text-sm font-semibold text-ink-soft">{es.summary.noDisposition}</span>
          )}
          <span className="rounded-md border border-dashed border-warn/60 bg-warn-tint px-2 py-1 text-[11px] font-medium text-warn">
            {es.summary.dispositionNote}
          </span>
        </div>
        {certaintyApplies && (
          <div
            data-testid="summary-certainty"
            className={`border-b px-6 py-3.5 text-sm ${belowTarget ? "border-warn/40 bg-warn-tint" : "border-ok/30 bg-ok-tint"}`}
          >
            {belowTarget ? (
              <>
                <p className="font-bold text-[#7a4f0e]">{es.summary.belowTarget}</p>
                <p className="mt-0.5 text-[#7a4f0e]">
                  {es.summary.belowTargetDetail(finalP === null ? "—" : pct(finalP), pct(target), belowWhy)}
                </p>
              </>
            ) : (
              <p className="font-semibold text-ok">{es.summary.reachedTarget(pct(finalP ?? 0), pct(target))}</p>
            )}
          </div>
        )}
        <div className="grid gap-6 px-6 py-6 md:grid-cols-2">
          <div>
            <h3 className="eyebrow mb-2">{es.summary.caregiverMessage}</h3>
            <p className="font-display text-lg leading-relaxed text-ink">{outcome.caregiver_message}</p>
          </div>
          <div>
            <h3 className="eyebrow mb-2">{es.summary.clinicianSummary}</h3>
            {outcome.summary_for_clinician ? (
              <p className="text-[15px] leading-relaxed whitespace-pre-line text-ink-soft">{outcome.summary_for_clinician}</p>
            ) : readoutSummary ? (
              <>
                <p className="text-[15px] leading-relaxed whitespace-pre-line text-ink-soft">{readoutSummary}</p>
                <p className="mt-1.5 text-[11px] text-ink-mute">{es.summary.fromReadout}</p>
              </>
            ) : (
              <p className="text-[15px] leading-relaxed text-ink-soft italic">
                {snap.readoutStatus === "loading" ? es.summary.readoutPending : es.summary.noClinicianSummary}
              </p>
            )}
          </div>
        </div>
        {studies && (
          <div className="border-t border-line-soft px-6 py-5" data-testid="summary-studies">
            <h3 className="eyebrow mb-2" style={{ color: roleMeta("studies").accent }}>
              {es.summary.studiesHeading}
            </h3>
            <StudiesList studies={studies} />
          </div>
        )}
        <div className="border-t border-line-soft bg-[#fbfaf6] px-6 py-4 text-sm">
          <span className="font-semibold text-ink">{es.summary.reason}: </span>
          <span className="text-ink-soft">{es.reasons[outcome.reason]}</span>
          {outcome.red_flags.length > 0 && (
            <div className="mt-2">
              <span className="font-semibold text-ink">{es.summary.redFlags}: </span>
              <ul className="mt-1 list-disc pl-5 text-alert-deep">
                {outcome.red_flags.map((id) => (
                  <li key={id}>{flagText(id)}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>

      <section>
        <h3 className="eyebrow mb-2 px-1">{es.summary.stats}</h3>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label={es.summary.turns} value={stats.turns} />
          <Stat label={es.summary.totalTime} value={es.summary.duration(stats.total_ms)} />
          <Stat label={es.summary.unsure} value={stats.unsure_count} />
          <Stat label={es.summary.rejections} value={stats.validator_rejections} />
          <Stat
            label={es.summary.finalCertainty}
            value={
              finalP === null ? (
                es.summary.finalCertaintyNone
              ) : (
                <span className={finalP >= target ? "text-ok" : "text-warn"}>{es.summary.finalCertaintyValue(pct(finalP), pct(target))}</span>
              )
            }
          />
          <Stat label={es.summary.closuresBlocked} value={stats.closures_blocked} />
          <Stat
            label={es.summary.tokens}
            value={
              stats.tokens ? (
                <span className="text-sm">{es.summary.tokensValue(stats.tokens.inputTokens ?? 0, stats.tokens.outputTokens ?? 0)}</span>
              ) : (
                es.summary.tokensNone
              )
            }
          />
        </div>
      </section>

      <section className="space-y-4">
        <h3 className="eyebrow px-1">{es.summary.journey}</h3>
        <DiagnosisCard turns={snap.turns} readout={snap.readout} readoutLoading={snap.readoutStatus === "loading"} target={target} showStudies={false} />
        <ReadoutCard status={snap.readoutStatus} record={snap.readout} turns={snap.turns} target={target} />
        <div className="card p-5">
          <div className="mb-3 flex items-baseline justify-between">
            <h3 className="font-display text-lg text-ink">{es.panel.chartHeading}</h3>
            <span className="text-[11px] text-ink-mute">
              {es.panel.chartAxisP} · {es.panel.chartAxisTurn}
            </span>
          </div>
          <DifferentialChart turns={snap.turns} readout={snap.readout} target={target} />
        </div>
        <TurnList turns={snap.turns} openLatest={false} target={target} />
      </section>

      <section className="card flex flex-wrap items-center justify-between gap-4 px-6 py-5">
        <p className="max-w-md text-sm text-ink-soft">{es.summary.exportHint}</p>
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost" onClick={reset}>
            {es.summary.restart}
          </button>
          <button type="button" className="btn btn-primary" onClick={onExport}>
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
              <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
            </svg>
            {es.summary.export}
          </button>
        </div>
      </section>
    </div>
  );
}
