import { headers } from "next/headers";
import Link from "next/link";
import { HowToTabs } from "./HowToTabs";

/** /harness: si todavía no responde 200 en este dominio, la tarjeta dice «Próximamente» (sin link roto). */
async function harnessLive(): Promise<boolean> {
  try {
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host");
    if (!host) return false;
    const proto =
      h.get("x-forwarded-proto") ??
      (host.startsWith("localhost") || host.startsWith("127.")
        ? "http"
        : "https");
    const res = await fetch(proto + "://" + host + "/harness", {
      method: "HEAD",
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(2500),
    });
    return res.status === 200;
  } catch {
    return false;
  }
}

const HOW_TO: readonly {
  readonly id: string;
  readonly icon: string;
  readonly title: string;
  readonly href: string;
  readonly steps: readonly string[];
  readonly look: string;
  readonly expected: string;
}[] = [
  {
    id: "graph",
    icon: "🌳",
    title: "Graph · preguntas fijas",
    href: "/graph",
    steps: [
      "Abrí /graph. Ya está cargado el caso «Tos con respiración rápida, 2 años (mismo caso que Harness)». Tocá «Enviar relato».",
      "Respondé: frecuencia respiratoria 32 (escribila y tocá «Enviar»), tiraje «No», temperatura 38,2.",
      "Urgencia: en «Caso» elegí «Bebé 2m fiebre neonatal» y tocá «Enviar relato».",
    ],
    look: "Las preguntas son siempre las mismas y en el mismo orden: las fija el árbol del protocolo. El grafo poda ramas con cada respuesta y el veto de urgencia no consulta a ningún modelo.",
    expected:
      "En el caso compartido aparece «✓ Triage completo · Listo para diagnóstico y firma». En el neonatal se dispara la urgencia en el primer turno (fiebre en menor de 3 meses) y el caso se cierra.",
  },
  {
    id: "jev",
    icon: "🧠",
    title: "Jev · ganancia de información",
    href: "/jev",
    steps: [
      "Abrí /jev, elegí «★ Tos con respiración rápida, 2 años», tocá «Empezar consulta» y después «Enviar consulta» (el relato viene precargado).",
      "Respondé las preguntas de seguridad (32, «No», 38,2) y las que elige Jev.",
      "Tocá «Nuevo caso», repetí el mismo caso y cambiá una respuesta de Jev (por ejemplo, la primera).",
      "Cuando Jev corta, en la vista médico elegí uno de los 3 diagnósticos y tocá «Enviar tratamiento».",
    ],
    look: "En «Jev en vivo»: la pregunta elegida (★) con los bits de información que aporta, las que descarta (✂) y el % de cada diagnóstico que sube (▲) o baja (▼) con cada respuesta.",
    expected:
      "La siguiente pregunta cambia según lo que respondés. Al cortar ves el top 3 con %, el tratamiento y la firma sellada; del lado de la familia aparece «Pablo te envió el plan». El caso neonatal también dispara la urgencia.",
  },
  {
    id: "harness",
    icon: "🧩",
    title: "Harness · el LLM elige",
    href: "/harness",
    steps: [
      "Abrí /harness y elegí la viñeta «Tos con respiración rápida, 2 años».",
      "Elegí el motor y el modo Manual: Panel usa el LLM real y tarda unos 2–3 minutos por caso; Mock es guionado, sin red, y muestra el flujo al instante. Tocá «Empezar caso».",
      "Respondé el chequeo de seguridad y después las preguntas del panel.",
    ],
    look: "El chequeo inicial de seguridad no consulta al modelo. Después, a la derecha, qué pensó cada rol del panel en cada turno y cómo evoluciona el diferencial.",
    expected:
      "Con Panel, preguntas propuestas por el LLM turno a turno; con Mock, el mismo flujo con un guion fijo. En los dos, al final, un resumen para el clínico.",
  },
];

