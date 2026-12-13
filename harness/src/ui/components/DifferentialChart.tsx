import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { TurnRecord } from "../../engine/loop";
import { es } from "../../i18n/es-AR";
import { answerLabel, pct } from "../format";
import { DifferentialTable } from "./DifferentialTable";
import { buildEvolution, MUTED_COLOR, type ChartReading, type EvolutionModel, type SeriesView } from "./differentialModel";

type Props = { turns: readonly TurnRecord[]; readout?: TurnRecord | null; /** Objetivo de certeza (0–1): línea punteada. */ target?: number };

const H = 230;
const SURFACE = "var(--color-card)";
const INK = "#1f2a33";
const INK_SOFT = "#4b5862";
const INK_MUTE = "#7d8890";
const GRID = "#eeebe3";
const AXIS = "#d6d1c4";
const LABEL_FONT = 11;
const LABEL_GAP = 15;

/** Medición de texto para las etiquetas directas (canvas; estimación si no hay DOM). */
let measureCtx: CanvasRenderingContext2D | null | undefined;
function textWidth(text: string, weight: number): number {
  if (measureCtx === undefined) {
    measureCtx = typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
  }
  if (!measureCtx) return text.length * LABEL_FONT * 0.56;
  const family = typeof document !== "undefined" ? getComputedStyle(document.body).fontFamily : "sans-serif";
  measureCtx.font = `${weight} ${LABEL_FONT}px ${family}`;
  return measureCtx.measureText(text).width;
}

function truncate(text: string, maxWidth: number): string {
  if (textWidth(text, 500) <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && textWidth(`${s}…`, 500) > maxWidth) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

/** Separa etiquetas que chocan: mínimo LABEL_GAP entre centros, dentro de [lo, hi]. */
function spreadLabels(desired: number[], lo: number, hi: number): number[] {
  const order = desired.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  const ys = order.map((o) => Math.max(lo, Math.min(hi, o.y)));
  for (let k = 1; k < ys.length; k++) ys[k] = Math.max(ys[k]!, ys[k - 1]! + LABEL_GAP);
  if (ys.length > 0 && ys[ys.length - 1]! > hi) {
    ys[ys.length - 1] = hi;
    for (let k = ys.length - 2; k >= 0; k--) ys[k] = Math.min(ys[k]!, ys[k + 1]! - LABEL_GAP);
  }
  const out = new Array<number>(desired.length);
  order.forEach((o, k) => (out[o.i] = ys[k]!));
  return out;
}

function useWidth<T extends HTMLElement>(fallback: number) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth || fallback);
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fallback]);
  return [ref, width] as const;
}

/** Evolución del diferencial por lectura (turnos + lectura final «F»), con tabla de evolución debajo. */
export function DifferentialChart({ turns, readout = null, target }: Props) {
  const model = useMemo(() => buildEvolution(turns, readout), [turns, readout]);
  const [highlight, setHighlight] = useState<number | null>(null);

  if (model.readings.length === 0 || model.series.length === 0) {
    return (
      <div className="grid h-40 place-items-center rounded-xl border border-dashed border-line text-center text-sm text-ink-mute">
        <p className="max-w-xs px-4">{es.panel.chartEmpty}</p>
      </div>
    );
  }

  return (
    <div>
      <Plot model={model} target={target} highlight={highlight} onHighlight={setHighlight} />
      <ChartKey model={model} target={target} />
      <DifferentialTable model={model} highlight={highlight} onHighlight={setHighlight} />
    </div>
  );
}

