"use client";

import { useEffect, useId, useRef, useState } from "react";
import { LUCAS_RETRACTIONS_WIDGET } from "@upa/contracts/fixtures";
import type { TurnInputRequest } from "@/lib/triage/schemas";
import type { ObservationDraft } from "./extract-es";
import type { QuestionSpec } from "./question-spec";

export interface AnswerHandlers {
  /** wire: turnInput exacto para /api/consult cuando no alcanza con un widget simple (ej. taps del Tap-Timer). */
  readonly onAnswer: (drafts: ObservationDraft[], title: string, wire?: TurnInputRequest) => void;
  readonly onSkip: (q: QuestionSpec) => void;
  readonly busy: boolean;
}

/** Ejemplos pre-aprobados del widget de tiraje (catálogo cerrado de @upa/contracts). */
const RETRACTION_EXAMPLES = LUCAS_RETRACTIONS_WIDGET.kind === "retractions_visual" ? LUCAS_RETRACTIONS_WIDGET.examples : [];

const btn = "rounded-lg border-2 px-3 py-2 text-sm font-semibold transition-colors disabled:opacity-50";

function UnsureButton({ q, onSkip, busy }: { q: QuestionSpec } & Pick<AnswerHandlers, "onSkip" | "busy">) {
  return (
    <button type="button" disabled={busy} onClick={() => onSkip(q)} className={btn + " border-slate-500 bg-white text-slate-800 hover:bg-slate-100"}>
      <span aria-hidden="true">?</span> No sé
    </button>
  );
}

function YesNo({ q, onAnswer, onSkip, busy }: { q: QuestionSpec } & AnswerHandlers) {
  const answer = (value: boolean) =>
    onAnswer([{ slot: q.slot, value, confidence: 0.95, quote: "respondió «" + (value ? "Sí" : "No") + "» a: " + q.prompt, source: "parent_text" }], q.label + ": " + (value ? "Sí" : "No"));
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy} onClick={() => answer(true)} className={btn + " border-orange-700 bg-orange-50 text-orange-950 hover:bg-orange-100"}>
        <span aria-hidden="true">▲</span> Sí
      </button>
      <button type="button" disabled={busy} onClick={() => answer(false)} className={btn + " border-blue-800 bg-blue-50 text-blue-950 hover:bg-blue-100"}>
        <span aria-hidden="true">▽</span> No
      </button>
      <UnsureButton q={q} onSkip={onSkip} busy={busy} />
    </div>
  );
}

function NumberInput({ q, onAnswer, onSkip, busy, presets, min, max }: { q: QuestionSpec; presets: number[]; min: number; max: number } & AnswerHandlers) {
  const [value, setValue] = useState("");
  const n = Number(value.replace(",", "."));
  const valid = value.trim() !== "" && Number.isFinite(n) && n >= min && n <= max;
  const submit = (v: number) =>
    onAnswer([{ slot: q.slot, value: v, confidence: 0.95, quote: "medido: " + v + (q.unit ? " " + q.unit : ""), source: "measured_widget" }], q.label + ": " + String(v).replace(".", ",") + (q.unit ? " " + q.unit : ""));
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (valid) submit(n);
      }}
    >
      <label className="flex items-center gap-1 text-sm font-semibold text-slate-800">
        <span className="sr-only">{q.label}</span>
        <input
          inputMode="decimal"
          value={value}
          onChange={(ev) => setValue(ev.target.value)}
          placeholder={String(presets[0] ?? "")}
          className="w-24 rounded-lg border-2 border-slate-400 px-2 py-1.5 font-mono"
          aria-label={q.label + (q.unit ? " en " + q.unit : "")}
        />
        {q.unit}
      </label>
      <button type="submit" disabled={busy || !valid} className={btn + " border-indigo-800 bg-indigo-800 text-white hover:bg-indigo-900"}>
        Enviar
      </button>
      {presets.map((p) => (
        <button key={p} type="button" disabled={busy} onClick={() => submit(p)} className={btn + " border-slate-400 bg-white font-mono text-slate-800 hover:bg-slate-100"}>
          {String(p).replace(".", ",")}
        </button>
      ))}
      <UnsureButton q={q} onSkip={onSkip} busy={busy} />
    </form>
  );
}

