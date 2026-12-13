import type { RoleToggles } from "../../core/types";
import { es } from "../../i18n/es-AR";
import { TOGGLEABLE_ROLES } from "../roles";

type Props = { roles: RoleToggles; onChange: (roles: RoleToggles) => void; compact?: boolean };

export function RoleToggleList({ roles, onChange, compact = false }: Props) {
  return (
    <div className={`grid gap-2 ${compact ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"}`}>
      {TOGGLEABLE_ROLES.map((r) => {
        const on = roles[r.toggle];
        return (
          <button
            key={r.id}
            type="button"
            role="switch"
            aria-checked={on}
            onClick={() => onChange({ ...roles, [r.toggle]: !on })}
            className="flex items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors"
            style={{
              borderColor: on ? r.accent : "var(--color-line)",
              background: on ? r.tint : "white",
            }}
          >
            <span
              className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
              style={{ background: on ? r.accent : "#cfd5d9" }}
            >
              <span
                className="absolute h-4 w-4 rounded-full bg-white shadow transition-transform"
                style={{ transform: on ? "translateX(18px)" : "translateX(2px)" }}
              />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold" style={{ color: on ? r.accent : "var(--color-ink-mute)" }}>
                {compact ? r.short : r.name}
              </span>
              {!compact && <span className="block truncate text-xs text-ink-mute">{r.blurb}</span>}
              {compact && <span className="block text-[11px] text-ink-mute">{on ? es.roles.on : es.roles.off}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
