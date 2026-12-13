import { useEffect, useState, type ReactNode } from "react";
import type { EngineKind, RoleToggles } from "../../core/types";
import { DEFAULT_LOOP_CONFIG } from "../../engine/loop";
import { SCENARIOS } from "../../fixtures/scenarios";
import { es } from "../../i18n/es-AR";
import type { Health } from "../../engine/remoteEngine";
import type { CaseMode, CaseSetup } from "../useCase";
import { RoleToggleList } from "./RoleToggleList";
import { CustomScenarioForm } from "./CustomScenarioForm";
import { PitchSlides } from "./PitchSlides";
import {
  CUSTOM_SCENARIO_ID,
  CustomScenarioInputSchema,
  buildCustomScenario,
  type CustomScenarioInput,
} from "../../fixtures/customScenario";

const EMPTY_CUSTOM: CustomScenarioInput = { narrative: "", age_months: 12, vaccines: "unknown" };

type Props = { health: Health | null; onStart: (setup: CaseSetup) => void };

const ENGINE_ORDER: readonly EngineKind[] = ["panel", "baseline", "mock"];
const MODE_ORDER: readonly CaseMode[] = ["manual", "simulated"];
const TARGET_MIN_PCT = 50;
const TARGET_MAX_PCT = 99;
const clampTargetPct = (n: number) => Math.max(TARGET_MIN_PCT, Math.min(TARGET_MAX_PCT, Math.round(n)));

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="card p-6">
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h3 className="font-display text-lg text-ink">{title}</h3>
        {hint && <p className="text-xs text-ink-mute">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function Radio({ checked }: { checked: boolean }) {
  return (
    <span
      className={`mt-0.5 grid h-4.5 w-4.5 shrink-0 place-items-center rounded-full border-2 ${checked ? "border-brand" : "border-[#c9cfd3]"}`}
    >
      {checked && <span className="h-2 w-2 rounded-full bg-brand" />}
    </span>
  );
}

export function SetupScreen({ health, onStart }: Props) {
  const llm = health?.llm ?? false;
  const [scenarioId, setScenarioId] = useState<string>(SCENARIOS[0]?.id ?? "");
  const [engine, setEngine] = useState<EngineKind>("mock");
  const [mode, setMode] = useState<CaseMode>("manual");
  const [maxTurns, setMaxTurns] = useState<number>(DEFAULT_LOOP_CONFIG.maxTurns);
  const [roles, setRoles] = useState<RoleToggles>(DEFAULT_LOOP_CONFIG.roles);
  const [targetPct, setTargetPct] = useState<number>(clampTargetPct(DEFAULT_LOOP_CONFIG.certaintyTarget * 100));

  useEffect(() => {
    if (!health) return;
    setEngine(health.llm ? "panel" : "mock");
    setMaxTurns(health.maxTurns);
  }, [health]);

  const [custom, setCustom] = useState<CustomScenarioInput>(EMPTY_CUSTOM);
  const [customTouched, setCustomTouched] = useState(false);
  const isCustom = scenarioId === CUSTOM_SCENARIO_ID;
  const customParsed = CustomScenarioInputSchema.safeParse(custom);
  const customError = customParsed.success ? null : (customParsed.error.issues[0]?.message ?? null);

  const scenario = isCustom
    ? customParsed.success
      ? buildCustomScenario(customParsed.data)
      : undefined
    : SCENARIOS.find((s) => s.id === scenarioId);
  const engineAvailable = (k: EngineKind) => (k === "mock" ? !isCustom : llm);
  const canStart = scenario !== undefined && engineAvailable(engine) && maxTurns >= 1;

  // El Mock no tiene guion para escenarios propios: si estaba elegido, pasamos al Panel.
  useEffect(() => {
    if (isCustom && engine === "mock" && llm) setEngine("panel");
  }, [isCustom, engine, llm]);

  const start = () => {
    if (!scenario || !canStart) return;
    onStart({ scenario, engine, mode, maxTurns, roles, llm, certaintyTarget: clampTargetPct(targetPct) / 100 });
  };

  return (
    <div className="rise-in mx-auto max-w-5xl">
      <PitchSlides />
      <div className="mb-6 max-w-3xl">
        <h2 className="font-display text-3xl text-ink">{es.setup.heading}</h2>
        <p className="mt-2 text-[15px] leading-relaxed text-ink-soft">{es.setup.intro}</p>
      </div>

      <div className="grid gap-5">
        <Section title={es.setup.scenarioSection} hint={es.setup.scenarioHint}>
          <div className="grid gap-3 md:grid-cols-3">
            {SCENARIOS.map((s) => {
              const selected = s.id === scenarioId;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setScenarioId(s.id)}
                  aria-pressed={selected}
                  className={`flex flex-col gap-2 rounded-xl border-2 p-4 text-left transition-all ${
                    selected ? "border-brand bg-brand-tint/60 shadow-sm" : "border-line bg-white hover:border-brand/50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold leading-snug text-ink">{s.title}</span>
                    <Radio checked={selected} />
                  </div>
                  <span className="eyebrow">{es.setup.profileAge(s.profile.age_months)}</span>
                  <p className="font-display text-[15px] leading-relaxed text-ink-soft italic">“{s.narrative}”</p>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => setScenarioId(CUSTOM_SCENARIO_ID)}
            aria-pressed={isCustom}
            data-testid="custom-scenario-card"
            className={`mt-3 flex w-full items-start justify-between gap-3 rounded-xl border-2 border-dashed p-4 text-left transition-all ${
              isCustom ? "border-brand bg-brand-tint/60" : "border-line bg-white hover:border-brand/50"
            }`}
          >
            <span>
              <span className="block font-semibold text-ink">✎ {es.customScenario.cardTitle}</span>
              <span className="block text-sm text-ink-soft">{es.customScenario.cardHint}</span>
            </span>
            <Radio checked={isCustom} />
          </button>
          {isCustom && (
            <div onBlur={() => setCustomTouched(true)}>
              <CustomScenarioForm value={custom} onChange={setCustom} error={customTouched ? customError : null} />
              {!llm && <p className="mt-2 text-sm font-medium text-warn">{es.customScenario.needsLlm}</p>}
            </div>
          )}
        </Section>

        <div className="grid gap-5 lg:grid-cols-2">
          <Section title={es.setup.engineSection}>
            <div
              className={`mb-3 flex items-center gap-2 rounded-lg px-3 py-2 text-xs ${
                health === null ? "bg-line-soft text-ink-mute" : llm ? "bg-ok-tint text-ok" : "bg-warn-tint text-[#7a4f0e]"
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${health === null ? "bg-ink-mute" : llm ? "bg-ok" : "bg-warn"}`} />
              {health === null ? es.setup.healthChecking : llm ? es.setup.healthOk(health.model) : es.setup.healthOff}
            </div>
            <div className="grid gap-2">
              {ENGINE_ORDER.map((k) => {
                const available = engineAvailable(k);
                const selected = engine === k;
                return (
                  <button
                    key={k}
                    type="button"
                    disabled={!available}
                    onClick={() => setEngine(k)}
                    aria-pressed={selected}
                    className={`flex gap-3 rounded-xl border-2 p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
                      selected ? "border-brand bg-brand-tint/60" : "border-line bg-white enabled:hover:border-brand/50"
                    }`}
                  >
                    <Radio checked={selected} />
                    <span>
                      <span className="block font-semibold text-ink">{es.engines[k].label}</span>
                      <span className="block text-sm text-ink-soft">{es.engines[k].description}</span>
                      {!available && (
                        <span className="mt-1 block text-xs font-medium text-warn">
                          {k === "mock" ? es.customScenario.mockDisabled : es.engines.disabledReason}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </Section>

          <Section title={es.setup.modeSection}>
            <div className="grid gap-2">
              {MODE_ORDER.map((m) => {
                const selected = mode === m;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    aria-pressed={selected}
                    className={`flex gap-3 rounded-xl border-2 p-3 text-left transition-colors ${
                      selected ? "border-brand bg-brand-tint/60" : "border-line bg-white hover:border-brand/50"
                    }`}
                  >
                    <Radio checked={selected} />
                    <span>
                      <span className="flex items-center gap-2 font-semibold text-ink">
                        {es.modes[m].label}
                        {m === "manual" && (
                          <span className="rounded-full bg-brand px-2 py-0.5 text-[10px] font-bold tracking-wide text-white uppercase">
                            {es.modes.manual.badge}
                          </span>
                        )}
                      </span>
                      <span className={`block text-sm ${m === "simulated" ? "text-warn" : "text-ink-soft"}`}>{es.modes[m].description}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-5 border-t border-line-soft pt-4">
              <label className="block">
                <span className="text-sm font-semibold text-ink">{es.setup.maxTurns}</span>
                <div className="mt-1.5 flex items-center gap-3">
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={maxTurns}
                    onChange={(e) => setMaxTurns(Math.max(1, Math.min(30, Math.round(Number(e.target.value) || 1))))}
                    className="field w-24! text-center font-semibold tabular-nums"
                  />
                  <span className="text-xs leading-snug text-ink-mute">{es.setup.maxTurnsHint}</span>
                </div>
              </label>
              <label className="mt-4 block">
                <span className="text-sm font-semibold text-ink">{es.setup.certaintyTarget}</span>
                <div className="mt-1.5 flex items-center gap-3">
                  <span className="relative inline-flex items-center">
                    <input
                      type="number"
                      min={TARGET_MIN_PCT}
                      max={TARGET_MAX_PCT}
                      value={targetPct}
                      data-testid="certainty-target"
                      onChange={(e) => setTargetPct(Number(e.target.value) || TARGET_MIN_PCT)}
                      onBlur={() => setTargetPct((v) => clampTargetPct(v))}
                      className="field w-24! pr-7! text-center font-semibold tabular-nums"
                    />
                    <span className="pointer-events-none absolute right-3 text-sm font-semibold text-ink-mute">%</span>
                  </span>
                  <span className="text-xs leading-snug text-ink-mute">{es.setup.certaintyTargetHint}</span>
                </div>
              </label>
            </div>
          </Section>
        </div>

        <Section title={es.setup.rolesHeading} hint={es.setup.rolesHint}>
          <RoleToggleList roles={roles} onChange={setRoles} />
        </Section>

        <div className="flex justify-end">
          <button type="button" className="btn btn-primary px-7! py-3! text-base!" disabled={!canStart} onClick={start}>
            {es.setup.start}
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}