const WINDOW_S = 15;

/** Tap-Timer real: un tap por respiración durante 15 s → rpm = taps × 4. */
function TapTimer({ q, onAnswer, onSkip, busy }: { q: QuestionSpec } & AnswerHandlers) {
  const [taps, setTaps] = useState<number[]>([]);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [manual, setManual] = useState("");
  const raf = useRef<number | null>(null);
  const elapsed = startedAt === null ? 0 : Math.min(WINDOW_S, (now - startedAt) / 1000);
  const running = startedAt !== null && elapsed < WINDOW_S;
  const done = startedAt !== null && elapsed >= WINDOW_S;
  const rpm = Math.round((taps.length * 60) / WINDOW_S);

  useEffect(() => {
    if (!running) return;
    const tick = () => {
      setNow(performance.now());
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => {
      if (raf.current !== null) cancelAnimationFrame(raf.current);
    };
  }, [running]);

  const tap = () => {
    const t = performance.now();
    if (startedAt === null) {
      setStartedAt(t);
      setNow(t);
      setTaps([0]);
      return;
    }
    if ((t - startedAt) / 1000 < WINDOW_S) setTaps((xs) => [...xs, Math.round(t - startedAt)]);
  };
  // Mismo criterio que el server (extractor.ts): con menos de 3 taps la medición es dudosa (0,5 → confirmación).
  const submit = (value: number, quote: string, wire?: TurnInputRequest) =>
    onAnswer([{ slot: q.slot, value, confidence: wire && taps.length < 3 ? 0.5 : 0.95, quote, source: "measured_widget" }], "Frecuencia respiratoria: " + value + " rpm", wire);
  const manualN = Number(manual);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy || done}
          onClick={tap}
          className="h-20 w-40 rounded-2xl border-4 border-indigo-800 bg-indigo-50 text-lg font-bold text-indigo-950 active:scale-95 disabled:opacity-50"
          aria-label="Tap: tocá una vez por cada respiración"
        >
          {startedAt === null ? "▶ Tap para empezar" : running ? "Tap · " + taps.length : "Listo"}
        </button>
        <div className="flex flex-col text-sm" aria-live="polite">
          <span className="font-mono text-2xl font-bold text-slate-900">{rpm} rpm</span>
          <span className="text-slate-600">
            {taps.length} taps en {elapsed.toFixed(1)} / {WINDOW_S} s
          </span>
          <span className="mt-1 h-1.5 w-40 overflow-hidden rounded bg-slate-200">
            <span className="block h-full bg-indigo-700" style={{ width: (elapsed / WINDOW_S) * 100 + "%" }} />
          </span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy || !done} onClick={() =>
            // Online: viajan los taps y el server recalcula las rpm (lo que calculó el browser es solo informativo).
            submit(rpm, "medido: " + taps.length + " taps en " + WINDOW_S + " s = " + rpm + " rpm", {
              kind: "tap_counter",
              slot: "respiratory_rate",
              tapTimestampsMs: taps,
              windowSeconds: WINDOW_S,
              reportedRpm: rpm,
            })
          } className={btn + " border-indigo-800 bg-indigo-800 text-white"}>
          Usar {rpm} rpm
        </button>
        <button
          type="button"
          disabled={busy || startedAt === null}
          onClick={() => {
            setStartedAt(null);
            setTaps([]);
          }}
          className={btn + " border-slate-400 bg-white text-slate-800"}
        >
          ↺ Repetir
        </button>
        <label className="flex items-center gap-1 text-sm text-slate-700">
          o escribí
          <input inputMode="numeric" value={manual} onChange={(ev) => setManual(ev.target.value)} className="w-16 rounded-lg border-2 border-slate-400 px-2 py-1 font-mono" aria-label="Frecuencia respiratoria manual en rpm" />
          rpm
        </label>
        <button type="button" disabled={busy || !(manual !== "" && Number.isInteger(manualN) && manualN >= 0 && manualN <= 140)} onClick={() => submit(manualN, "contó " + manualN + " respiraciones por minuto")} className={btn + " border-slate-500 bg-white text-slate-800"}>
          Enviar
        </button>
        <UnsureButton q={q} onSkip={onSkip} busy={busy} />
      </div>
    </div>
  );
}

