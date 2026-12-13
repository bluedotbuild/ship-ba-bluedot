import type { TurnRecord } from "../../engine/loop";
import { es } from "../../i18n/es-AR";
import { previousDifferential } from "../diagnosis";
import { TurnCard } from "./TurnCard";

/** Lista de turnos del panel (el más reciente arriba), cada uno con el delta vs. el turno anterior. */
export function TurnList({ turns, openLatest = true, target }: { turns: readonly TurnRecord[]; openLatest?: boolean; target: number }) {
  return (
    <div>
      <h3 className="eyebrow mb-2 px-1">{es.panel.turnsHeading}</h3>
      {turns.length === 0 ? (
        <div className="card px-5 py-6 text-center text-sm text-ink-mute">{es.panel.turnsEmpty}</div>
      ) : (
        <div className="space-y-3">
          {turns
            .map((t, i) => ({ t, prev: previousDifferential(turns, i) }))
            .reverse()
            .map(({ t, prev }, i) => (
              <TurnCard key={t.turn} record={t} prev={prev} open={openLatest && i === 0} target={target} />
            ))}
        </div>
      )}
    </div>
  );
}
