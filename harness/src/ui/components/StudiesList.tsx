import type { PanelOutput } from "../../core/types";
import { es } from "../../i18n/es-AR";
import { roleMeta } from "../roles";

/** Estudios que haría un profesional + signo observable que se les acerca. Nunca va en la columna del cuidador. */
export function StudiesList({ studies, showProxy = true }: { studies: PanelOutput["studies"]; showProxy?: boolean }) {
  const accent = roleMeta("studies").accent;
  return (
    <div className="space-y-2">
      <p
        className="inline-block rounded-md border border-dashed px-2 py-0.5 text-[11px] font-semibold"
        style={{ borderColor: `${accent}88`, color: accent }}
      >
        {es.panel.studiesClinicianOnly}
      </p>
      {studies.suggestions.length === 0 ? (
        <p className="text-xs text-ink-mute italic">{es.panel.studiesNone}</p>
      ) : (
        <ul className="space-y-1.5">
          {studies.suggestions.map((s, i) => (
            <li key={`${s.study}-${i}`} className="rounded-lg bg-white px-3 py-2 text-[13px] ring-1 ring-line-soft">
              <p className="font-semibold text-ink">{s.study}</p>
              <p className="mt-0.5 text-xs text-ink-soft">
                <span className="font-semibold text-ink">{es.panel.studiesTarget}: </span>
                {s.target_hypothesis}
              </p>
              <p className="mt-0.5 text-xs text-ink-soft">
                <span className="font-semibold text-ink">{es.panel.studiesImpact}: </span>
                {s.expected_impact}
              </p>
            </li>
          ))}
        </ul>
      )}
      {showProxy && (
        <p className="text-xs text-ink-soft">
          <span className="font-semibold text-ink">{es.panel.studiesProxy}: </span>
          {studies.caregiver_proxy.trim() ? studies.caregiver_proxy : <span className="italic text-ink-mute">{es.panel.studiesNoProxy}</span>}
        </p>
      )}
    </div>
  );
}