function Retractions({ q, onAnswer, onSkip, busy }: { q: QuestionSpec } & AnswerHandlers) {
  return (
    <div className="flex flex-col gap-2">
      <div className="grid gap-2 sm:grid-cols-3">
        {RETRACTION_EXAMPLES.map((ex) => (
          <button
            key={ex.id}
            type="button"
            disabled={busy}
            onClick={() => onAnswer([{ slot: q.slot, value: ex.present, confidence: 0.95, quote: "medido: eligió «" + ex.label + "»", source: "measured_widget" }], "Tiraje: " + ex.label)}
            className={
              "flex flex-col items-start gap-1 rounded-xl border-2 p-2 text-left text-sm font-semibold " +
              (ex.present ? "border-orange-700 bg-orange-50 text-orange-950 hover:bg-orange-100" : "border-blue-800 bg-blue-50 text-blue-950 hover:bg-blue-100")
            }
          >
            <span aria-hidden="true" className="text-lg">
              {ex.present ? "▼ ⚠" : "▽ ✓"}
            </span>
            {ex.label}
          </button>
        ))}
      </div>
      <div>
        <UnsureButton q={q} onSkip={onSkip} busy={busy} />
      </div>
    </div>
  );
}

const STATE_LABEL: Record<QuestionSpec["state"], string> = {
  decisive: "◎ Decisiva",
  conditional: "◐ Condicional",
  required_missing: "! Obligatoria",
};

/** Tarjeta «Próxima pregunta»: renderiza un QuestionSpec con controles rápidos (fallback hasta integrar la librería de Fede). */
export function QuestionCard({ q, ...h }: { q: QuestionSpec } & AnswerHandlers) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} data-question-card="" className="flex flex-col gap-3 rounded-xl border-2 border-indigo-800 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="text-xs font-bold uppercase tracking-wide text-indigo-900">
          Próxima pregunta · {q.label}
        </h3>
        <span className="rounded-full border border-indigo-800 bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-950">{STATE_LABEL[q.state]}</span>
      </div>
      <p className="text-lg font-semibold text-slate-900">{q.prompt}</p>
      {q.control === "yes_no_unsure" && <YesNo key={q.slot} q={q} {...h} />}
      {q.control === "temperature" && <NumberInput key={q.slot} q={q} {...h} presets={[37.5, 38.2, 39]} min={32} max={44} />}
      {q.control === "number" && <NumberInput key={q.slot} q={q} {...h} presets={q.slot === "hours_without_urine" ? [4, 9] : [12]} min={0} max={216} />}
      {q.control === "respiratory_rate_timer" && <TapTimer key={q.slot} q={q} {...h} />}
      {q.control === "retractions_selector" && <Retractions key={q.slot} q={q} {...h} />}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-sm">
        <p className="font-semibold text-slate-900">
          <span aria-hidden="true">⚑ </span>Por qué esta pregunta: {q.ifAdverse}
        </p>
        <p className="text-slate-700">{q.why}</p>
        <p className="mt-1 break-all font-mono text-[11px] text-slate-500">
          QuestionSpec · slot={q.slot} · widgetHint={q.widgetHint}
          {q.ruleIds.length > 0 ? " · reglas=" + q.ruleIds.join(",") : ""}
        </p>
      </div>
    </section>
  );
}