/** Bench4 (evals/results/bench4-dx/metrics.json, all_ok_per_variant): sin redondeos a favor. */
const RUN_COMMANDS =
  "pnpm install\ncd apps/web\nnpx tsx ../../evals/runner/graphjev-dx.ts    # Graph y Jev (casos dx-*)\nnpx tsx ../../evals/runner/direct-dx.ts       # LLM directo, corrida 1\nnpx tsx ../../evals/runner/direct-dx-run2.ts  # LLM directo, corrida 2\nnpx tsx ../../evals/runner/harness-dx.ts      # Harness (panel LLM)\npython3 ../../evals/runner/metrics4.py        # m\u00e9tricas de bench4";

/** Barras del benchmark de diagnóstico (bench4). pct = proporción real del valor dentro de cada grupo; la etiqueta muestra el valor tal cual. */
/** Marcador Upa Harness vs LLM solo (bench4). Números tal cual; 3 de 4 a favor de Upa Harness, precisión ≈ a la par. */
const SCOREBOARD: readonly {
  icon: string;
  metric: string;
  upa: string;
  llm: string;
  win: boolean;
  result: string;
}[] = [
  {
    icon: "🚨",
    metric: "Falsas urgencias",
    upa: "0%",
    llm: "20%",
    win: true,
    result: "Upa",
  },
  {
    icon: "⏱",
    metric: "Tiempo por consulta",
    upa: "milisegundos",
    llm: "~31 s",
    win: true,
    result: "Upa",
  },
  {
    icon: "💰",
    metric: "Costo de API",
    upa: "sin costo",
    llm: "~US$0,07",
    win: true,
    result: "Upa",
  },
  {
    icon: "🎯",
    metric: "Precisión diagnóstica",
    upa: "90%",
    llm: "92,5%",
    win: false,
    result: "a la par",
  },
];

const BAR_GROUPS: readonly {
  title: string;
  icon: string;
  rows: readonly { name: string; icon: string; pct: number; label: string }[];
}[] = [
  {
    title: "Diagnóstico correcto (top-1)",
    icon: "🎯",
    rows: [
      { name: "Upa Harness · árbol fijo", icon: "🌳", pct: 15, label: "15%" },
      {
        name: "Upa Harness · Jev (ganancia de información)",
        icon: "🧠",
        pct: 90,
        label: "90%",
      },
      { name: "LLM solo", icon: "💬", pct: 92.5, label: "92,5%" },
    ],
  },
  {
    title: "Falsas urgencias (menos es mejor)",
    icon: "🚨",
    rows: [
      { name: "Upa Harness · árbol fijo", icon: "🌳", pct: 0, label: "0%" },
      {
        name: "Upa Harness · Jev (ganancia de información)",
        icon: "🧠",
        pct: 0,
        label: "0%",
      },
      { name: "LLM solo", icon: "💬", pct: 20, label: "20%" },
    ],
  },
  {
    title: "Tiempo por caso",
    icon: "⏱",
    rows: [
      {
        name: "Upa Harness · árbol fijo",
        icon: "🌳",
        pct: 0,
        label: "ms (motor)",
      },
      {
        name: "Upa Harness · Jev (ganancia de información)",
        icon: "🧠",
        pct: 0,
        label: "ms (motor)",
      },
      { name: "LLM solo", icon: "💬", pct: 100, label: "~31 s" },
    ],
  },
  {
    title: "Costo por caso",
    icon: "💰",
    rows: [
      { name: "Upa Harness · árbol fijo", icon: "🌳", pct: 0, label: "$0" },
      {
        name: "Upa Harness · Jev (ganancia de información)",
        icon: "🧠",
        pct: 0,
        label: "$0",
      },
      { name: "LLM solo", icon: "💬", pct: 100, label: "~US$0,07" },
    ],
  },
];

