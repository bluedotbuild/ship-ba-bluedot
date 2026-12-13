"use client";

import { useState } from "react";
import type { GraphStatus } from "@upa/triage-core";
import { LEGEND_ORDER, STATUS_META } from "./graph-model";

/** Chip de estado: color + ícono + texto (nunca solo color). */
export function StatusChip({ status, label }: { status: GraphStatus; label?: string }) {
  const m = STATUS_META[status];
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold"
      style={{ background: m.fill, borderColor: m.stroke, color: m.text, borderStyle: m.dash ? "dashed" : "solid" }}
    >
      <span aria-hidden="true">{m.icon}</span>
      <span className={m.strike ? "line-through" : undefined}>{label ?? m.label}</span>
    </span>
  );
}

export function GraphLegend() {
  return (
    <ul aria-label="Leyenda de estados del grafo" className="flex flex-wrap gap-1.5">
      {LEGEND_ORDER.map((s) => (
        <li key={s}>
          <StatusChip status={s} />
        </li>
      ))}
    </ul>
  );
}

/** Hash corto (12 hex) + botón copiar el hash completo. */
export function HashPill({ label, hash }: { label: string; hash: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-xs text-slate-800">
      <span className="font-sans font-semibold text-slate-600">{label}</span>
      <span title={hash}>{hash.slice(0, 12)}</span>
      <button
        type="button"
        className="rounded px-1 font-sans text-[11px] font-semibold text-indigo-800 hover:bg-indigo-50"
        aria-label={"Copiar " + label + " completo"}
        onClick={() => {
          void navigator.clipboard?.writeText(hash).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          });
        }}
      >
        {copied ? "✓ copiado" : "⧉ copiar"}
      </button>
    </span>
  );
}

export type CryptoBadgeState = { kind: "pending" } | { kind: "ok"; turns: number } | { kind: "mismatch" } | { kind: "unavailable" };

export function WebCryptoBadge({ state }: { state: CryptoBadgeState }) {
  if (state.kind === "ok")
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-blue-700 bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-900" title="El sha256 puro del motor y crypto.subtle.digest del browser dan el mismo hash, bit a bit.">
        <span aria-hidden="true">✓</span> SHA-256 verificado (WebCrypto)
      </span>
    );
  if (state.kind === "mismatch")
    return (
      <span className="inline-flex items-center gap-1 rounded-full border-2 border-orange-700 bg-orange-50 px-2 py-0.5 text-xs font-semibold text-orange-900">
        <span aria-hidden="true">⚠</span> SHA-256 NO coincide
      </span>
    );
  if (state.kind === "unavailable")
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-slate-400 bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
        <span aria-hidden="true">○</span> WebCrypto no disponible (requiere HTTPS)
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-2 py-0.5 text-xs font-semibold text-slate-600">
      <span aria-hidden="true">…</span> Verificando SHA-256…
    </span>
  );
}
