"use client";

import { useMemo, useState, useTransition } from "react";
import { DEFAULT_THRESHOLDS, PEDIATRIC_REPLAY_CASES, runProtocolReplay, type ProtocolThresholds, type ReplayChange, type ReplayOutcome, type ReplayResult } from "@upa/triage-core";

const BASE_RR = DEFAULT_THRESHOLDS.tachypneaUnder12mRpm;
const BASE_FEVER = DEFAULT_THRESHOLDS.feverThresholdC;

function outcomeText(o: ReplayOutcome): string {
  if (o.status === "tripped") return "⚠ B_URGENT · " + (o.triggeredRuleIds[0] ?? "");
  if (o.status === "ready") return "✓ C_READY_FOR_DX";
  if (o.status === "confirming") return "? Confirmar";
  return "… Recabando";
}

function timed(fn: () => ReplayResult): { result: ReplayResult; wallMs: number } {
  const t0 = performance.now();
  const result = fn();
  return { result, wallMs: Math.round((performance.now() - t0) * 100) / 100 };
}

/**
 * CI Clínico: un caso que era urgencia en el baseline y deja de serlo es un FALSO NEGATIVO crítico
 * (bloquea la publicación). Pasar de no-urgente a urgencia es un cambio conservador (más sensibilidad).
 */
export function classifyChanges(changes: readonly ReplayChange[]) {
  const falseNegatives = changes.filter((c) => c.from.status === "tripped" && c.to.status !== "tripped");
  const conservative = changes.filter((c) => c.from.status !== "tripped" && c.to.status === "tripped");
  const other = changes.filter((c) => !falseNegatives.includes(c) && !conservative.includes(c));
  return { falseNegatives, conservative, other };
}

function Bars({ result }: { result: ReplayResult }) {
  const s = result.baselineSummary;
  const rows = [
    { label: "⚠ B_URGENT (urgencia)", n: s.urgent, cls: "bg-orange-600" },
    { label: "✓ C_READY_FOR_DX (al pediatra)", n: s.readyForDoctor, cls: "bg-blue-700" },
    { label: "? Por confirmar", n: s.confirming, cls: "bg-fuchsia-700" },
    { label: "… Recabando (incompletos)", n: s.collecting, cls: "bg-slate-500" },
  ];
  return (
    <ul className="flex flex-col gap-1.5">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[minmax(0,14rem)_1fr_3rem] items-center gap-2 text-sm">
          <span className="font-semibold text-slate-800">{r.label}</span>
          <span className="h-3 overflow-hidden rounded bg-slate-200">
            <span className={"block h-full " + r.cls} style={{ width: (r.n / s.total) * 100 + "%" }} />
          </span>
          <span className="text-right font-mono">{r.n}</span>
        </li>
      ))}
    </ul>
  );
}

