"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { PEDIATRIC_PROTOCOL } from "@upa/triage-core";
import { buildGraphModel, STATUS_META } from "./graph-model";
import { PhaseBadge } from "./PhaseBadge";
import type { Session, Transport } from "./session";
import SvgDecisionGraph from "./SvgDecisionGraph";
import { GraphLegend, HashPill, StatusChip, WebCryptoBadge, type CryptoBadgeState } from "./status-ui";

const ReactFlowDecisionGraph = dynamic(() => import("./ReactFlowDecisionGraph"), {
  ssr: false,
  loading: () => <div className="grid h-[640px] place-items-center rounded-lg border border-slate-200 bg-white text-sm text-slate-600">Cargando React Flow…</div>,
});

const UNITS = new Map(PEDIATRIC_PROTOCOL.slots.map((s) => [s.id as string, s.unit]));

export type Renderer = "svg" | "flow";

/** Paridad Online/Offline + privacidad on-device. Exportado: también se usa en el header de Auditoría. */
export function TransportBadge({ t, crypto, onlinePending = false }: { t: Transport; crypto: CryptoBadgeState; onlinePending?: boolean }) {
  if (onlinePending)
    return (
      <span role="status" className="rounded-full border-2 border-indigo-800 bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-950">
        <span aria-hidden="true">☁ </span>Online (API) · esperando el primer turno
      </span>
    );
  if (t.mode === "online") {
    const p = t.parity;
    const detail =
      "decisionHash server " + p.serverDecisionHash + " = motor local en el browser " + p.localDecisionHash +
      " · cadena traceHash de " + p.chainTurns + " turnos re-verificada (verifyCaseAuditChain + WebCrypto)" +
      (p.modelFacts > 0 ? " · " + p.modelFacts + " hechos extraídos por el LLM del server, re-evaluados localmente" : "") +
      " · extractor " + t.extractorMode + " · sello " + t.sealMode + " · " + t.latencyMs + " ms";
    return (
      <span role="status" title={detail} className="rounded-full border-2 border-indigo-800 bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-950">
        <span aria-hidden="true">☁ </span>Online · Paridad SHA-256 <span aria-label="verificada">✓</span> · decisionHash <span className="font-mono">{p.serverDecisionHash.slice(0, 12)}</span>
        {" · WebCrypto ✓"}
        {p.modelFacts > 0 ? " · " + p.modelFacts + " hechos LLM re-evaluados" : ""}
      </span>
    );
  }
  if (t.mode === "local" && crypto.kind === "ok")
    return (
      <span className="rounded-full border border-blue-800 bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-950">
        ⌂ On-device · 0 datos enviados · SHA-256 verificado con WebCrypto
      </span>
    );
  if (t.mode === "fallback")
    return (
      <span className="rounded-full border border-amber-700 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900" title="El endpoint no respondió: se usó el mismo reduceTurn en el browser">
        ↺ Fallback local ($0) · {t.reason}
      </span>
    );
  return <span className="rounded-full border border-slate-500 bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-800">⌂ Local / Offline ($0)</span>;
}

export function GraphPanel({ session, nextSlot, renderer, onRenderer, crypto, onlinePending = false }: { session: Session; nextSlot: string | null; renderer: Renderer; onRenderer: (r: Renderer) => void; crypto: CryptoBadgeState; onlinePending?: boolean }) {
  const e = session.result.evaluation;
  const model = useMemo(() => buildGraphModel(e.decisionGraph, e, session.state.base, nextSlot, UNITS), [e, session.state.base, nextSlot]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = model.nodes.find((n) => n.id === selectedId) ?? null;
  const last = session.log[session.log.length - 1];
  const cf = selected?.kind === "slot" ? e.counterfactuals.find((c) => "slot:" + c.slot === selected.id) : undefined;

  return (
    <section aria-labelledby="grafo-title" className="flex min-w-0 flex-col gap-3 rounded-xl border border-slate-300 bg-slate-50 p-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="grafo-title" className="text-base font-bold text-slate-900">Grafo de preguntas y poda en vivo</h2>
          <p className="text-xs text-slate-600">{e.decisionGraph.protocolVersion}</p>
        </div>
        <PhaseBadge evaluation={e} size="sm" />
        <div role="radiogroup" aria-label="Renderer del grafo" className="inline-flex rounded-lg border-2 border-indigo-800 bg-white p-0.5 text-sm font-semibold">
          {(
            [
              ["svg", "SVG Custom (280ms)"],
              ["flow", "React Flow"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={renderer === id}
              onClick={() => onRenderer(id)}
              className={"rounded-md px-3 py-1 transition-colors " + (renderer === id ? "bg-indigo-800 text-white" : "text-indigo-900 hover:bg-indigo-50")}
            >
              {renderer === id ? "● " : "○ "}
              {label}
            </button>
          ))}
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs" aria-label="Telemetría del motor">
        <span className="font-mono font-semibold text-slate-900" title="Consolidación + 14 reglas + contrafactuales + grafo + hash">
          ⏱ motor {e.evaluationMs.toFixed(2)} ms
        </span>
        <span className="text-slate-700">
          <span aria-hidden="true">✕</span> Podados <b>{model.counts.pruned}</b> · <span aria-hidden="true">◎</span> Activos <b>{model.counts.active}</b> · <span aria-hidden="true">✓</span> Resueltos <b>{model.counts.resolved}</b> · <span aria-hidden="true">○</span> No interrogados <b>{model.counts.notAsked}</b>
        </span>
        <HashPill label="decisionHash" hash={e.decisionHash} />
        <HashPill label="traceHash" hash={session.state.headHash} />
        <WebCryptoBadge state={crypto} />
        {last && <TransportBadge t={last.transport} crypto={crypto} onlinePending={onlinePending} />}
      </div>

      <GraphLegend />

      {renderer === "svg" ? (
        <SvgDecisionGraph model={model} selectedId={selectedId} onSelect={setSelectedId} />
      ) : (
        <ReactFlowDecisionGraph model={model} selectedId={selectedId} onSelect={setSelectedId} />
      )}

      <div aria-live="polite" className="min-h-16 rounded-lg border border-slate-300 bg-white p-3 text-sm">
        {selected ? (
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <b className="text-slate-900">{selected.label}</b>
              <StatusChip status={selected.status} />
              {selected.isNext && <span className="text-xs font-semibold text-indigo-900">→ próxima pregunta</span>}
            </div>
            <p className="text-slate-700">{selected.sublabel}</p>
            {selected.detail && <p className="text-slate-700">{selected.detail}</p>}
            {cf && cf.condition && (
              <p className="text-xs text-slate-600">
                Contrafactual: con <b>{cf.condition}</b> {cf.ruleIds.length > 0 ? "se dispararía " + cf.ruleIds.join(", ") : ""}
                {cf.alsoNeeds.length > 0 ? " (además necesita: " + cf.alsoNeeds.join(", ") + ")" : ""}.
              </p>
            )}
          </div>
        ) : (
          <p className="text-slate-600">
            Tocá cualquier nodo para ver por qué está en ese estado. El motor prueba el peor valor de cada dato faltante: si solo ese dato
            puede disparar una regla es <b>{STATUS_META.decisive.label.toLowerCase()}</b>; si ni con el peor valor cambia nada, se <b>poda</b>.
          </p>
        )}
      </div>
    </section>
  );
}
