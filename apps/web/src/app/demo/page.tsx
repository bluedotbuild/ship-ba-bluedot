import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Upa · Demos de triage pediátrico — Ship BA 2026",
  description: "Tres formas de elegir las preguntas: Graph (árbol del protocolo), Jev (ganancia de información) y Harness (LLMs).",
};

export const dynamic = "force-dynamic";

/** /harness lo sube Fede: hasta que responda 200 en este mismo dominio, la tarjeta dice «Próximamente» (sin link roto). */
async function harnessLive(): Promise<boolean> {
  try {
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host");
    if (!host) return false;
    const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
    const res = await fetch(proto + "://" + host + "/harness", { method: "HEAD", cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(2500) });
    return res.status === 200;
  } catch {
    return false;
  }
}

type Card = { id: string; title: string; icon: string; lines: readonly string[]; href: string | null; cta: string };

export default async function DemoIndex() {
  const harness = await harnessLive();
  const cards: readonly Card[] = [
    {
      id: "graph",
      title: "Graph",
      icon: "🕸",
      lines: [
        "La primera versión: las preguntas ya están determinadas por el árbol del protocolo pediátrico.",
        "Ves el árbol como grafo y cómo se activan o se podan las ramas con cada respuesta.",
      ],
      href: "/graph",
      cta: "Entrar a Graph →",
    },
    {
      id: "jev",
      title: "Jev",
      icon: "🧠",
      lines: [
        "Jev elige cada pregunta dinámicamente por ganancia de información y decide cuándo cortar y pasarle el caso al LLM.",
        "Pantalla dividida: a la izquierda lo que ve la familia, a la derecha lo que ve el médico.",
      ],
      href: "/jev",
      cta: "Entrar a Jev →",
    },
    {
      id: "harness",
      title: "Harness",
      icon: "🧩",
      lines: ["La versión de Fede: usa LLMs para seleccionar las preguntas."],
      href: harness ? "/harness" : null,
      cta: harness ? "Entrar a Harness →" : "Próximamente",
    },
  ];
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-2">
        <p className="text-sm font-semibold uppercase tracking-wide text-slate-600">Ship BA 2026 · Blue Dot Build</p>
        <h1 className="text-3xl font-bold text-slate-950 sm:text-4xl">Traé tu LLM. Upa pone el protocolo, la urgencia y la firma.</h1>
        <p className="text-lg text-slate-700">El harness clínico para healthtechs: tres formas de elegir las preguntas sobre el mismo protocolo, veto de urgencias y firma del pediatra.</p>
        <p className="text-sm text-slate-600">Elegí una para entrar. Casos sintéticos: no reemplaza la consulta con un profesional.</p>
      </header>
      <ul className="grid gap-4 md:grid-cols-3" aria-label="Demos disponibles">
        {cards.map((c) => (
          <li key={c.id} className="flex flex-col gap-3 rounded-2xl border-2 border-slate-300 bg-white p-5 shadow-sm">
            <h2 className="text-xl font-bold text-slate-950">
              <span aria-hidden="true">{c.icon} </span>
              {c.title}
            </h2>
            {c.lines.map((l) => (
              <p key={l} className="text-slate-700">{l}</p>
            ))}
            <div className="mt-auto pt-2">
              {c.href ? (
                <Link href={c.href} className="inline-flex min-h-11 items-center rounded-xl border-2 border-indigo-900 bg-indigo-800 px-4 font-bold text-white hover:bg-indigo-900">
                  {c.cta}
                </Link>
              ) : (
                <span aria-disabled="true" className="inline-flex min-h-11 items-center rounded-xl border-2 border-dashed border-slate-400 px-4 font-bold text-slate-600">
                  <span aria-hidden="true">⏳ </span>
                  {c.cta}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </main>
  );
}