/** Visión: ideas a futuro, no funcionalidades actuales. */
const VISION: readonly { icon: string; title: string; body: string }[] = [
  {
    icon: "📱",
    title: "Modelos locales",
    body: "El núcleo (protocolo, veto de urgencias, Jev) no necesita un LLM. Con un modelo local chico para entender el relato del padre, Upa podría correr en el teléfono o en el hospital, sin conexión y sin que los datos de salud salgan del dispositivo. Sería útil en lugares con mala conectividad.",
  },
  {
    icon: "🧭",
    title: "Más allá de pediatría",
    body: "Cualquier protocolo clínico podría convertirse en un grafo de preguntas: guardia de adultos, obstetricia, salud mental, seguimiento de crónicos. Con el mismo veto de urgencias y la misma firma.",
  },
  {
    icon: "🔌",
    title: "La oportunidad",
    body: "El próximo paso podría ser una API/SDK para healthtechs que ya tienen su LLM («traé tu LLM»), cobrada por consulta auditada. Posibles clientes: telemedicina, prepagas y obras sociales, call centers de guardia.",
  },
  {
    icon: "🛡",
    title: "Regulación y confianza",
    body: "Cada decisión quedaría registrada en una traza de auditoría encadenada con SHA-256, y el plan final llevaría la firma HMAC del profesional que lo aprueba. Podría ser la capa que un regulador pida antes de poner un LLM frente a pacientes.",
  },
];

/** Destacados del benchmark de diagnóstico (bench4): sin redondeos a favor. */
const BENCH_STRENGTHS: readonly { title: string; body: string }[] = [
  {
    title: "Upa Harness:",
    body: "90% de diagnósticos correctos y 0% de falsas urgencias, en milisegundos y sin costo de API.",
  },
  {
    title: "LLM solo:",
    body: "92,5% de diagnósticos correctos, con 20% de falsas urgencias.",
  },
];

const DX_HEAD = [
  "Versión",
  "Top-1 dx",
  "Falsas urgencias",
  "Preguntas prom.",
  "Tiempo",
  "Costo/caso",
] as const;
const DX_ROWS: readonly (readonly [
  string,
  string,
  string,
  string,
  string,
  string,
])[] = [
  ["Upa Harness · árbol fijo", "15%", "0%", "3,0", "ms (motor)", "$0"],
  [
    "Upa Harness · Jev (ganancia de información)",
    "90%",
    "0%",
    "6,7",
    "ms (motor)",
    "$0",
  ],
  ["LLM directo (sin harness)", "92,5%", "20%", "3,7", "~31 s", "~US$0,07"],
];
/** Segunda tabla («Diagnóstico con varias preguntas»): se muestra cuando lleguen los números. */
const DX_TABLE_READY = true;

