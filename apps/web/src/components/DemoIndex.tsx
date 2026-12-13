import { headers } from "next/headers";
import Link from "next/link";

/** /harness: si todavía no responde 200 en este dominio, la tarjeta dice «Próximamente» (sin link roto). */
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

type Card = { id: string; step: string; title: string; icon: string; what: string; how: readonly string[]; href: string | null; cta: string; final?: boolean };

export async function DemoIndex() {
  const harness = await harnessLive();
  const cards: readonly Card[] = [
    {
      id: "graph",
      step: "Forma 1 · preguntas fijas",
      title: "Graph",
      icon: "🌳",
      what: "Sigue un árbol de preguntas fijo definido por el protocolo.",
      how: [
        "Árbol de decisión del protocolo pediátrico: las mismas preguntas en el mismo orden para todos los casos.",
        "Reglas determinísticas de urgencia: si un dato cruza un umbral, corta y deriva.",
        "Ves el árbol como grafo y qué ramas se podan con cada respuesta.",
      ],
      href: "/graph",
      cta: "Entrar a Graph",
    },
    {
      id: "jev",
      step: "Forma 2 · ganancia de información",
      title: "Jev",
      icon: "🧠",
      what: "Elige cada pregunta en vivo según cuánto reduce la incertidumbre y decide cuándo pasarle el caso al LLM.",
      how: [
        "Política determinística: elige la pregunta con mayor ganancia de información esperada (bits) sobre P(respuesta | diagnóstico), con probabilidades previas por edad.",
        "Actualiza la probabilidad de cada diagnóstico (bayesiana) con cada respuesta.",
        "Corta por urgencia, ganancia < 0,1 bits, diagnóstico principal ≥ 85 % o tope de preguntas; recién ahí el LLM arma el top 3.",
        "Pantalla dividida: lo que ve la familia y lo que ve el médico.",
      ],
      href: "/jev",
      cta: "Entrar a Jev",
    },
    {
      id: "harness",
      step: "Forma 3 · el LLM elige",
      title: "Harness",
      icon: "🧩",
      what: "Un LLM elige las preguntas, con una capa de seguridad que no depende del modelo.",
      how: [
        "Chequeo inicial determinístico de seguridad (aspecto general, trabajo respiratorio y color): cualquier respuesta de alarma es emergencia sin consultar al modelo.",
        "Después, un LLM actúa como panel de cinco roles (hipótesis, selector de preguntas, abogado del diablo, carga para el cuidador y checklist) y en cada turno propone la próxima pregunta.",
        "Un validador revisa cada pregunta; reglas de corte y un resumen para el clínico al final.",
      ],
      href: harness ? "/harness" : null,
      cta: harness ? "Entrar a Harness" : "Próximamente",
      final: true,
    },
  ];
  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-10 sm:px-6 sm:py-14">
      <header className="flex flex-col gap-3">
        <p className="eyebrow">Ship BA 2026 · Upa · Blue Dot Build</p>
        <h1 className="font-display text-3xl leading-tight text-ink sm:text-5xl">Traé tu LLM. Upa pone el protocolo, la urgencia y la firma.</h1>
        <p className="max-w-3xl text-lg text-ink-soft">El harness clínico para healthtechs: tres formas de elegir las preguntas sobre el mismo protocolo, veto de urgencias y firma del pediatra.</p>
        <p className="max-w-3xl text-ink-soft">
          Probamos tres formas de elegir las preguntas y las benchmarqueamos: <b>Graph</b> (preguntas fijas del árbol), <b>Jev</b> (elige dinámicamente por ganancia de información) y <b>Harness</b> (el LLM elige las preguntas), la entrega final.
        </p>
      </header>
      <ul className="grid gap-4 lg:grid-cols-3" aria-label="Tres formas de elegir las preguntas">
        {cards.map((c) => (
          <li key={c.id} className={"card flex min-w-0 flex-col gap-3 p-5 " + (c.final ? "border-2 border-brand ring-4 ring-brand-tint" : "")}>
            <p className="eyebrow">
              {c.final && <span className="mr-1 rounded-full bg-brand px-2 py-0.5 text-white">★ Entrega final</span>}
              {c.step}
            </p>
            <h2 className="font-display text-2xl text-ink">
              <span aria-hidden="true">{c.icon} </span>
              {c.title}
            </h2>
            <p className="font-semibold text-ink">{c.what}</p>
            <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-ink-soft">
              {c.how.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
            <div className="mt-auto pt-2">
              {c.href ? (
                <Link href={c.href} className={"btn " + (c.final ? "btn-primary" : "btn-ghost")}>
                  {c.cta} <span aria-hidden="true">→</span>
                </Link>
              ) : (
                <span aria-disabled="true" className="btn btn-ghost cursor-not-allowed border-dashed text-ink-mute">
                  <span aria-hidden="true">⏳</span> {c.cta}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
      <section id="benchmark" aria-labelledby="benchmark-title" className="card flex flex-col gap-2 p-5">
        <p className="eyebrow">Benchmark</p>
        <h2 id="benchmark-title" className="font-display text-2xl text-ink">Graph vs Jev vs Harness</h2>
        <p className="text-ink-soft">
          <span aria-hidden="true">⏳ </span>Resultados en curso: los números se publican acá cuando terminen las corridas.
        </p>
      </section>
      <footer className="flex flex-col gap-1 border-t border-line pt-4 text-sm text-ink-mute sm:flex-row sm:flex-wrap sm:gap-4">
        <span>Casos sintéticos. No reemplaza la consulta con un profesional.</span>
        <a className="underline hover:text-brand-deep" href="/llms.txt">llms.txt · índice para agentes</a>
        <a className="underline hover:text-brand-deep" href="/status">Estado del sistema</a>
      </footer>
    </main>
  );
}
