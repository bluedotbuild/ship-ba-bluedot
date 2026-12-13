import type { ReactNode } from "react";
import { es } from "../../i18n/es-AR";

/** Láminas de presentación del proyecto (home de la hackatón). Solo contenido estático. */

const t = es.pitch;
type BarKind = "exam" | "model" | "human";

const BAR_CLASS: Record<BarKind, string> = {
  exam: "bg-ink-mute",
  model: "bg-brand",
  human: "pitch-human",
};

function Track({ value, kind, label, thin = false }: { value: number; kind: BarKind; label?: string; thin?: boolean }) {
  return (
    <div
      className={`overflow-hidden rounded-full border border-line bg-line-soft ${thin ? "h-2.5" : "h-5"}`}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <div className={`pitch-bar h-full rounded-full ${BAR_CLASS[kind]}`} style={{ width: `${value}%` }} />
    </div>
  );
}

function Slide({ id, eyebrow, title, sub, children }: { id: string; eyebrow: string; title: string; sub: string; children: ReactNode }) {
  return (
    <section className="card flex flex-col gap-5 p-6 md:p-9" aria-labelledby={id}>
      <div>
        <p className="eyebrow text-brand!">{eyebrow}</p>
        <h2 id={id} className="mt-2 font-display text-[28px] leading-tight text-balance text-ink md:text-[34px]">
          {title}
        </h2>
        <p className="mt-2 max-w-3xl text-[15px] leading-relaxed text-ink-soft">{sub}</p>
      </div>
      {children}
    </section>
  );
}

function Arrow({ label }: { label?: string }) {
  return (
    <div className="grid place-items-center text-ink-mute" aria-hidden>
      <div className="flex flex-col items-center">
        <svg viewBox="0 0 24 24" className="h-7 w-7 rotate-90 md:rotate-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 12h15M13 6l6 6-6 6" />
        </svg>
        {label && <span className="mt-0.5 max-w-[7em] text-center text-[11px]">{label}</span>}
      </div>
    </div>
  );
}

function Bullets({ items, color }: { items: readonly { b: string; t: string }[]; color: string }) {
  return (
    <ul className="grid gap-2 text-[15px] text-ink">
      {items.map((it) => (
        <li key={it.b} className="relative pl-4">
          <span className="absolute top-[0.55em] left-0 h-2 w-2 rounded-full" style={{ background: color }} />
          <b className="font-semibold">{it.b}</b>
          {it.t}
        </li>
      ))}
    </ul>
  );
}

function BenchmarksSlide() {
  const b = t.benchmarks;
  return (
    <Slide id="pitch-benchmarks" eyebrow={b.eyebrow} title={b.title} sub={b.sub}>
      <div className="grid gap-5">
        {b.groups.map((g) => (
          <div key={g.heading}>
            <h3 className="mb-2 text-[15px] font-semibold text-ink">{g.heading}</h3>
            <div className="grid gap-2">
              {g.rows.map((r) => (
                <div key={r.label} className="grid items-center gap-x-4 gap-y-1 md:grid-cols-[13rem_1fr_9rem]">
                  <span className="text-sm text-ink-soft">{r.label}</span>
                  <Track value={r.value} kind={r.kind as BarKind} label={`${r.label}: ${r.display}`} />
                  <span className={`text-[15px] font-bold tabular-nums ${r.kind === "human" ? "text-warn" : "text-ink"}`}>{r.display}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-mute">
          {(Object.keys(b.legend) as BarKind[]).map((k) => (
            <span key={k} className="inline-flex items-center gap-1.5">
              <span className={`inline-block h-2.5 w-5 rounded-full ${BAR_CLASS[k]}`} />
              {b.legend[k]}
            </span>
          ))}
        </div>
      </div>

      <div className="grid gap-1.5 rounded-xl border-l-4 border-brand bg-brand-tint/60 px-4 py-3 text-[15px] text-ink">
        <p>
          <b>{b.takeStrong}</b>
          {b.takeRest}
        </p>
        <p>{b.takeDemo}</p>
      </div>

      <p className="mt-auto text-xs leading-relaxed text-ink-mute">
        {b.sourceStudyLead}
        <a href={b.sourceStudyUrl} target="_blank" rel="noopener noreferrer" className="underline">
          {b.sourceStudyLink}
        </a>
        {b.sourceStudyRest} {b.sourceMedqaLead}
        <a href={b.sourceMedqaUrl} target="_blank" rel="noopener noreferrer" className="underline">
          {b.sourceMedqaLink}
        </a>
        {b.sourceMedqaRest}
      </p>
    </Slide>
  );
}

const DX = "#0e7c86"; // marca
const TX = "#3b5b9a"; // azul pizarra de la app

function ProcedureSlide() {
  const p = t.procedure;
  return (
    <Slide id="pitch-procedure" eyebrow={p.eyebrow} title={p.title} sub={p.sub}>
      <div className="grid items-stretch gap-3 md:grid-cols-[minmax(0,1.65fr)_auto_minmax(0,1fr)]">
        <div className="flex flex-col gap-3 rounded-2xl border-2 bg-white p-4" style={{ borderColor: DX }}>
          <div className="flex items-baseline gap-2.5">
            <span className="rounded-full px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-white uppercase" style={{ background: DX }}>
              {p.step1}
            </span>
            <h3 className="font-display text-2xl" style={{ color: DX }}>
              {p.dxTitle}
            </h3>
          </div>
          <div className="grid flex-1 items-stretch gap-3 md:grid-cols-[minmax(0,1.25fr)_auto_minmax(0,1fr)]">
            <div className="flex flex-col justify-center rounded-xl bg-paper px-4 py-3">
              <h4 className="mb-2 font-semibold text-ink">
                {p.semioTitle}
                <small className="block text-xs font-normal text-ink-mute">{p.semioSub}</small>
              </h4>
              <Bullets items={p.semio} color={DX} />
            </div>
            <Arrow />
            <div className="flex flex-col justify-center rounded-xl bg-paper px-4 py-3">
              <h4 className="mb-2 font-semibold text-ink">
                {p.optsTitle}
                <small className="block text-xs font-normal text-ink-mute">{p.optsSub}</small>
              </h4>
              <div className="grid gap-2">
                {p.opts.map((o) => (
                  <div key={o.label} className="grid grid-cols-[5.5rem_1fr] items-center gap-2 text-sm text-ink-soft">
                    <span>{o.label}</span>
                    <Track value={o.value} kind="model" thin />
                  </div>
                ))}
              </div>
              <p className="mt-2 text-xs text-ink-mute">{p.optsNote}</p>
            </div>
          </div>
        </div>

        <Arrow label={p.withDx} />

        <div className="flex flex-col gap-3 rounded-2xl border-2 bg-white p-4" style={{ borderColor: TX }}>
          <div className="flex items-baseline gap-2.5">
            <span className="rounded-full px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-white uppercase" style={{ background: TX }}>
              {p.step2}
            </span>
            <h3 className="font-display text-2xl" style={{ color: TX }}>
              {p.txTitle}
            </h3>
          </div>
          <div className="flex flex-1 flex-col justify-center rounded-xl bg-paper px-4 py-3">
            <h4 className="mb-2 font-semibold text-ink">{p.txCardTitle}</h4>
            <Bullets items={p.tx} color={TX} />
          </div>
        </div>
      </div>

      <p className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-ink-mute">
        <span>{p.footLeft}</span>
        <span>{p.footRight}</span>
      </p>
    </Slide>
  );
}

export function PitchSlides() {
  return (
    <div className="mb-10 grid gap-7">
      <BenchmarksSlide />
      <ProcedureSlide />
    </div>
  );
}
