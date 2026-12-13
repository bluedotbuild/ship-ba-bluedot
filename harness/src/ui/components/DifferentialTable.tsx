import { es } from "../../i18n/es-AR";
import { pct } from "../format";
import { magnitudeColor, type EvolutionModel, type SeriesView } from "./differentialModel";

/**
 * Tabla de evolución: una fila por hipótesis (top 3 actual primero), una columna por lectura.
 * Es la vista accesible del gráfico y la más precisa: % con barrita, cambio en pp y líder marcado.
 */
export function DifferentialTable({
  model,
  highlight,
  onHighlight,
}: {
  model: EvolutionModel;
  highlight: number | null;
  onHighlight: (id: number | null) => void;
}) {
  const { readings, series, leaders } = model;
  return (
    <div className="mt-4">
      <h4 className="eyebrow mb-1.5">{es.panel.tableHeading}</h4>
      <div className="overflow-x-auto rounded-lg border border-line-soft">
        <table className="w-full border-separate border-spacing-0 text-xs tabular-nums">
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-[1] min-w-36 bg-card px-2 py-1.5 text-left font-semibold text-ink-mute">
                {es.panel.tableHypothesis}
              </th>
              {readings.map((r) => (
                <th key={r.key} scope="col" title={r.name} className="min-w-14 px-1.5 py-1.5 text-right font-semibold text-ink-mute">
                  {r.column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {series.map((s, rowIdx) => (
              <Row
                key={s.id}
                s={s}
                leaders={leaders}
                separator={rowIdx > 0 && !s.current && (series[rowIdx - 1]?.current ?? false)}
                dimmed={highlight !== null && highlight !== s.id}
                onHighlight={onHighlight}
              />
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1.5 px-1 text-[11px] text-ink-mute">{es.panel.tableNote}</p>
    </div>
  );
}

function Row({
  s,
  leaders,
  separator,
  dimmed,
  onHighlight,
}: {
  s: SeriesView;
  leaders: readonly (number | null)[];
  separator: boolean;
  dimmed: boolean;
  onHighlight: (id: number | null) => void;
}) {
  const border = separator ? "border-t border-line" : "border-t border-line-soft";
  const aliases = s.aliases.filter((a) => a !== s.label);
  return (
    <tr
      className={dimmed ? "opacity-45" : undefined}
      onPointerEnter={() => onHighlight(s.id)}
      onPointerLeave={() => onHighlight(null)}
    >
      <th
        scope="row"
        title={aliases.length > 0 ? `${s.label}\n${es.panel.tableAliases(aliases.join(" · "))}` : s.label}
        className={`sticky left-0 z-[1] max-w-48 bg-card px-2 py-1.5 text-left font-medium ${border} ${s.current ? "text-ink" : "text-ink-mute"}`}
      >
        <span className="flex items-center gap-1.5">
          <span className="h-[3px] w-3 shrink-0 rounded-full" style={{ background: s.color }} />
          <span className="line-clamp-2 leading-snug">
            {s.label}
            {aliases.length > 0 && <span className="ml-1 text-[10px] font-normal text-ink-mute">+{aliases.length}</span>}
          </span>
        </span>
      </th>
      {s.points.map((p, i) => {
        const prev = i > 0 ? (s.points[i - 1] ?? null) : null;
        const leader = leaders[i] === s.id;
        if (p === null) {
          return (
            <td key={i} title={es.panel.tableNotInTop} className={`px-1.5 py-1.5 text-right text-ink-mute ${border}`}>
              {prev !== null ? <span className="text-[10px]">{es.panel.tableExited}</span> : "—"}
            </td>
          );
        }
        const pp = prev !== null ? Math.round((p - prev) * 100) : null;
        return (
          <td
            key={i}
            title={leader ? es.panel.tableLeaderTitle : undefined}
            className={`px-1.5 py-1.5 text-right align-top ${border} ${leader ? "bg-line-soft" : ""}`}
          >
            <div className="flex items-baseline justify-end gap-1">
              {i > 0 && pp === null && <span className="text-[9px] font-semibold text-ink-mute">{es.panel.tableNew}</span>}
              {pp !== null && pp !== 0 && (
                <span title={es.panel.tableDeltaTitle} className={`text-[9px] font-semibold ${pp > 0 ? "text-ok" : "text-alert"}`}>
                  {pp > 0 ? es.panel.tableDeltaUp(pp) : es.panel.tableDeltaDown(pp)}
                </span>
              )}
              <span className={leader ? "font-bold text-ink" : s.current ? "text-ink-soft" : "text-ink-mute"}>{pct(p)}</span>
            </div>
            <div className={`mt-1 ml-auto h-1 w-full max-w-12 overflow-hidden rounded-full ${leader ? "bg-white" : "bg-line-soft"}`}>
              <div className="h-full rounded-full" style={{ width: pct(Math.max(0, Math.min(1, p))), background: magnitudeColor(p) }} />
            </div>
          </td>
        );
      })}
    </tr>
  );
}
