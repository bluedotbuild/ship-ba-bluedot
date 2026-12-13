"use client";

import { JEV_DIAGNOSES, JEV_DX_PRUNE_PROBABILITY, JEV_IG_STOP_BITS, JEV_MAX_BANK_QUESTIONS, JEV_TABLE_STATUS, JEV_TOP_STOP_PROBABILITY, type BankQuestion, type JevAnswer, type JevDecision } from "@upa/triage-core";

const bits = (b: number) => b.toFixed(2).replace(".", ",");
const pct = (p: number) => Math.round(p * 100) + " %";

const ACTION_META: Record<JevDecision["action"], { icon: string; text: string; cls: string }> = {
  urgent: { icon: "⚠", text: "URGENCIA · escalar y cortar", cls: "border-orange-700 bg-orange-50 text-orange-950" },
  ask: { icon: "?", text: "PREGUNTAR", cls: "border-indigo-800 bg-indigo-50 text-indigo-950" },
  stop: { icon: "■", text: "CORTAR · pasar todo al LLM", cls: "border-blue-800 bg-blue-50 text-blue-950" },
};

/** «Jev decide»: la acción del turno y su motivo didáctico. Honesto: dice qué decidió el cálculo y qué no hizo ningún modelo. */
export function JevDecideCard({ jev }: { jev: JevDecision }) {
  const a = ACTION_META[jev.action];
  return (
    <section aria-label="Jev decide" className={"flex flex-col gap-2 rounded-xl border-2 p-3 text-sm " + a.cls}>
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-base">Jev decide:</b>
        <span className="rounded-full border-2 border-current px-2 py-0.5 text-xs font-bold">
          <span aria-hidden="true">{a.icon} </span>
          {a.text}
        </span>
        {jev.forced && (
          <span className="rounded-full border border-current px-2 py-0.5 text-xs font-semibold">
            <span aria-hidden="true">🔒 </span>
            {jev.forced === "safety" ? "Pregunta de seguridad obligatoria" : "Dato obligatorio del protocolo"}
          </span>
        )}
      </div>
      <p className="font-semibold">{jev.reason}</p>
      {jev.action === "ask" && jev.candidates.length > 0 && (
        <div>
          <p className="text-xs font-bold">Candidatas por ganancia de información (bits):</p>
          <ol className="flex flex-col gap-0.5 text-xs">
            {jev.candidates.map((c, i) => {
              const chosen = c.questionId === jev.questionId;
              return (
                <li key={c.questionId} className={chosen ? "font-bold" : ""}>
                  <span aria-hidden="true">{chosen ? "★ " : "· "}</span>
                  {i + 1}. {c.short} — {bits(c.bits)} bits{c.separates ? " · separa " + c.separates[0] + " de " + c.separates[1] : ""}
                  {chosen ? " (elegida)" : ""}
                </li>
              );
            })}
          </ol>
        </div>
      )}
      <p className="text-xs opacity-90">
        Jev · política de decisión (ganancia de información bayesiana determinística). Ningún modelo eligió esta acción: el LLM solo extrae datos del relato y, al final,
        ordena los diagnósticos. Corta si la mejor pregunta aporta menos de {bits(JEV_IG_STOP_BITS)} bits, si un diagnóstico supera el {pct(JEV_TOP_STOP_PROBABILITY)} o tras{" "}
        {JEV_MAX_BANK_QUESTIONS} preguntas. Tabla: {JEV_TABLE_STATUS} · jevHash {jev.jevHash.slice(0, 12)}
      </p>
    </section>
  );
}

const Q_STATE: Record<JevDecision["questions"][number]["state"], { icon: string; text: string; cls: string }> = {
  answered: { icon: "✓", text: "respondida", cls: "border-blue-800 bg-blue-50 text-blue-950" },
  next: { icon: "★", text: "próxima", cls: "border-indigo-800 bg-indigo-800 text-white" },
  pruned: { icon: "✂", text: "podada", cls: "border-slate-300 bg-slate-50 text-slate-500 line-through" },
  open: { icon: "○", text: "no interrogada", cls: "border-slate-400 bg-white text-slate-800" },
};

