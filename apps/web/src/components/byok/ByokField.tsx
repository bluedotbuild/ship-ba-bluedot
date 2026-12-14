"use client";

import { useEffect, useState } from "react";
import { byokProviderLabel, getByokKey, installByokFetch, onByokChange, setByokKey } from "./byok-client";

/**
 * Campo BYOK + indicador de modo (ícono + texto, nunca solo color):
 * "⚙ Modo simulado (sin key)" o "🔑 LLM real con tu key (AI Gateway / Anthropic)".
 */
export function ByokField() {
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    installByokFetch();
    const sync = () => setSaved(getByokKey());
    sync();
    setReady(true);
    return onByokChange(sync);
  }, []);

  const real = ready && !!saved;
  return (
    <section aria-labelledby="byok-title" className="flex flex-col gap-2 rounded-xl border-2 border-slate-500 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="byok-title" className="text-sm font-bold text-slate-900">🔑 Traé tu propia key (opcional)</h2>
        <p role="status" className="w-fit rounded-full border-2 border-slate-700 bg-slate-50 px-3 py-0.5 text-sm font-semibold text-slate-900">
          {real ? "🔑 LLM real con tu key (" + byokProviderLabel(saved!) + ")" : "⚙ Modo simulado (sin key)"}
        </p>
      </div>
      <p className="text-xs text-slate-700">
        Pegá una key de Vercel AI Gateway o de Anthropic (empieza con <code>sk-ant-</code>). Queda solo en tu navegador (sessionStorage, se borra al cerrar la pestaña),
        viaja en un header a este sitio y de ahí solo al proveedor. El servidor no la guarda ni la escribe en logs. Sin key, todo corre en modo simulado.
      </p>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (draft.trim().length >= 16) {
            setByokKey(draft);
            setDraft("");
          }
        }}
      >
        <label htmlFor="byok-key" className="sr-only">Tu key de AI Gateway o Anthropic</label>
        <input
          id="byok-key"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={draft}
          onChange={(ev) => setDraft(ev.target.value)}
          placeholder={real ? "Key guardada en esta pestaña" : "Pegá tu key"}
          className="min-w-0 flex-1 rounded-lg border-2 border-slate-400 px-2 py-1 text-sm"
        />
        <button type="submit" disabled={draft.trim().length < 16} className="rounded-lg border-2 border-slate-700 px-3 py-1 text-sm font-semibold text-slate-900 disabled:opacity-50">
          Usar mi key
        </button>
        {real && (
          <button type="button" onClick={() => setByokKey(null)} className="rounded-lg border-2 border-slate-500 px-3 py-1 text-sm font-semibold text-slate-900">
            ✕ Borrar mi key
          </button>
        )}
      </form>
    </section>
  );
}
