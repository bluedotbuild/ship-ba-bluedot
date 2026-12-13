import type { TurnRecord } from "../../engine/loop";
import { es } from "../../i18n/es-AR";
import { deltaOf, diagnosisView, type Delta, type Differential, type Hypothesis } from "../diagnosis";
import { answerLabel, pct } from "../format";
import { roleMeta } from "../roles";
import { StudiesList } from "./StudiesList";

const DELTA_STYLE = {
  new: "bg-[#ede9fe] text-[#5b21b6]",
  up: "bg-ok-tint text-ok",
  down: "bg-alert-tint text-alert",
  same: "bg-line-soft text-ink-mute",
} as const;

export function DeltaBadge({ delta }: { delta: Delta | null }) {
  if (!delta) return null;
  const text =
    delta.kind === "new"
      ? es.diagnosis.deltaNew
      : delta.kind === "up"
        ? es.diagnosis.deltaUp(delta.pp)
        : delta.kind === "down"
          ? es.diagnosis.deltaDown(delta.pp)
          : es.diagnosis.deltaSame;
  return (
    <span title={es.diagnosis.deltaTitle} className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${DELTA_STYLE[delta.kind]}`}>
      {text}
    </span>
  );
}

function Moved({ previous }: { previous: TurnRecord | null }) {
  let text: string = es.diagnosis.firstReading;
  if (previous?.question) {
    text = previous.answer
      ? es.diagnosis.movedAnswer(previous.question.text, answerLabel(previous.question, previous.answer))
      : es.diagnosis.movedUnanswered(previous.question.text);
  }
  return (
    <p className="text-xs text-ink-soft">
      <span className="font-semibold text-ink">{es.diagnosis.moved}: </span>
      {text}
    </p>
  );
}

function HypothesisRow({ h, prev, leading }: { h: Hypothesis; prev: Differential | null; leading: boolean }) {
  const accent = roleMeta("hypothesis").accent;
  return (
    <li className={leading ? "rounded-xl border-2 bg-white px-4 py-3.5" : "rounded-xl border border-line-soft bg-white px-3.5 py-2.5"} style={leading ? { borderColor: accent } : undefined}>
      {leading && <p className="eyebrow mb-1" style={{ color: accent }}>{es.diagnosis.leading}</p>}
      <div className="flex items-baseline justify-between gap-3">
        <span className={leading ? "font-display text-xl leading-snug text-ink" : "text-sm font-semibold text-ink"}>{h.label}</span>
        <span className="flex shrink-0 items-center gap-1.5">
          <DeltaBadge delta={deltaOf(h, prev)} />
          <span className={`font-semibold tabular-nums ${leading ? "text-2xl" : "text-sm"}`} style={{ color: accent }}>
            {pct(h.p)}
          </span>
        </span>
      </div>
      <div className={`mt-1.5 overflow-hidden rounded-full bg-line-soft ${leading ? "h-2.5" : "h-1.5"}`}>
        <div className="h-full rounded-full" style={{ width: pct(Math.max(0, Math.min(1, h.p))), background: accent }} />
      </div>
      <p className="mt-2 text-[13px] leading-relaxed text-ink-soft">
        <span className="font-semibold text-ink">{es.diagnosis.why}: </span>
        {h.rationale?.trim() ? h.rationale : <span className="italic text-ink-mute">{es.diagnosis.noRationale}</span>}
      </p>
    </li>
  );
}

/** Certeza medida (p de la hipótesis líder) contra el objetivo, con el objetivo marcado en la barra. */
export function CertaintyMeter({ p, target, selfReported }: { p: number; target: number; selfReported?: number }) {
  const reached = p >= target;
  const color = reached ? "var(--color-ok)" : "var(--color-warn)";
  const missingPp = Math.max(1, Math.ceil((target - p) * 100 - 1e-9));
  return (
    <div
      data-testid="certainty-meter"
      data-reached={reached}
      className={`rounded-xl border-2 px-4 py-3 ${reached ? "border-ok/50 bg-ok-tint" : "border-warn/50 bg-warn-tint"}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-semibold text-ink">{es.diagnosis.meterLabel}</span>
        <span className="font-semibold tabular-nums" style={{ color }}>
          <span className="text-2xl">{pct(p)}</span>
          <span className="text-sm"> / {es.diagnosis.meterTarget} {pct(target)}</span>
        </span>
      </div>
      <div className="relative mt-2 h-3 rounded-full bg-white ring-1 ring-line">
        <div className="h-full rounded-full transition-[width]" style={{ width: pct(Math.max(0, Math.min(1, p))), background: color }} />
        <div className="absolute -top-1.5 -bottom-1.5 w-0.5 bg-ink" style={{ left: `calc(${pct(target)} - 1px)` }} aria-hidden />
      </div>
      <div className="relative mt-1.5 h-3.5">
        <span
          className="absolute text-[10px] font-semibold tracking-wide whitespace-nowrap text-ink uppercase"
          style={{ left: pct(target), transform: `translateX(-${Math.round(target * 100)}%)` }}
        >
          {es.diagnosis.meterTarget} {pct(target)}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${reached ? "bg-ok text-white" : "bg-warn text-white"}`}
        >
          {reached ? es.diagnosis.meterReached : es.diagnosis.meterNotReached(missingPp)}
        </span>
        {selfReported !== undefined && (
          <span className="text-[11px] text-ink-mute">
            {es.diagnosis.selfReported(pct(selfReported))} · <span className="italic">{es.panel.certaintyNote}</span>
          </span>
        )}
      </div>
    </div>
  );
}

type Props = {
  turns: readonly TurnRecord[];
  readout: TurnRecord | null;
  readoutLoading?: boolean;
  /** Objetivo de certeza del caso (0–1). */
  target: number;
  /** Muestra el bloque de estudios sugeridos (en el resumen se muestra aparte). */
  showStudies?: boolean;
};

/** Vista interna de hipótesis del panel. Nunca va en la columna del cuidador. */
export function DiagnosisCard({ turns, readout, readoutLoading = false, target, showStudies = true }: Props) {
  const view = diagnosisView(turns, readout);
  const accent = roleMeta("hypothesis").accent;
  const out = view?.current.record.accepted ?? null;
  const studies = out && view?.current.record.roles.studies ? out.studies : null;

  return (
    <section className="card shrink-0 overflow-hidden" style={{ borderColor: `${accent}55` }}>
      <header className="border-b border-line-soft px-5 py-4" style={{ background: roleMeta("hypothesis").tint }}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-display text-lg text-ink">{es.diagnosis.heading}</h3>
          {view && (
            <span className="text-[11px] text-ink-mute">
              {view.current.isReadout ? es.diagnosis.sourceReadout : es.diagnosis.sourceTurn(view.current.record.turn)}
            </span>
          )}
        </div>
        <p className="mt-1 inline-block rounded-md border border-dashed border-warn/60 bg-warn-tint px-2 py-1 text-[11px] font-medium text-warn">
          {es.diagnosis.badge}
        </p>
      </header>

      {!view ? (
        <p className="px-5 py-5 text-center text-sm text-ink-mute">{readoutLoading ? es.diagnosis.emptyLoading : es.diagnosis.empty}</p>
      ) : (
        <div className="space-y-3 px-5 py-4">
          <div>
            <CertaintyMeter p={view.sorted[0]?.p ?? 0} target={target} selfReported={out?.self_reported_certainty} />
          </div>
          {view.previous && <p className="text-[11px] text-ink-mute">{es.diagnosis.vsPrevious(view.previous.record.turn)}</p>}
          <ul className="space-y-2">
            {view.sorted.map((h, i) => (
              <HypothesisRow key={h.label} h={h} prev={view.previous?.diff ?? null} leading={i === 0} />
            ))}
          </ul>
          <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-line px-3.5 py-2 text-sm">
            <span className="text-ink-soft">{es.diagnosis.remaining}</span>
            <span className="font-semibold text-ink tabular-nums">{pct(view.remaining)}</span>
          </div>
          <div className="rounded-lg bg-line-soft px-3.5 py-2.5">
            <Moved previous={view.previous?.record ?? null} />
          </div>
          {showStudies && studies && (
            <div className="rounded-xl border-l-[3px] px-3.5 py-3" style={{ borderColor: roleMeta("studies").accent, background: roleMeta("studies").tint }}>
              <h4 className="mb-1.5 text-[13px] font-semibold" style={{ color: roleMeta("studies").accent }}>
                {es.diagnosis.studiesHeading}
              </h4>
              <StudiesList studies={studies} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