/** Grafo de Jev: banco de preguntas (✓ / ★ / ✂ / ○) + diagnósticos vivos con barras con texto y porcentaje. */
export function JevGraph({ jev, prev }: { jev: JevDecision; prev?: JevDecision | null }) {
  const c = jev.counts;
  const top3 = jev.posterior.filter((d) => d.probability > 0).slice(0, 3);
  const before = (id: string) => prev?.posterior.find((p) => p.id === id)?.probability ?? null;
  return (
    <section aria-label="Grafo de Jev" className="flex min-w-0 flex-col gap-3 rounded-xl border-2 border-slate-400 bg-white p-3 text-sm">
      <h3 className="font-bold text-slate-900">Jev en vivo · % de cada diagnóstico y preguntas que se cortan</h3>
      <div aria-label="Top 3 de diagnósticos en vivo">
        <p className="mb-1 text-xs font-bold text-slate-900">Top 3 en vivo (se recalcula con cada respuesta)</p>
        <ol className="flex flex-col gap-1.5">
          {top3.map((d, i) => {
            const b = before(d.id);
            const delta = b === null ? null : Math.round((d.probability - b) * 100);
            return (
              <li key={d.id} className="flex min-w-0 flex-col gap-0.5 text-sm text-slate-900">
                <span className="flex flex-wrap justify-between gap-x-2">
                  <b>
                    {i + 1}. {d.label}
                  </b>
                  <span className="font-mono">
                    {pct(d.probability)}
                    {delta === null ? "" : delta > 0 ? " · ▲ sube " + delta + " pts" : delta < 0 ? " · ▼ baja " + -delta + " pts" : " · = sin cambio"}
                  </span>
                </span>
                <span className="h-3 w-full rounded bg-slate-200" aria-hidden="true">
                  <span className="block h-3 rounded bg-indigo-800" style={{ width: Math.max(1, Math.round(d.probability * 100)) + "%" }} />
                </span>
              </li>
            );
          })}
        </ol>
      </div>
      <div className="flex flex-wrap gap-2 text-xs font-semibold">
        <span className="rounded-full border-2 border-slate-600 px-2 py-0.5">Preguntas posibles: {c.questionsTotal} → {c.questionsAlive}</span>
        <span className="rounded-full border-2 border-slate-600 px-2 py-0.5">Diagnósticos vivos: {c.dxTotal} → {c.dxAlive}</span>
        <span className="rounded-full border-2 border-slate-600 px-2 py-0.5">Incertidumbre: {bits(jev.entropyBits)} bits</span>
      </div>
      <div>
        <p className="mb-1 text-xs font-bold text-slate-900">Universo de preguntas: Jev elige ★ y corta ✂</p>
        <ul className="grid gap-1.5 sm:grid-cols-2">
          {jev.questions.map((q) => {
            const m = Q_STATE[q.state];
            return (
              <li key={q.questionId} className={"flex min-w-0 flex-col rounded-lg border-2 px-2 py-1 text-xs " + m.cls}>
                <span className="font-semibold">
                  <span aria-hidden="true">{m.icon} </span>
                  {q.short} <span className="sr-only">({m.text})</span>
                </span>
                <span className={q.state === "pruned" ? "no-underline" : ""}>{q.note}</span>
              </li>
            );
          })}
        </ul>
      </div>
      <div>
        <p className="mb-1 text-xs font-bold text-slate-900">Diagnósticos posibles (posterior)</p>
        <ul className="flex flex-col gap-1">
          {jev.posterior.map((d) => (
            <li key={d.id} className={"flex min-w-0 flex-col gap-0.5 text-xs " + (d.pruned ? "text-slate-500" : "text-slate-900")}>
              <span className="flex justify-between gap-2">
                <span className={d.pruned ? "line-through" : "font-semibold"}>
                  <span aria-hidden="true">{d.pruned ? "✂ " : "● "}</span>
                  {d.label}
                </span>
                <span className="shrink-0 font-mono">
                  {pct(d.probability)}
                  {d.pruned ? " · descartado (< " + pct(JEV_DX_PRUNE_PROBABILITY) + ")" : ""}
                </span>
              </span>
              <span className="h-2 w-full rounded bg-slate-200" aria-hidden="true">
                <span className={"block h-2 rounded " + (d.pruned ? "bg-slate-400" : "bg-indigo-800")} style={{ width: Math.max(1, Math.round(d.probability * 100)) + "%" }} />
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

const ANSWERS: readonly { id: JevAnswer; label: string }[] = [
  { id: "yes", label: "Sí" },
  { id: "no", label: "No" },
  { id: "unsure", label: "No sé" },
];

/** Pregunta del banco de Jev (no es un dato del protocolo: no entra al decisionHash del motor). */
export function BankQuestionCard({ q, busy, onAnswer }: { q: BankQuestion; busy: boolean; onAnswer: (a: JevAnswer) => void }) {
  return (
    <section aria-label="Pregunta de Jev" className="flex flex-col gap-2 rounded-xl border-2 border-indigo-800 bg-white p-4">
      <p className="text-lg font-bold text-slate-900">{q.text}</p>
      <p className="text-sm text-slate-700">{q.help}</p>
      <div className="flex flex-wrap gap-2">
        {ANSWERS.map((a) => (
          <button key={a.id} type="button" disabled={busy} onClick={() => onAnswer(a.id)} className="min-h-11 rounded-lg border-2 border-indigo-800 px-4 py-2 text-sm font-bold text-indigo-950 hover:bg-indigo-50 disabled:opacity-50">
            {a.label}
          </button>
        ))}
      </div>
    </section>
  );
}


const LINE_STYLES: readonly { dash: string; marker: "circle" | "square" | "triangle" | "diamond" | "cross" | "bar" }[] = [
  { dash: "", marker: "circle" },
  { dash: "6 3", marker: "square" },
  { dash: "2 3", marker: "triangle" },
  { dash: "8 3 2 3", marker: "diamond" },
  { dash: "1 2", marker: "cross" },
  { dash: "12 4", marker: "bar" },
];
const SHADES = ["#1e1b4b", "#3730a3", "#0f172a", "#475569", "#1d4ed8", "#7c2d12"];

function Marker({ kind, x, y, color }: { kind: (typeof LINE_STYLES)[number]["marker"]; x: number; y: number; color: string }) {
  switch (kind) {
    case "circle": return <circle cx={x} cy={y} r={3.5} fill={color} />;
    case "square": return <rect x={x - 3.5} y={y - 3.5} width={7} height={7} fill={color} />;
    case "triangle": return <polygon points={x + "," + (y - 4) + " " + (x - 4) + "," + (y + 3.5) + " " + (x + 4) + "," + (y + 3.5)} fill={color} />;
    case "diamond": return <polygon points={x + "," + (y - 4.5) + " " + (x + 4.5) + "," + y + " " + x + "," + (y + 4.5) + " " + (x - 4.5) + "," + y} fill="white" stroke={color} strokeWidth={2} />;
    case "cross": return <path d={"M" + (x - 4) + " " + (y - 4) + "L" + (x + 4) + " " + (y + 4) + "M" + (x + 4) + " " + (y - 4) + "L" + (x - 4) + " " + (y + 4)} stroke={color} strokeWidth={2} />;
    default: return <rect x={x - 1.5} y={y - 5} width={3} height={10} fill={color} />;
  }
}

/** Evolución de la probabilidad de cada diagnóstico paso a paso (SVG simple, trazo + marcador + etiqueta: deutan-safe). */
export function JevEvolution({ history }: { history: readonly { jev: JevDecision; label: string }[] }) {
  const ids = history[0]!.jev.posterior.map((p) => p.id).slice().sort();
  const W = 340, H = 170, L = 30, R = 92, T = 10, B = 22;
  const n = history.length;
  const xAt = (i: number) => L + (n === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (n - 1));
  const yAt = (p: number) => T + (1 - p) * (H - T - B);
  const prob = (i: number, id: string) => history[i]!.jev.posterior.find((p) => p.id === id)?.probability ?? 0;
  const short = (id: string) => JEV_DIAGNOSES.find((d) => d.id === id)?.short ?? id;
  const ends = ids.map((id) => ({ id, y: yAt(prob(n - 1, id)) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i]!.y - ends[i - 1]!.y < 11) ends[i]!.y = ends[i - 1]!.y + 11;
  // Si se pasan del borde inferior, se reacomodan hacia arriba (siempre visibles dentro del gráfico).
  const maxY = H - B;
  for (let i = ends.length - 1; i >= 0; i--) {
    const limit = i === ends.length - 1 ? maxY : ends[i + 1]!.y - 11;
    if (ends[i]!.y > limit) ends[i]!.y = limit;
  }
  const moves = history.slice(1).map((h, k) => {
    const i = k + 1;
    let best = ids[0]!, d = 0;
    for (const id of ids) { const dd = prob(i, id) - prob(i - 1, id); if (Math.abs(dd) > Math.abs(d)) { d = dd; best = id; } }
    return "Paso " + i + " · " + h.label + " → " + short(best) + (d >= 0 ? " ▲ +" : " ▼ ") + Math.round(d * 100) + " pp";
  });
  return (
    <section aria-label="Evolución de la probabilidad" className="flex min-w-0 flex-col gap-2 rounded-xl border-2 border-slate-400 bg-white p-3 text-xs">
      <h3 className="text-sm font-bold text-slate-900">Cómo cambia la probabilidad de cada diagnóstico</h3>
      <svg viewBox={"0 0 " + W + " " + H} className="h-auto w-full" role="img" aria-label="Gráfico de evolución por paso">
        {[0, 0.5, 1].map((g) => (
          <g key={g}>
            <line x1={L} x2={W - R} y1={yAt(g)} y2={yAt(g)} stroke="#cbd5e1" />
            <text x={L - 4} y={yAt(g) + 3} textAnchor="end" fontSize={9} fill="#334155">{Math.round(g * 100)}%</text>
          </g>
        ))}
        {history.map((h, i) => (
          <text key={i} x={xAt(i)} y={H - 6} textAnchor="middle" fontSize={9} fill="#334155">
            <title>{i === 0 ? h.label : moves[i - 1]}</title>
            {i === 0 ? "inicio" : "P" + i}
          </text>
        ))}
        {ids.map((id, k) => {
          const st = LINE_STYLES[k % LINE_STYLES.length]!;
          const color = SHADES[k % SHADES.length]!;
          const pts = history.map((_, i) => xAt(i) + "," + yAt(prob(i, id))).join(" ");
          const end = ends.find((e) => e.id === id)!;
          return (
            <g key={id}>
              <polyline points={pts} fill="none" stroke={color} strokeWidth={2} strokeDasharray={st.dash} />
              {history.map((_, i) => <Marker key={i} kind={st.marker} x={xAt(i)} y={yAt(prob(i, id))} color={color} />)}
              <text x={W - R + 6} y={end.y + 3} fontSize={9} fill={color}>{short(id)} {Math.round(prob(n - 1, id) * 100)}%</text>
            </g>
          );
        })}
      </svg>
      {moves.length > 0 && (
        <ol className="flex flex-col gap-0.5 text-slate-800">
          {moves.map((m) => <li key={m}>{m}</li>)}
        </ol>
      )}
    </section>
  );
}