function ChangeTable({ title, rows, tone }: { title: string; rows: readonly ReplayChange[]; tone: "fn" | "conservative" | "other" }) {
  if (rows.length === 0) return null;
  const cls = tone === "fn" ? "border-orange-700" : tone === "conservative" ? "border-indigo-700" : "border-slate-300";
  return (
    <div className={"max-h-64 overflow-auto rounded-lg border-2 " + cls}>
      <table className="w-full text-left text-xs">
        <caption className="bg-white px-2 py-1 text-left text-xs font-bold text-slate-900">{title}</caption>
        <thead className="sticky top-0 bg-slate-100">
          <tr>
            <th className="px-2 py-1">Caso</th>
            <th className="px-2 py-1">Baseline</th>
            <th className="px-2 py-1">Candidato</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.caseId} className="border-t border-slate-200">
              <td className="px-2 py-1">
                <span className="font-mono">{c.caseId}</span> · {c.label}
              </td>
              <td className="px-2 py-1">{outcomeText(c.from)}</td>
              <td className="px-2 py-1 font-semibold">{outcomeText(c.to)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ReplayTab() {
  const [run, setRun] = useState<{ result: ReplayResult; wallMs: number } | null>(null);
  const [rr, setRr] = useState(BASE_RR);
  const [fever, setFever] = useState(BASE_FEVER);
  const [swap, setSwap] = useState<{ result: ReplayResult; wallMs: number; rr: number; fever: number } | null>(null);
  const [published, setPublished] = useState<{ sha: string; version: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const byRule = useMemo(() => (run ? Object.entries(run.result.baselineSummary.byRule).sort((a, b) => b[1] - a[1]) : []), [run]);
  const changed = rr !== BASE_RR || fever !== BASE_FEVER;
  const ci = useMemo(() => (swap ? classifyChanges(swap.result.changedCases) : null), [swap]);
  // El gate solo vale para los umbrales EXACTOS que evaluó el CI (nunca para un resultado viejo en transición).
  const ciCurrent = swap !== null && !pending && swap.rr === rr && swap.fever === fever;

  const apply = (next: Partial<ProtocolThresholds>) => {
    const r = next.tachypneaUnder12mRpm ?? rr;
    const f = next.feverThresholdC ?? fever;
    setRr(r);
    setFever(f);
    setPublished(null);
    startTransition(() => setSwap(r === BASE_RR && f === BASE_FEVER ? null : { ...timed(() => runProtocolReplay({ thresholds: { tachypneaUnder12mRpm: r, feverThresholdC: f } })), rr: r, fever: f }));
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section aria-labelledby="replay-title" className="flex min-w-0 flex-col gap-3 rounded-xl border border-slate-300 bg-white p-4">
        <h2 id="replay-title" className="text-lg font-bold text-slate-900">Replay de {PEDIATRIC_REPLAY_CASES.length} casos pediátricos (en tu browser)</h2>
        <p className="text-sm text-slate-700">Casos sintéticos con semilla fija (mismo set en server y browser). Cada uno trae el resultado esperado por construcción clínica: el replay es también un eval.</p>
        <button type="button" onClick={() => setRun(timed(() => runProtocolReplay()))} className="self-start rounded-lg border-2 border-indigo-800 bg-indigo-800 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-900">
          ▶ Correr {PEDIATRIC_REPLAY_CASES.length} casos pediátricos
        </button>
        {run && (
          <div className="flex flex-col gap-3" aria-live="polite">
            <div className="flex flex-wrap gap-3 text-sm">
              <span className="rounded-lg border border-slate-300 px-2 py-1 font-mono">
                ⏱ <b>{run.wallMs.toFixed(1)} ms</b> totales (performance.now)
              </span>
              <span className="rounded-lg border-2 border-blue-800 bg-blue-50 px-2 py-1 font-semibold text-blue-950">
                ✓ Exactitud {run.result.baselineSummary.matchesExpected}/{run.result.baselineSummary.total}
              </span>
              <span className="rounded-lg border border-slate-300 px-2 py-1 font-mono text-xs" title={run.result.baselineSummary.protocolSha256}>
                protocolSha256 {run.result.baselineSummary.protocolSha256.slice(0, 12)}
              </span>
            </div>
            <Bars result={run.result} />
            <details className="text-sm">
              <summary className="cursor-pointer font-semibold text-slate-800">Urgencias por regla</summary>
              <ul className="mt-1 grid grid-cols-2 gap-x-4 font-mono text-xs">
                {byRule.map(([rule, n]) => (
                  <li key={rule}>
                    {rule}: {n}
                  </li>
                ))}
              </ul>
            </details>
          </div>
        )}
      </section>

      <section aria-labelledby="swap-title" className="flex min-w-0 flex-col gap-3 rounded-xl border border-slate-300 bg-white p-4">
        <h2 id="swap-title" className="text-lg font-bold text-slate-900">Protocol Hot-Swap + CI Clínico</h2>
        <p className="text-sm text-slate-700">Mové un umbral: el replay de los {PEDIATRIC_REPLAY_CASES.length} casos corre en vivo contra el baseline. El protocolo candidato tiene otro SHA-256.</p>
        <label className="flex flex-col gap-1 text-sm font-semibold text-slate-900">
          Taquipnea &lt; 12 m (tachypneaUnder12mRpm): <span className="font-mono text-xl">{rr} rpm</span>
          <input type="range" min={50} max={70} step={1} value={rr} onChange={(ev) => apply({ tachypneaUnder12mRpm: Number(ev.target.value) })} className="w-full accent-indigo-800" aria-valuetext={rr + " respiraciones por minuto"} />
          <span className="flex justify-between text-xs font-normal text-slate-600">
            <span>50 (más sensible)</span>
            <span>60 vigente</span>
            <span>70 (menos sensible)</span>
          </span>
        </label>
        <label className="flex flex-col gap-1 text-sm font-semibold text-slate-900">
          Fiebre en &lt; 3 meses (feverThresholdC): <span className="font-mono text-xl">{fever.toFixed(1)} °C</span>
          <input type="range" min={38} max={39} step={0.1} value={fever} onChange={(ev) => apply({ feverThresholdC: Math.round(Number(ev.target.value) * 10) / 10 })} className="w-full accent-indigo-800" aria-valuetext={fever.toFixed(1) + " grados"} />
          <span className="flex justify-between text-xs font-normal text-slate-600">
            <span>38,0 °C vigente</span>
            <span>39,0 °C</span>
          </span>
        </label>
        <button type="button" disabled={!changed} onClick={() => apply({ tachypneaUnder12mRpm: BASE_RR, feverThresholdC: BASE_FEVER })} className="self-start rounded-lg border-2 border-slate-500 px-3 py-1 text-sm font-semibold text-slate-800 disabled:opacity-40">
          ↺ Volver al baseline
        </button>

        <section aria-labelledby="ci-title" aria-live="polite" className={"flex flex-col gap-2 rounded-xl border-2 border-slate-700 bg-slate-50 p-3 " + (pending ? "opacity-60" : "")}>
          <h3 id="ci-title" className="text-base font-bold text-slate-900">CI Clínico · Gate de Publicación</h3>
          {!swap || !ci ? (
            <p className="text-sm text-slate-700">○ Protocolo baseline: 0 cambios. Mové un umbral para correr el CI.</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2 text-sm">
                <span className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono">⏱ {swap.wallMs.toFixed(1)} ms · {swap.result.totalCases} casos</span>
                <span className={"rounded-lg border-2 px-2 py-1 font-bold " + (ci.falseNegatives.length ? "border-orange-700 bg-orange-50 text-orange-950" : "border-blue-800 bg-blue-50 text-blue-950")}>
                  {ci.falseNegatives.length ? "⚠" : "✓"} {ci.falseNegatives.length} falsos negativos críticos
                </span>
                <span className="rounded-lg border-2 border-indigo-700 bg-indigo-50 px-2 py-1 font-semibold text-indigo-950">▲ {ci.conservative.length} conservadores (→ B_URGENT)</span>
                {ci.other.length > 0 && <span className="rounded-lg border border-slate-400 bg-white px-2 py-1 font-semibold">◇ {ci.other.length} otros</span>}
              </div>
              <p className="font-mono text-xs text-slate-700">
                protocolSha256 {swap.result.baselineSummary.protocolSha256.slice(0, 12)} → <b>{swap.result.swappedSummary.protocolSha256.slice(0, 12)}</b> · {swap.result.swappedSummary.protocolVersion}
              </p>
              {!ciCurrent ? (
                <button type="button" disabled className="self-start rounded-lg border-2 border-slate-500 bg-white px-3 py-2 text-sm font-bold text-slate-700">
                  <span aria-hidden="true">… </span>Corriendo CI sobre el candidato…
                </button>
              ) : ci.falseNegatives.length > 0 ? (
                <button type="button" disabled aria-disabled="true" className="flex items-center gap-2 self-start rounded-lg border-4 border-orange-700 bg-orange-50 px-3 py-2 text-sm font-bold text-orange-950">
                  <span aria-hidden="true">🔒</span> Publicación bloqueada · {ci.falseNegatives.length} falsos negativos críticos
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => ciCurrent && setPublished({ sha: swap.result.swappedSummary.protocolSha256, version: swap.result.swappedSummary.protocolVersion })}
                  className="flex items-center gap-2 self-start rounded-lg border-2 border-blue-900 bg-blue-900 px-3 py-2 text-sm font-bold text-white hover:bg-blue-950"
                >
                  <span aria-hidden="true">⇪</span> Publicar protocolo · 0 regresiones de seguridad
                </button>
              )}
              {published && (
                <p role="status" className="rounded-lg border border-blue-800 bg-white p-2 text-xs text-blue-950">
                  ✓ Publicado (simulado, requiere firma de Pablo): {published.version} · sha {published.sha.slice(0, 16)}
                </p>
              )}
              <ChangeTable title={"⚠ Falsos negativos críticos (eran urgencia y dejan de serlo): " + ci.falseNegatives.length} rows={ci.falseNegatives} tone="fn" />
              <ChangeTable title={"▲ Cambios conservadores (no urgente → urgencia): " + ci.conservative.length} rows={ci.conservative} tone="conservative" />
              <ChangeTable title={"◇ Otros cambios: " + ci.other.length} rows={ci.other} tone="other" />
            </>
          )}
        </section>
        <p className="rounded-lg border border-amber-700 bg-amber-50 p-2 text-xs text-amber-950">
          <span aria-hidden="true">! </span>Simulación sobre casos sintéticos: los umbrales vigentes (60 rpm, 38,0 °C) son borrador y los firma Pablo.
        </p>
      </section>
    </div>
  );
}