function Plot({
  model,
  target,
  highlight,
  onHighlight,
}: {
  model: EvolutionModel;
  target: number | undefined;
  highlight: number | null;
  onHighlight: (id: number | null) => void;
}) {
  const [wrapRef, W] = useWidth<HTMLDivElement>(600);
  const [active, setActive] = useState<number | null>(null);
  const { readings, series } = model;
  const n = readings.length;
  const lastIdx = n - 1;

  const labelW = Math.round(Math.min(190, Math.max(120, W * 0.32)));
  const M = { top: 12, right: labelW, bottom: 26, left: 36 };
  const IW = Math.max(40, W - M.left - M.right);
  const IH = H - M.top - M.bottom;
  const pad = n === 1 ? 0 : Math.min(14, IW / (n * 2));
  const step = n === 1 ? IW : (IW - 2 * pad) / (n - 1);
  const x = (idx: number) => M.left + (n === 1 ? IW / 2 : pad + idx * step);
  const y = (p: number) => M.top + (1 - Math.max(0, Math.min(1, p))) * IH;
  const yBase = y(0);

  const current = series.filter((s) => s.current);
  const muted = series.filter((s) => !s.current);

  // Etiquetas directas del top 3 actual, separadas si chocan (con línea guía si se corrieron).
  const labelX = x(lastIdx) + 12;
  const labelMax = W - labelX - 4;
  const labelYs = spreadLabels(
    current.map((s) => y(s.latestP ?? 0)),
    M.top + 4,
    yBase - 2,
  );

  const pick = (clientX: number, rect: DOMRect) => {
    const px = clientX - rect.left;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < n; i++) {
      const d = Math.abs(x(i) - px);
      if (d < bestD) {
        best = i;
        bestD = d;
      }
    }
    return best;
  };
  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const svg = e.currentTarget.ownerSVGElement;
    if (svg) setActive(pick(e.clientX, svg.getBoundingClientRect()));
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === "ArrowLeft") setActive((a) => Math.max(0, (a ?? lastIdx) - 1));
    else if (e.key === "ArrowRight") setActive((a) => Math.min(lastIdx, (a ?? -1) + 1));
    else if (e.key === "Escape") setActive(null);
    else return;
    e.preventDefault();
  };

  const dim = (s: SeriesView) => highlight !== null && highlight !== s.id;
  const aria = es.panel.chartAria(n, current.map((s) => `${s.label} ${pct(s.latestP ?? 0)}`).join(", "));

  return (
    <div ref={wrapRef} className="relative">
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        className="block rounded-lg focus-visible:outline-2"
        role="img"
        aria-label={aria}
        tabIndex={0}
        onKeyDown={onKey}
        onFocus={() => setActive((a) => a ?? lastIdx)}
        onBlur={() => setActive(null)}
      >
        {/* Grilla y eje */}
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <g key={t}>
            <line x1={M.left} x2={M.left + IW} y1={y(t)} y2={y(t)} stroke={t === 0 ? AXIS : GRID} strokeWidth="1" />
            <text x={M.left - 7} y={y(t) + 3.5} textAnchor="end" fontSize="10" fill={INK_MUTE} className="tabular-nums">
              {pct(t)}
            </text>
          </g>
        ))}
        {readings.map((r, idx) => (
          <text
            key={r.key}
            x={x(idx)}
            y={H - 8}
            textAnchor="middle"
            fontSize="10"
            fontWeight={idx === active ? 700 : 400}
            fill={idx === active ? INK : INK_MUTE}
          >
            {r.tick}
          </text>
        ))}
        <text x={M.left - 7} y={H - 8} textAnchor="end" fontSize="10" fill={INK_MUTE}>
          {es.panel.chartAxisTurn}
        </text>

        {/* Objetivo de certeza */}
        {target !== undefined && (
          <g data-testid="chart-target">
            <line x1={M.left} x2={M.left + IW} y1={y(target)} y2={y(target)} stroke={INK_SOFT} strokeWidth="1.5" strokeDasharray="6 4" />
            <text
              x={M.left + 4}
              y={y(target) - 5}
              fontSize="10"
              fill={INK_SOFT}
              stroke={SURFACE}
              strokeWidth="3"
              paintOrder="stroke"
              className="tabular-nums"
            >
              <tspan fontWeight="700">{es.panel.chartTarget}</tspan> {pct(target)}
            </text>
          </g>
        )}

        {/* Crosshair */}
        {active !== null && <line x1={x(active)} x2={x(active)} y1={M.top} y2={yBase} stroke={INK_MUTE} strokeWidth="1" />}

        {/* Series: primero las que salieron del top 3 (grises, debajo), después el top 3 actual */}
        {[...muted, ...[...current].reverse()].map((s) => (
          <SeriesMarks key={s.id} s={s} x={x} y={y} yBase={yBase} step={step} n={n} active={active} dimmed={dim(s)} />
        ))}

        {/* Etiquetas directas: % actual + nombre, en tinta de texto; la identidad la da el trazo de color */}
        {current.map((s, k) => {
          const py = y(s.latestP ?? 0);
          const ly = labelYs[k] ?? py;
          const value = pct(s.latestP ?? 0);
          const valueW = textWidth(value, 700);
          const name = truncate(s.label, Math.max(20, labelMax - valueW - 6));
          return (
            <g
              key={s.id}
              opacity={dim(s) ? 0.35 : 1}
              onPointerEnter={() => onHighlight(s.id)}
              onPointerLeave={() => onHighlight(null)}
              style={{ cursor: "default" }}
            >
              {Math.abs(ly - py) > 2 && (
                <polyline
                  points={`${x(lastIdx) + 6},${py} ${labelX - 6},${ly} ${labelX - 2},${ly}`}
                  fill="none"
                  stroke={s.color}
                  strokeWidth="1"
                />
              )}
              <text x={labelX} y={ly + 4} fontSize={LABEL_FONT} fill={INK}>
                <tspan fontWeight="700" className="tabular-nums">
                  {value}
                </tspan>
                <tspan dx="5" fill={INK_SOFT} fontWeight="500">
                  {name}
                </tspan>
                <title>{s.label}</title>
              </text>
            </g>
          );
        })}

        {/* Capa de hover: el crosshair encuentra la lectura más cercana */}
        <rect
          x={M.left - 6}
          y={M.top}
          width={IW + 12}
          height={IH + 16}
          fill="transparent"
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setActive(null)}
        />
      </svg>
      {active !== null && readings[active] && (
        <Tooltip
          reading={readings[active]}
          idx={active}
          model={model}
          left={x(active)}
          flip={x(active) > M.left + IW / 2}
          width={W}
        />
      )}
    </div>
  );
}