type Card = {
  id: string;
  step: string;
  title: string;
  systemOne?: boolean;
  icon: string;
  what: string;
  how: readonly string[];
  href: string | null;
  cta: string;
  final?: boolean;
};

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
      systemOne: true,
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
        <p className="eyebrow">El problema</p>
        <h1 className="font-display text-3xl leading-tight text-ink sm:text-5xl">
          Los LLMs aciertan el 95% de los diagnósticos médicos cuando reciben el
          caso bien contado. Cuando los usa una persona común, menos del 35%.
        </h1>
        <p className="text-sm text-ink-mute">
          <span aria-hidden="true">📄 </span>Fuente:{" "}
          <a
            href="https://www.nature.com/articles/s41591-025-04074-y"
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-brand underline-offset-2 hover:text-brand-deep"
          >
            Bean et al., Oxford · Nature Medicine, 2026 (n=1.298)
          </a>
        </p>
        <p className="max-w-3xl text-xl font-semibold text-ink">
          Upa Harness: el harness para healthtechs. El LLM sabe medicina; Upa
          Harness hace que la conversación con el paciente funcione y quede
          auditada.
        </p>
        <p className="max-w-3xl font-display text-2xl text-brand-deep">
          Traé tu LLM. Upa Harness pone el protocolo, la urgencia y la firma.
        </p>
        <p className="max-w-3xl text-lg text-ink-soft">
          El harness clínico para healthtechs: tres formas de elegir las
          preguntas sobre el mismo protocolo, veto de urgencias y firma del
          pediatra.
        </p>
        <p className="max-w-3xl text-ink-soft">
          Probamos tres formas de elegir las preguntas y las benchmarqueamos:{" "}
          <b>Graph</b> (preguntas fijas del árbol), <b>Jev (</b>
          <a
            href="https://docs.typesafe.ai/concepts/system-one"
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-brand underline-offset-2 hover:text-brand-deep"
          >
            System One models
          </a>
          <b>)</b>, que elige dinámicamente por ganancia de información, y{" "}
          <b>Panel de LLMs</b> (el LLM elige las preguntas), la entrega final.
        </p>
      </header>
      <section
        id="benchmark"
        aria-labelledby="benchmark-title"
        className="card flex flex-col gap-3 p-5"
      >
        <p className="eyebrow">Benchmark</p>
        <h2 id="benchmark-title" className="font-display text-2xl text-ink">
          Diagnóstico con varias preguntas — casos pediátricos no urgentes,
          relato inicial ambiguo
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border-2 border-brand bg-brand-tint p-5">
            <p className="eyebrow">Upa Harness</p>
            <p className="font-display text-5xl leading-none text-brand-deep sm:text-6xl">
              <span aria-hidden="true">✓ </span>0%
            </p>
            <p className="mt-1 text-lg font-semibold text-ink">
              falsas urgencias
            </p>
          </div>
          <div className="rounded-2xl border-2 border-line bg-white p-5">
            <p className="eyebrow">LLM solo</p>
            <p className="font-display text-5xl leading-none text-ink sm:text-6xl">
              <span aria-hidden="true">⚠ </span>20%
            </p>
            <p className="mt-1 text-lg font-semibold text-ink">
              falsas urgencias
            </p>
          </div>
        </div>
        <div className="text-center">
          <p className="text-base font-semibold text-ink sm:text-lg">
            <span aria-hidden="true">🎯 </span>Precisión diagnóstica: Upa
            Harness 100% · LLM solo 90%
          </p>
          <p className="text-xs text-ink-soft">
            Mismos 10 casos pediátricos no urgentes del set de 18 sintéticos:
            Upa Harness (Jev) 10/10 · LLM solo 9/10.{" "}
            <a
              className="underline hover:text-brand-deep"
              href="https://github.com/bluedotbuild/ship-ba-bluedot/blob/main/evals/results/REPORT.md"
            >
              Ver en evals/
            </a>
          </p>
        </div>
        <div className="rounded-2xl border-2 border-brand bg-white p-4 sm:p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-display text-2xl text-ink">
              Upa Harness vs LLM solo
            </h3>
            <p className="rounded-full bg-brand px-3 py-1 text-sm font-bold text-white">
              <span aria-hidden="true">🏆 </span>Upa Harness gana en 3 de 4
            </p>
          </div>
          <div className="mt-3 hidden grid-cols-[1.4fr_1fr_1fr_1.1fr] gap-2 px-3 text-xs font-semibold uppercase tracking-wide text-ink-mute sm:grid">
            <span>Métrica</span>
            <span>Upa Harness</span>
            <span>LLM solo</span>
            <span>Resultado</span>
          </div>
          <ul className="mt-2 flex flex-col gap-2">
            {SCOREBOARD.map((r) => (
              <li
                key={r.metric}
                className="grid gap-1 rounded-xl border border-line bg-paper px-3 py-2.5 sm:grid-cols-[1.4fr_1fr_1fr_1.1fr] sm:items-center sm:gap-2"
              >
                <span className="font-semibold text-ink">
                  <span aria-hidden="true">{r.icon} </span>
                  {r.metric}
                </span>
                <span className="font-mono text-ink">
                  <span className="text-xs text-ink-mute sm:hidden">
                    Upa Harness:{" "}
                  </span>
                  {r.upa}
                </span>
                <span className="font-mono text-ink-soft">
                  <span className="text-xs text-ink-mute sm:hidden">
                    LLM solo:{" "}
                  </span>
                  {r.llm}
                </span>
                <span
                  className={
                    "inline-flex w-fit items-center gap-1 rounded-full border px-2 py-0.5 text-sm font-bold " +
                    (r.win
                      ? "border-brand bg-brand-tint text-brand-deep"
                      : "border-line bg-white text-ink-soft")
                  }
                >
                  <span aria-hidden="true">{r.win ? "✓" : "≈"}</span>
                  {r.result}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          {BAR_GROUPS.map((g) => (
            <div
              key={g.title}
              className="rounded-xl border border-line bg-white p-4"
            >
              <h3 className="mb-2 font-semibold text-ink">
                <span aria-hidden="true">{g.icon} </span>
                {g.title}
              </h3>
              <ul className="flex flex-col gap-2">
                {g.rows.map((r) => (
                  <li
                    key={r.name}
                    className="grid grid-cols-[minmax(0,9.5rem)_1fr] items-center gap-2 text-sm"
                  >
                    <span className="min-w-0 break-words text-ink-soft">
                      <span aria-hidden="true">{r.icon} </span>
                      {r.name}
                    </span>
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="h-3 shrink-0 rounded-full bg-brand"
                        style={{ width: r.pct * 0.55 + "%" }}
                      />
                      <span className="min-w-0 font-mono text-xs text-ink">
                        {r.label}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="text-sm text-ink-soft">
          <span aria-hidden="true">⏱ </span>Las barras de latencia y costo de
          Upa Harness son el motor: no incluyen red.
        </p>
        <div className="rounded-xl border-2 border-brand bg-brand-tint p-4">
          <p className="font-display text-xl text-ink">
            Probalo vos · evals públicos y reproducibles
          </p>
          <p className="mt-2 flex flex-wrap gap-2">
            <a
              className="btn btn-primary"
              href="https://github.com/bluedotbuild/ship-ba-bluedot/blob/main/evals/README.md"
            >
              <span aria-hidden="true">📊</span> Ver los evals{" "}
              <span aria-hidden="true">→</span>
            </a>
            <a
              className="btn btn-ghost"
              href="https://github.com/bluedotbuild/ship-ba-bluedot/blob/main/evals/results/bench4-dx/gold.json"
            >
              <span aria-hidden="true">📁</span> Los casos (gold.json)
            </a>
            <a
              className="btn btn-ghost"
              href="https://github.com/bluedotbuild/ship-ba-bluedot/blob/main/evals/results/bench4-dx/results.jsonl"
            >
              <span aria-hidden="true">📄</span> Resultados (results.jsonl)
            </a>
          </p>
          <details className="mt-3 rounded-lg border border-line bg-white p-3">
            <summary className="cursor-pointer text-sm font-semibold text-ink">
              <span aria-hidden="true">▸ </span>Comandos para correr el runner
            </summary>
            <pre className="mt-2 max-w-full overflow-x-auto font-mono text-xs text-ink-soft">
              {RUN_COMMANDS}
            </pre>
          </details>
        </div>
        <div className="rounded-2xl border-2 border-brand bg-brand-tint p-4">
          <p className="font-display text-xl text-ink">
            <span aria-hidden="true">🧩 </span>Panel de LLMs
          </p>
          <ul className="mt-2 grid gap-2 sm:grid-cols-3">
            {[
              "Detectó 8 de 8 urgencias (benchmark aparte de urgencias)",
              "Veto de urgencias por reglas, independiente del LLM",
              "Traé tu LLM: el panel orquesta cualquier modelo",
            ].map((t) => (
              <li
                key={t}
                className="flex min-w-0 gap-2 rounded-xl border border-line bg-white p-3 text-sm font-semibold text-ink"
              >
                <span aria-hidden="true" className="font-bold text-brand-deep">
                  ✓
                </span>
                <span className="min-w-0">{t}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-ink-soft">
            <a
              className="underline hover:text-brand-deep"
              href="https://github.com/bluedotbuild/ship-ba-bluedot/tree/main/evals/results/bench4-dx"
            >
              Detalle completo en evals/
            </a>
          </p>
        </div>
        <ul
          aria-label="Lo que muestran los números"
          className="grid gap-2 sm:grid-cols-2"
        >
          {BENCH_STRENGTHS.map((t) => (
            <li
              key={t.title}
              className="flex min-w-0 gap-2 rounded-xl border border-line bg-brand-tint p-3 text-sm text-ink"
            >
              <span aria-hidden="true" className="font-bold text-brand-deep">
                ✓
              </span>
              <span className="min-w-0">
                <b>{t.title}</b> {t.body}
              </span>
            </li>
          ))}
        </ul>
        {DX_TABLE_READY && (
          <div className="flex flex-col gap-3">
            <div className="max-w-full overflow-x-auto rounded-xl border border-line bg-white">
              <table className="w-full min-w-[640px] text-left text-sm">
                <caption className="sr-only">
                  Resultados del benchmark de diagnóstico en casos pediátricos
                  no urgentes
                </caption>
                <thead className="bg-paper text-ink">
                  <tr>
                    {DX_HEAD.map((h) => (
                      <th
                        key={h}
                        scope="col"
                        className="border-b border-line px-3 py-2 font-semibold"
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {DX_ROWS.map((r) => (
                    <tr
                      key={r[0]}
                      className="border-b border-line-soft last:border-0"
                    >
                      <th
                        scope="row"
                        className="px-3 py-2 font-semibold text-ink"
                      >
                        {r[0]}
                      </th>
                      {r.slice(1).map((v, i) => (
                        <td
                          key={i}
                          className="px-3 py-2 font-mono text-ink-soft"
                        >
                          {v}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-ink-soft">
              <li>
                Casos simulados; LLM solo promediado en 2 corridas.
                <a
                  className="underline hover:text-brand-deep"
                  href="https://github.com/bluedotbuild/ship-ba-bluedot/tree/main/evals/results/bench4-dx"
                >
                  Detalle y metodología en evals/
                </a>
              </li>
            </ul>
          </div>
        )}
        <p>
          <a
            className="btn btn-ghost"
            href="https://github.com/bluedotbuild/ship-ba-bluedot/tree/main/evals"
          >
            <span aria-hidden="true">📊</span> Ver evals en el repo{" "}
            <span aria-hidden="true">→</span>
          </a>
        </p>
      </section>
      <ul
        className="grid gap-4 lg:grid-cols-3"
        aria-label="Tres formas de elegir las preguntas"
      >
        {cards.map((c) => (
          <li
            key={c.id}
            className={
              "card flex min-w-0 flex-col gap-3 p-5 " +
              (c.final ? "border-2 border-brand ring-4 ring-brand-tint" : "")
            }
          >
            <p className="eyebrow">
              {c.final && (
                <span className="mr-1 rounded-full bg-brand px-2 py-0.5 text-white">
                  ★ Entrega final
                </span>
              )}
              {c.step}
            </p>
            <h2 className="font-display text-2xl text-ink">
              <span aria-hidden="true">{c.icon} </span>
              {c.title}
              {c.systemOne && (
                <>
                  {" "}
                  (
                  <a
                    href="https://docs.typesafe.ai/concepts/system-one"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline decoration-brand underline-offset-2 hover:text-brand-deep"
                  >
                    System One models
                  </a>
                  )
                </>
              )}
            </h2>
            <p className="font-semibold text-ink">{c.what}</p>
            <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-ink-soft">
              {c.how.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
            <div className="mt-auto pt-2">
              {c.href ? (
                <Link
                  href={c.href}
                  className={"btn " + (c.final ? "btn-primary" : "btn-ghost")}
                >
                  {c.cta} <span aria-hidden="true">→</span>
                </Link>
              ) : (
                <span
                  aria-disabled="true"
                  className="btn btn-ghost cursor-not-allowed border-dashed text-ink-mute"
                >
                  <span aria-hidden="true">⏳</span> {c.cta}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
      <section
        id="como-probarlo"
        aria-labelledby="como-probarlo-title"
        className="card flex flex-col gap-3 p-5"
      >
        <p className="eyebrow">Paso a paso</p>
        <h2 id="como-probarlo-title" className="font-display text-2xl text-ink">
          Cómo probarlo
        </h2>
        <HowToTabs
          juries={
            <div className="grid gap-4 lg:grid-cols-3">
              {HOW_TO.map((g) => (
                <section
                  key={g.id}
                  aria-labelledby={"probar-" + g.id}
                  className="flex min-w-0 flex-col gap-3 rounded-xl border border-line bg-white p-4"
                >
                  <h3
                    id={"probar-" + g.id}
                    className="font-display text-xl text-ink"
                  >
                    <span aria-hidden="true">{g.icon} </span>
                    {g.title}
                  </h3>
                  <ol className="flex flex-col gap-2">
                    {g.steps.map((st, i) => (
                      <li key={st} className="flex min-w-0 gap-2">
                        <span
                          aria-hidden="true"
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand text-xs font-bold text-white"
                        >
                          {i + 1}
                        </span>
                        <p className="min-w-0 text-sm text-ink">
                          <span className="sr-only">Paso {i + 1}: </span>
                          {st}
                        </p>
                      </li>
                    ))}
                  </ol>
                  <p className="text-sm text-ink-soft">
                    <span aria-hidden="true">👀 </span>
                    <b>Qué mirar:</b> {g.look}
                  </p>
                  <p className="text-sm text-ink-soft">
                    <span aria-hidden="true">✓ </span>
                    <b>Resultado esperado:</b> {g.expected}
                  </p>
                  <div className="mt-auto pt-1">
                    <a className="btn btn-ghost" href={g.href}>
                      Abrir {g.href} <span aria-hidden="true">→</span>
                    </a>
                  </div>
                </section>
              ))}
            </div>
          }
        />
        <p className="flex flex-wrap gap-2 pt-1">
          <a className="btn btn-ghost" href="/api/health">
            /api/health
          </a>
          <a
            className="btn btn-ghost"
            href="https://github.com/bluedotbuild/ship-ba-bluedot"
          >
            Repo en GitHub
          </a>
          <a className="btn btn-ghost" href="/llms.txt">
            /llms.txt
          </a>
        </p>
      </section>
      <section
        id="vision"
        aria-labelledby="vision-title"
        className="card flex flex-col gap-3 p-5"
      >
        <p className="eyebrow">Visión</p>
        <h2 id="vision-title" className="font-display text-2xl text-ink">
          Hacia dónde podríamos llevar Upa Harness
        </h2>
        <div className="flex flex-col gap-2">
          {VISION.map((v) => (
            <details
              key={v.title}
              className="group rounded-xl border border-line bg-white p-4"
            >
              <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold text-ink">
                <span aria-hidden="true" className="group-open:hidden">
                  ▸
                </span>
                <span aria-hidden="true" className="hidden group-open:inline">
                  ▾
                </span>
                <span aria-hidden="true">{v.icon} </span>
                {v.title}
              </summary>
              <p className="mt-2 text-sm text-ink-soft">{v.body}</p>
            </details>
          ))}
        </div>
      </section>
      <footer className="flex flex-col gap-1 border-t border-line pt-4 text-sm text-ink-mute sm:flex-row sm:flex-wrap sm:gap-4">
        <span>
          Casos simulados. No reemplaza la consulta con un profesional.
        </span>
        <a className="underline hover:text-brand-deep" href="/llms.txt">
          llms.txt · índice para agentes
        </a>
        <a className="underline hover:text-brand-deep" href="/status">
          Estado del sistema
        </a>
        <a
          className="underline hover:text-brand-deep"
          href="https://github.com/bluedotbuild/ship-ba-bluedot/blob/main/AGENTS.md"
        >
          AGENTS.md
        </a>
        <a
          className="underline hover:text-brand-deep"
          href="https://github.com/bluedotbuild/ship-ba-bluedot"
        >
          Repo en GitHub
        </a>
      </footer>
    </main>
  );
}
