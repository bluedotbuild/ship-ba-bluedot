import { DEFAULT_LOOP_CONFIG } from "../../engine/loop";
import { es } from "../../i18n/es-AR";
import { ROLES } from "../roles";
import type { UseCase } from "../useCase";
import { DiagnosisCard } from "./DiagnosisCard";
import { DifferentialChart } from "./DifferentialChart";
import { ReadoutCard } from "./ReadoutCard";
import { RoleToggleList } from "./RoleToggleList";
import { TurnList } from "./TurnList";

/** Vista del panel: internals de la deliberación. Solo para quien presenta la demo. */
export function PanelView({ kase }: { kase: UseCase }) {
  const { snap, setRoles } = kase;
  const turns = snap.turns;
  const engine = snap.setup?.engine;
  const target = snap.setup?.certaintyTarget ?? DEFAULT_LOOP_CONFIG.certaintyTarget;
  const live = snap.phase === "screening" || snap.phase === "thinking" || snap.phase === "asking";

  return (
    <section className="flex h-[calc(100vh-13rem)] min-h-[520px] flex-col gap-4 overflow-y-auto pr-1 pb-24">
      <DiagnosisCard turns={turns} readout={snap.readout} readoutLoading={snap.readoutStatus === "loading"} target={target} />

      <ReadoutCard status={snap.readoutStatus} record={snap.readout} turns={turns} target={target} />

      <div className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-xl text-ink">{es.panel.heading}</h2>
            <p className="text-xs text-ink-mute">{es.panel.subheading}</p>
          </div>
          <div className="flex items-center gap-1.5">
            {engine && (
              <span className="rounded-full bg-ink px-2.5 py-1 text-[11px] font-semibold text-white">{es.engineNames[engine]}</span>
            )}
            <div className="flex -space-x-1">
              {ROLES.map((r) => (
                <span
                  key={r.id}
                  title={r.name}
                  className="grid h-6 w-6 place-items-center rounded-full border-2 border-card text-[10px] font-bold text-white"
                  style={{ background: r.accent }}
                >
                  {r.initial}
                </span>
              ))}
            </div>
          </div>
        </div>

        {live && (
          <div className="mt-4">
            <div className="mb-2 flex items-baseline justify-between">
              <span className="eyebrow">{es.panel.togglesHeading}</span>
              <span className="text-[11px] text-ink-mute">{es.panel.togglesHint}</span>
            </div>
            <RoleToggleList roles={snap.roles} onChange={setRoles} compact />
          </div>
        )}
      </div>

      <div className="card p-5">
        <div className="mb-3 flex items-baseline justify-between">
          <h3 className="font-display text-lg text-ink">{es.panel.chartHeading}</h3>
          <span className="text-[11px] text-ink-mute">{es.panel.chartAxisP} · {es.panel.chartAxisTurn}</span>
        </div>
        <DifferentialChart turns={turns} readout={snap.readout} target={target} />
      </div>

      <TurnList turns={turns} target={target} />
    </section>
  );
}