function SeriesMarks({
  s,
  x,
  y,
  yBase,
  step,
  n,
  active,
  dimmed,
}: {
  s: SeriesView;
  x: (i: number) => number;
  y: (p: number) => number;
  yBase: number;
  step: number;
  n: number;
  active: number | null;
  dimmed: boolean;
}) {
  const strong = s.current;
  const pts = s.points;
  // Segmentos continuos: una hipótesis que sale del top 3 corta la línea.
  const segs: string[] = [];
  let cur = "";
  pts.forEach((p, i) => {
    if (p === null) {
      if (cur) segs.push(cur);
      cur = "";
      return;
    }
    cur += `${cur ? "L" : "M"}${x(i).toFixed(1)},${y(p).toFixed(1)}`;
  });
  if (cur) segs.push(cur);

  const exitDx = Math.min(step * 0.45, 26);
  const dotR = strong ? 4 : 2.5;
  return (
    <g opacity={dimmed ? 0.2 : 1}>
      {segs.map((d, i) => (
        <path
          key={i}
          d={d}
          fill="none"
          stroke={s.color}
          strokeWidth={strong ? 2 : 1.25}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      ))}
      {pts.map((p, i) => {
        if (p === null) return null;
        const prev = i > 0 ? pts[i - 1] : undefined;
        const next = i < n - 1 ? pts[i + 1] : undefined;
        const entered = i > 0 && prev === null;
        const exited = next === null;
        const cx = x(i);
        const cy = y(p);
        const r = i === active ? dotR + 1.5 : dotR;
        return (
          <g key={i}>
            {exited && (
              <g>
                <line
                  x1={cx}
                  y1={cy}
                  x2={cx + exitDx}
                  y2={yBase - 4}
                  stroke={s.color}
                  strokeWidth="1.25"
                  strokeDasharray="3 3"
                />
                <ExitCross cx={cx + exitDx} cy={yBase - 4} color={strong ? s.color : INK_MUTE} />
              </g>
            )}
            {entered ? (
              <circle cx={cx} cy={cy} r={r} fill={SURFACE} stroke={s.color} strokeWidth="2" />
            ) : (
              <circle cx={cx} cy={cy} r={r} fill={s.color} stroke={SURFACE} strokeWidth="2" />
            )}
          </g>
        );
      })}
    </g>
  );
}

function ExitCross({ cx, cy, color }: { cx: number; cy: number; color: string }) {
  const k = 3;
  return (
    <path d={`M${cx - k},${cy - k}L${cx + k},${cy + k}M${cx + k},${cy - k}L${cx - k},${cy + k}`} stroke={color} strokeWidth="1.5" strokeLinecap="round" />
  );
}

