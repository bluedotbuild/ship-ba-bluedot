"use client";

import type { GNode, GNodeKind, GraphModel } from "./graph-model";
import { STATUS_META } from "./graph-model";

/** Layout jerárquico fijo por columnas: Raíz → slots → reglas → veredicto. Posiciones estables entre turnos. */
const COL: Readonly<Record<GNodeKind, { x: number; w: number }>> = {
  root: { x: 4, w: 150 },
  slot: { x: 190, w: 214 },
  rule: { x: 466, w: 226 },
  verdict: { x: 752, w: 196 },
};
const H = 36;
const PITCH = 44;
const PAD = 12;
const WIDTH = 952;

function layout(model: GraphModel) {
  const maxRows = Math.max(1, ...Object.values(model.columns));
  const height = maxRows * PITCH + PAD * 2;
  const pos = new Map<string, { x: number; y: number; w: number }>();
  for (const n of model.nodes) {
    const rowsInCol = model.columns[n.kind];
    const offset = ((maxRows - rowsInCol) * PITCH) / 2;
    pos.set(n.id, { x: COL[n.kind].x, y: PAD + offset + n.row * PITCH, w: COL[n.kind].w });
  }
  return { pos, height };
}

const truncate = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1) + "…" : s);

function NodeBox({ n, x, y, w, selected, onSelect }: { n: GNode; x: number; y: number; w: number; selected: boolean; onSelect: (id: string) => void }) {
  const m = STATUS_META[n.status];
  const maxChars = Math.floor((w - 34) / 7.2);
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={n.label + ": " + m.label + (n.isNext ? ", próxima pregunta" : "")}
      aria-pressed={selected}
      onClick={() => onSelect(n.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(n.id);
        }
      }}
      className="cursor-pointer outline-none [&:focus-visible>g>rect:first-child]:stroke-[4]"
      style={{ transform: "translate(" + x + "px," + y + "px)", transition: "transform 280ms ease" }}
    >
      <title>{m.icon + " " + m.label + " · " + n.label + (n.detail ? "\n" + n.detail : "")}</title>
      <g style={{ transformBox: "fill-box", transformOrigin: "center", transform: n.isNext ? "scale(1.05)" : "scale(1)", transition: "transform 280ms ease" }}>
        {(n.isNext || selected) && (
          <rect x={-4} y={-4} width={w + 8} height={H + 8} rx={11} fill="none" stroke={n.isNext ? "#4338ca" : "#0f172a"} strokeWidth={n.isNext ? 2.5 : 1.5} strokeDasharray={n.isNext ? "5 3" : undefined} />
        )}
        <rect
          width={w}
          height={H}
          rx={8}
          fill={m.fill}
          stroke={m.stroke}
          strokeWidth={m.strokeWidth}
          strokeDasharray={m.dash}
          opacity={m.dim ? 0.55 : 1}
          style={{ transition: "fill 280ms ease, stroke 280ms ease, opacity 280ms ease, stroke-dasharray 280ms ease, stroke-width 280ms ease" }}
        />
        <text x={10} y={23} fontSize={15} fill={m.stroke} aria-hidden="true">
          {m.icon}
        </text>
        <text x={30} y={15} fontSize={12.5} fontWeight={650} fill={m.text} textDecoration={m.strike ? "line-through" : undefined} opacity={m.dim ? 0.75 : 1}>
          {truncate(n.label, maxChars)}
        </text>
        <text x={30} y={29} fontSize={10.5} fill={m.text} opacity={0.8} fontFamily={n.kind === "rule" ? "ui-monospace, monospace" : undefined}>
          {truncate(n.sublabel, Math.floor(maxChars * 1.15))}
        </text>
      </g>
    </g>
  );
}

/** Renderer 1: SVG puro en React 19, transiciones CSS de 280 ms (opacity, stroke-dasharray, scale). */
export default function SvgDecisionGraph({ model, selectedId, onSelect }: { model: GraphModel; selectedId: string | null; onSelect: (id: string) => void }) {
  const { pos, height } = layout(model);
  return (
    <div className="overflow-auto rounded-lg border border-slate-200 bg-white">
      <svg viewBox={"0 0 " + WIDTH + " " + height} role="group" aria-label="Grafo de preguntas y poda (SVG)" className="block h-auto w-full min-w-[720px]">
        <g aria-hidden="true">
          {model.edges.map((e) => {
            const a = pos.get(e.from);
            const b = pos.get(e.to);
            if (!a || !b) return null;
            const m = STATUS_META[e.status];
            const x1 = a.x + a.w, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2;
            const dx = (x2 - x1) * 0.5;
            const hot = e.status === "decisive" || e.status === "triggered" || e.status === "conditional";
            return (
              <path
                key={e.id}
                d={"M" + x1 + "," + y1 + " C" + (x1 + dx) + "," + y1 + " " + (x2 - dx) + "," + y2 + " " + x2 + "," + y2}
                fill="none"
                stroke={m.stroke}
                strokeWidth={hot ? 2.25 : 1.1}
                strokeDasharray={m.dash}
                opacity={m.dim ? 0.28 : hot ? 0.95 : 0.6}
                style={{ transition: "stroke 280ms ease, opacity 280ms ease, stroke-dasharray 280ms ease, stroke-width 280ms ease" }}
              />
            );
          })}
        </g>
        {model.nodes.map((n) => {
          const p = pos.get(n.id)!;
          return <NodeBox key={n.id} n={n} x={p.x} y={p.y} w={p.w} selected={selectedId === n.id} onSelect={onSelect} />;
        })}
      </svg>
    </div>
  );
}
