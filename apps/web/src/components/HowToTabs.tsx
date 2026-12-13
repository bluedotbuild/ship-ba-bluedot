"use client";

import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { AgentPromptButton } from "./AgentPromptButton";

type TabId = "jurados" | "agentes";
const TABS: readonly { id: TabId; label: string; icon: string }[] = [
  { id: "jurados", label: "Para jurados", icon: "🧑‍⚖️" },
  { id: "agentes", label: "Para agentes", icon: "🤖" },
];

/** «Cómo probarlo»: pestañas accesibles (flechas, Home/End). La activa se marca con subrayado + ícono ●, no solo con color. */
export function HowToTabs({ juries }: { juries: ReactNode }) {
  const [tab, setTab] = useState<TabId>("jurados");
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (ev: KeyboardEvent<HTMLButtonElement>, i: number) => {
    let next = -1;
    if (ev.key === "ArrowRight") next = (i + 1) % TABS.length;
    else if (ev.key === "ArrowLeft") next = (i - 1 + TABS.length) % TABS.length;
    else if (ev.key === "Home") next = 0;
    else if (ev.key === "End") next = TABS.length - 1;
    if (next < 0) return;
    ev.preventDefault();
    setTab(TABS[next]!.id);
    refs.current[next]?.focus();
  };
  return (
    <div className="flex flex-col gap-4">
      <div
        role="tablist"
        aria-label="Cómo probarlo"
        className="flex flex-wrap gap-1 border-b border-line"
      >
        {TABS.map((t, i) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={"tab-probar-" + t.id}
              aria-selected={active}
              aria-controls={"panel-probar-" + t.id}
              tabIndex={active ? 0 : -1}
              onClick={() => setTab(t.id)}
              onKeyDown={(ev) => onKey(ev, i)}
              className={
                "-mb-px min-h-11 border-b-4 px-4 py-2 text-sm font-semibold " +
                (active
                  ? "border-brand text-ink underline decoration-2 underline-offset-4"
                  : "border-transparent text-ink-mute hover:text-ink")
              }
            >
              <span aria-hidden="true">{active ? "● " : "○ "}</span>
              <span aria-hidden="true">{t.icon} </span>
              {t.label}
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id="panel-probar-jurados"
        aria-labelledby="tab-probar-jurados"
        hidden={tab !== "jurados"}
      >
        {juries}
      </div>
      <div
        role="tabpanel"
        id="panel-probar-agentes"
        aria-labelledby="tab-probar-agentes"
        hidden={tab !== "agentes"}
      >
        <p className="mb-3 text-ink-soft">
          Copiá este prompt y pegalo en tu agente con navegador (Claude, Codex,
          Cursor, etc.): prueba las tres rutas y te devuelve una tabla con lo
          que encontró.
        </p>
        <AgentPromptButton />
      </div>
    </div>
  );
}
