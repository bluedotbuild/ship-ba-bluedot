"use client";

import "@xyflow/react/dist/style.css";
import dagre from "@dagrejs/dagre";
import { Background, Controls, Handle, Position, ReactFlow, type Edge, type Node, type NodeProps } from "@xyflow/react";
import { memo, useMemo } from "react";
import type { GNode, GraphModel } from "./graph-model";
import { STATUS_META } from "./graph-model";

const WIDTH: Readonly<Record<GNode["kind"], number>> = { root: 150, slot: 214, rule: 226, verdict: 196 };
const HEIGHT = 40;

type UpaNode = Node<{ g: GNode; selected: boolean; onSelect: (id: string) => void }, "upa">;

const UpaNodeView = memo(function UpaNodeView({ data }: NodeProps<UpaNode>) {
  const { g, selected, onSelect } = data;
  const m = STATUS_META[g.status];
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(g.id);
        }
      }}
      aria-label={g.label + ": " + m.short + (g.isNext ? ", próxima pregunta" : "")}
      title={m.label + (g.detail ? " · " + g.detail : "")}
      className="flex items-center gap-2 rounded-lg px-2"
      style={{
        width: WIDTH[g.kind],
        height: HEIGHT,
        background: m.fill,
        color: m.text,
        border: m.strokeWidth + "px " + (m.dash ? "dashed" : "solid") + " " + m.stroke,
        outline: g.isNext ? "2.5px dashed #4338ca" : selected ? "1.5px solid #0f172a" : undefined,
        outlineOffset: 3,
        transform: g.isNext ? "scale(1.05)" : undefined,
        transition: "background 280ms ease, border-color 280ms ease, opacity 280ms ease, transform 280ms ease",
      }}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} style={{ opacity: 0 }} />
      <span aria-hidden="true" className="text-base leading-none" style={{ color: m.stroke }}>
        {m.icon}
      </span>
      <span className="min-w-0 leading-tight">
        <span className={"block truncate text-[12.5px] font-semibold " + (m.strike ? "line-through" : "")}>{g.label}</span>
        <span className={"block truncate text-[10.5px] opacity-80 " + (g.kind === "rule" ? "font-mono" : "")}>{g.sublabel}</span>
      </span>
      <Handle type="source" position={Position.Right} isConnectable={false} style={{ opacity: 0 }} />
    </div>
  );
});

const nodeTypes = { upa: UpaNodeView };

/** Layout con dagre (LR): mismo modelo y mismas columnas lógicas que el SVG. */
function layoutWithDagre(model: GraphModel, selectedId: string | null, onSelect: (id: string) => void): { nodes: UpaNode[]; edges: Edge[] } {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: "LR", nodesep: 8, ranksep: 70, marginx: 8, marginy: 8 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of model.nodes) g.setNode(n.id, { width: WIDTH[n.kind], height: HEIGHT });
  for (const e of model.edges) g.setEdge(e.from, e.to);
  dagre.layout(g);
  const nodes: UpaNode[] = model.nodes.map((n) => {
    const p = g.node(n.id);
    return {
      id: n.id,
      type: "upa",
      position: { x: (p?.x ?? 0) - WIDTH[n.kind] / 2, y: (p?.y ?? 0) - HEIGHT / 2 },
      data: { g: n, selected: n.id === selectedId, onSelect },
      draggable: false,
      connectable: false,
    };
  });
  const edges: Edge[] = model.edges.map((e) => {
    const m = STATUS_META[e.status];
    const hot = e.status === "decisive" || e.status === "triggered" || e.status === "conditional";
    return {
      id: e.id,
      source: e.from,
      target: e.to,
      animated: e.status === "decisive",
      focusable: false,
      style: { stroke: m.stroke, strokeWidth: hot ? 2.25 : 1.1, strokeDasharray: m.dash, opacity: m.dim ? 0.3 : hot ? 0.95 : 0.6 },
    };
  });
  return { nodes, edges };
}

/** Renderer 2: @xyflow/react + @dagrejs/dagre (solo cliente; se carga con next/dynamic ssr:false). */
export default function ReactFlowDecisionGraph({ model, selectedId, onSelect }: { model: GraphModel; selectedId: string | null; onSelect: (id: string) => void }) {
  const { nodes, edges } = useMemo(() => layoutWithDagre(model, selectedId, onSelect), [model, selectedId, onSelect]);
  return (
    <div className="h-[640px] w-full overflow-hidden rounded-lg border border-slate-200 bg-white" aria-label="Grafo de preguntas y poda (React Flow)">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodeClick={(_, n) => onSelect(n.id)}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        fitView
        fitViewOptions={{ padding: 0.06 }}
        minZoom={0.2}
        maxZoom={2}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={20} color="#e2e8f0" />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
