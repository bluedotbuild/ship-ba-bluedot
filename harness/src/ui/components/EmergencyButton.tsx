import { es } from "../../i18n/es-AR";

export function EmergencyButton({ onClick }: { onClick: () => void }) {
  return (
    <div className="fixed right-6 bottom-6 z-50 flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={onClick}
        className="emergency-ring flex items-center gap-2.5 rounded-full bg-alert px-6 py-3.5 text-base font-bold text-white shadow-xl transition-colors hover:bg-alert-deep"
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
          <path d="M12 8v5M12 16.5v.5" />
          <path d="M10.3 3.9 2.6 17.2A2 2 0 0 0 4.3 20h15.4a2 2 0 0 0 1.7-2.8L13.7 3.9a2 2 0 0 0-3.4 0Z" />
        </svg>
        {es.emergencyButton.label}
      </button>
      <span className="rounded-md bg-white/85 px-2 py-0.5 text-xs text-ink-mute shadow-sm">{es.emergencyButton.hint}</span>
    </div>
  );
}
