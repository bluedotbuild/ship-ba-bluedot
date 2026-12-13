import { useState } from "react";
import { MAX_AGE_MONTHS, type CustomScenarioInput } from "../../fixtures/customScenario";
import { es } from "../../i18n/es-AR";

type Props = { value: CustomScenarioInput; onChange: (v: CustomScenarioInput) => void; error: string | null };

const t = es.customScenario;
type Vaccines = NonNullable<CustomScenarioInput["vaccines"]>;
const VACCINE_ORDER: readonly Vaccines[] = ["unknown", "up_to_date", "incomplete"];

/** Formulario del escenario propio. Todo queda en memoria; no se guarda en ningún lado. */
export function CustomScenarioForm({ value, onChange, error }: Props) {
  const [showSim, setShowSim] = useState(false);
  const set = (patch: Partial<CustomScenarioInput>) => onChange({ ...value, ...patch });
  const ageUnknown = value.age_months === "unknown";
  const ageNum = typeof value.age_months === "number" ? value.age_months : 0;

  return (
    <div className="mt-4 grid gap-4 rounded-xl border-2 border-brand/40 bg-white p-5">
      <p className="rounded-lg bg-warn-tint px-3 py-2 text-xs font-medium text-[#7a4f0e]">{t.privacy}</p>

      <label className="block">
        <span className="text-sm font-semibold text-ink">{t.titleLabel}</span>
        <input
          className="field mt-1.5"
          maxLength={80}
          value={value.title ?? ""}
          placeholder={t.titlePlaceholder}
          onChange={(e) => set({ title: e.target.value })}
        />
      </label>

      <label className="block">
        <span className="text-sm font-semibold text-ink">{t.narrativeLabel}</span>
        <textarea
          className="field mt-1.5 min-h-28 leading-relaxed"
          maxLength={2000}
          value={value.narrative}
          placeholder={t.narrativePlaceholder}
          data-testid="custom-narrative"
          onChange={(e) => set({ narrative: e.target.value })}
        />
      </label>

      <div className="grid gap-4 md:grid-cols-3">
        <div>
          <span className="text-sm font-semibold text-ink">{t.ageLabel}</span>
          <div className="mt-1.5 flex items-center gap-2">
            <input
              type="number"
              min={0}
              max={MAX_AGE_MONTHS}
              disabled={ageUnknown}
              value={ageUnknown ? "" : ageNum}
              data-testid="custom-age"
              onChange={(e) => set({ age_months: Math.max(0, Math.min(MAX_AGE_MONTHS, Math.round(Number(e.target.value) || 0))) })}
              className="field w-24! text-center tabular-nums disabled:opacity-50"
            />
            <label className="flex items-center gap-1.5 text-xs text-ink-soft">
              <input type="checkbox" checked={ageUnknown} onChange={(e) => set({ age_months: e.target.checked ? "unknown" : 12 })} />
              {t.ageUnknown}
            </label>
          </div>
          {!ageUnknown && <span className="mt-1 block text-xs text-ink-mute">{t.ageHint(ageNum)}</span>}
        </div>

        <label className="block">
          <span className="block text-sm font-semibold text-ink">{t.weightLabel}</span>
          <input
            type="number"
            min={0}
            step="0.1"
            className="field mt-1.5 w-28! tabular-nums"
            value={typeof value.weight_kg === "number" ? value.weight_kg : ""}
            onChange={(e) => {
              const n = Number(e.target.value);
              set({ weight_kg: e.target.value === "" || !(n > 0) ? "unknown" : n });
            }}
          />
        </label>

        <div>
          <span className="text-sm font-semibold text-ink">{t.vaccinesLabel}</span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {VACCINE_ORDER.map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={(value.vaccines ?? "unknown") === v}
                onClick={() => set({ vaccines: v })}
                className={`rounded-full border px-3 py-1 text-xs font-medium ${
                  (value.vaccines ?? "unknown") === v ? "border-brand bg-brand text-white" : "border-line bg-white text-ink-soft"
                }`}
              >
                {t.vaccines[v]}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="block">
          <span className="text-sm font-semibold text-ink">{t.medsLabel}</span>
          <input className="field mt-1.5" maxLength={200} value={value.chronic_meds ?? ""} onChange={(e) => set({ chronic_meds: e.target.value })} />
        </label>
        <label className="block">
          <span className="text-sm font-semibold text-ink">{t.hospLabel}</span>
          <input
            className="field mt-1.5"
            maxLength={200}
            value={value.hospitalizations ?? ""}
            onChange={(e) => set({ hospitalizations: e.target.value })}
          />
        </label>
      </div>

      <div className="rounded-lg border border-line-soft">
        <button
          type="button"
          className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-ink"
          aria-expanded={showSim}
          onClick={() => setShowSim((s) => !s)}
        >
          {t.simulatedTitle}
          <span aria-hidden>{showSim ? "−" : "+"}</span>
        </button>
        {showSim && (
          <div className="grid gap-3 border-t border-line-soft px-4 py-4">
            <p className="text-xs text-ink-mute">{t.simulatedHint}</p>
            <label className="block">
              <span className="text-sm font-semibold text-ink">{t.knowsLabel}</span>
              <textarea
                className="field mt-1.5 min-h-20"
                maxLength={2000}
                value={value.knows ?? ""}
                placeholder={t.knowsPlaceholder}
                onChange={(e) => set({ knows: e.target.value })}
              />
            </label>
            <label className="block">
              <span className="text-sm font-semibold text-ink">{t.doesNotKnowLabel}</span>
              <textarea
                className="field mt-1.5 min-h-16"
                maxLength={2000}
                value={value.does_not_know ?? ""}
                placeholder={t.doesNotKnowPlaceholder}
                onChange={(e) => set({ does_not_know: e.target.value })}
              />
            </label>
          </div>
        )}
      </div>

      {error && <p className="text-sm font-medium text-alert">{error}</p>}
    </div>
  );
}
