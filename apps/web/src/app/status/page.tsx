import { API, CONTRACT_VERSION, FACT_SLOT_IDS } from "@upa/contracts";
import { PEDIATRIC_PROTOCOL, protocolSha256 } from "@upa/triage-core";

export const metadata = { title: "Upa · Estado del sistema" };

/** Estado del sistema: siempre ícono + texto (nunca depender solo de color). */
const checks = [
  { label: "Contrato @upa/contracts", detail: `versión ${CONTRACT_VERSION}`, ok: true },
  { label: "Slots del protocolo", detail: `${FACT_SLOT_IDS.length} slots`, ok: true },
  { label: "Backend de casos", detail: "pendiente (PR #3)", ok: false },
  {
    label: "Motor de triage @upa/triage-core",
    detail: `${PEDIATRIC_PROTOCOL.version} · ${PEDIATRIC_PROTOCOL.rules.length} reglas · sha256 ${protocolSha256(PEDIATRIC_PROTOCOL).slice(0, 12)}`,
    ok: true,
  },
] as const;

function StatusBadge({ ok }: { ok: boolean }) {
  return ok ? (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-700 bg-blue-50 px-2.5 py-1 text-sm font-semibold text-blue-900">
      <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.5">
        <path d="M4 10.5l4 4 8-9" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      Listo
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-700 bg-amber-50 px-2.5 py-1 text-sm font-semibold text-amber-900">
      <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.5">
        <circle cx="10" cy="10" r="7" />
        <path d="M10 6v4.5l3 1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      Pendiente
    </span>
  );
}

export default function StatusPage() {
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-8 px-6 py-16">
      <header className="flex flex-col gap-2">
        <p className="text-sm font-semibold uppercase tracking-wide text-slate-600">Ship BA 2026 · Blue Dot Build</p>
        <h1 className="text-4xl font-bold">Upa</h1>
        <p className="text-lg text-slate-700">Traé tu LLM. Upa pone el protocolo, la urgencia y la firma.</p>
      </header>

      <section aria-labelledby="estado" className="flex flex-col gap-3">
        <h2 id="estado" className="text-xl font-semibold">
          Estado del sistema
        </h2>
        <ul className="flex flex-col divide-y divide-slate-200 rounded-xl border border-slate-300 bg-white">
          {checks.map((c) => (
            <li key={c.label} className="flex items-center justify-between gap-4 px-4 py-3">
              <div>
                <p className="font-medium">{c.label}</p>
                <p className="text-sm text-slate-600">{c.detail}</p>
              </div>
              <StatusBadge ok={c.ok} />
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="prototipos" className="flex flex-col gap-3">
        <h2 id="prototipos" className="text-xl font-semibold">
          Prototipos
        </h2>
        <a
          href="/triage"
          className="flex items-center justify-between gap-3 rounded-xl border-2 border-indigo-800 bg-indigo-50 px-4 py-3 text-indigo-950 hover:bg-indigo-100"
        >
          <span className="flex flex-col">
            <span className="text-lg font-bold">Demo Split-Screen de triage →</span>
            <span className="text-sm">Grafo de preguntas y poda en vivo, auditoría SHA-256, firma de Pablo y replay de 200 casos.</span>
          </span>
          <span aria-hidden="true" className="text-2xl">◎</span>
        </a>
        <ul className="flex flex-col divide-y divide-slate-200 rounded-xl border border-slate-300 bg-white">
          <li className="flex flex-col gap-1 px-4 py-3">
            <a className="font-semibold text-blue-800 underline underline-offset-2" href="/ui">
              UI generativa: chat de triage
            </a>
            <p className="text-sm text-slate-600">
              Una pregunta a la vez; la pantalla se arma en vivo con componentes validados.{" "}
              <a className="font-semibold text-blue-800 underline underline-offset-2" href="/ui?galeria">
                Ver la galería de componentes
              </a>
            </p>
          </li>
        </ul>
      </section>

      <p className="text-sm text-slate-700">
        Verificación rápida:{" "}
        <a className="font-semibold text-blue-800 underline underline-offset-2" href={API.health.path}>
          {API.health.path}
        </a>
      </p>
    </main>
  );
}