function beforeText(r: ChartReading): string {
  const q = r.before?.question;
  if (!r.before || !q) return es.panel.chartFirstReading;
  return r.before.answer ? es.panel.chartAfterAnswer(q.text, answerLabel(q, r.before.answer)) : es.panel.chartAfterUnanswered(q.text);
}

function Tooltip({
  reading,
  idx,
  model,
  left,
  flip,
  width,
}: {
  reading: ChartReading;
  idx: number;
  model: EvolutionModel;
  left: number;
  flip: boolean;
  width: number;
}) {
  const rows = model.series
    .filter((s) => s.points[idx] !== null && s.points[idx] !== undefined)
    .sort((a, b) => (b.points[idx] ?? 0) - (a.points[idx] ?? 0));
  const exited = idx > 0 ? model.series.filter((s) => s.points[idx] === null && s.points[idx - 1] !== null) : [];
  const leader = model.leaders[idx];
  const tipW = Math.min(260, width - 16);
  const pos = flip ? Math.max(4, left - 12 - tipW) : Math.min(width - tipW - 4, left + 12);
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute top-1 z-10 rounded-lg border border-line bg-white px-3 py-2 text-xs shadow-lg"
      style={{ left: pos, width: tipW }}
    >
      <p className="font-semibold text-ink">{reading.name}</p>
      <p className="mt-0.5 mb-1.5 leading-snug text-ink-mute">{beforeText(reading)}</p>
      <ul className="space-y-1">
        {rows.map((s) => (
          <li key={s.id} className="flex items-center gap-2">
            <span className="h-[3px] w-3 shrink-0 rounded-full" style={{ background: s.color }} />
            <span className="w-8 shrink-0 text-right font-bold text-ink tabular-nums">{pct(s.points[idx] ?? 0)}</span>
            <span className={`min-w-0 flex-1 leading-snug ${s.current ? "text-ink-soft" : "text-ink-mute"}`}>{s.labelsAt[idx] ?? s.label}</span>
            {s.id === leader && <span className="shrink-0 rounded bg-line-soft px-1 text-[10px] font-semibold text-ink-soft">{es.panel.chartLeader}</span>}
          </li>
        ))}
        {exited.map((s) => (
          <li key={s.id} className="flex items-center gap-2 text-ink-mute">
            <span className="h-[3px] w-3 shrink-0 rounded-full" style={{ background: s.color }} />
            <span className="w-8 shrink-0 text-right">—</span>
            <span className="min-w-0 flex-1 leading-snug">
              {s.labelsAt[idx - 1] ?? s.label} · {es.panel.chartExited}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Clave de marcas (no es leyenda de colores: el top 3 actual lleva etiqueta directa). */
function ChartKey({ model, target }: { model: EvolutionModel; target: number | undefined }) {
  const hasEntry = model.series.some((s) => s.points.some((p, i) => i > 0 && p !== null && s.points[i - 1] === null));
  const hasExit = model.series.some((s) => s.points.some((p, i) => p !== null && i < s.points.length - 1 && s.points[i + 1] === null));
  const hasPast = model.series.some((s) => !s.current);
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[11px] text-ink-mute">
      {hasEntry && (
        <span className="flex items-center gap-1.5">
          <svg width="12" height="12" aria-hidden="true">
            <circle cx="6" cy="6" r="4" fill="white" stroke={INK_SOFT} strokeWidth="2" />
          </svg>
          {es.panel.chartKeyEntered}
        </span>
      )}
      {hasExit && (
        <span className="flex items-center gap-1.5">
          <svg width="12" height="12" aria-hidden="true">
            <ExitCross cx={6} cy={6} color={INK_SOFT} />
          </svg>
          {es.panel.chartKeyExited}
        </span>
      )}
      {hasPast && (
        <span className="flex items-center gap-1.5">
          <span className="h-[1.5px] w-4 rounded-full" style={{ background: MUTED_COLOR }} />
          {es.panel.chartKeyPast}
        </span>
      )}
      {target !== undefined && (
        <span className="flex items-center gap-1.5">
          <svg width="18" height="4" aria-hidden="true">
            <line x1="0" x2="18" y1="2" y2="2" stroke={INK_SOFT} strokeWidth="1.5" strokeDasharray="5 3" />
          </svg>
          {es.panel.chartTarget} {pct(target)}
        </span>
      )}
      <span className="ml-auto hidden sm:inline">{es.panel.chartHoverHint}</span>
    </div>
  );
}
