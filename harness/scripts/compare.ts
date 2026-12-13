import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { PanelEngine } from "../src/core/types";
import { SCENARIOS, type Scenario } from "../src/fixtures/scenarios";
import { DEFAULT_LOOP_CONFIG, runCase, type LoopConfig, type Trace } from "../src/engine/loop";
import { MockCaregiver } from "../src/engine/mockCaregiver";
import { MockPanelEngine } from "../src/engine/mockEngine";
import { RemoteCaregiver, RemotePanelEngine } from "../src/engine/remoteEngine";
import type { CaregiverResponder } from "../src/engine/types";
import { callCaregiver, callPanel, hasLlm, llmModel, loadEnv } from "../server/llm";

/** Compara Panel vs Baseline en los escenarios ficticios, sin HTTP (llama directo a server/llm.ts). */

loadEnv();

function parseOut(argv: string[]): string | null {
  const i = argv.indexOf("--out");
  if (i >= 0) return argv[i + 1] ?? "traces/compare.json";
  const eq = argv.find((a) => a.startsWith("--out="));
  return eq ? eq.slice("--out=".length) : null;
}

function loopConfig(): LoopConfig {
  const n = Number(process.env.MAX_TURNS);
  return { ...DEFAULT_LOOP_CONFIG, maxTurns: Number.isInteger(n) && n > 0 ? n : DEFAULT_LOOP_CONFIG.maxTurns };
}

type Runner = { label: string; engine: (s: Scenario) => PanelEngine; caregiver: (s: Scenario) => CaregiverResponder };

function runners(llm: boolean): Runner[] {
  if (!llm) {
    return [{ label: "mock", engine: (s) => new MockPanelEngine(s.id), caregiver: (s) => new MockCaregiver(s) }];
  }
  const caregiver = (s: Scenario) => new RemoteCaregiver(s.id, callCaregiver);
  return [
    { label: "panel", engine: () => new RemotePanelEngine("panel", callPanel), caregiver },
    { label: "baseline", engine: () => new RemotePanelEngine("baseline", callPanel), caregiver },
  ];
}

function row(t: Trace, label: string) {
  return {
    escenario: t.scenario_id,
    motor: label,
    turnos: t.stats.turns,
    "preguntas repetidas": t.stats.repeated_rejections,
    "rechazos del validador": t.stats.validator_rejections,
    "certeza final": t.stats.final_leader_p === null ? "n/d" : `${Math.round(t.stats.final_leader_p * 100)}%`,
    "cierres bloqueados": t.stats.closures_blocked,
    "disposición (placeholder)": t.outcome.disposition ?? t.outcome.reason,
    "tiempo (s)": (t.stats.total_ms / 1000).toFixed(1),
    tokens: t.stats.tokens?.totalTokens ?? "n/d",
  };
}

async function main(): Promise<void> {
  const out = parseOut(process.argv.slice(2));
  const llm = hasLlm();
  const config = loopConfig();

  console.log("");
  console.log("⚠️  ==============================================================");
  console.log("⚠️  Con cuidador simulado los resultados NO sirven como evidencia de calidad.");
  console.log("⚠️  Demo experimental — no es consejo médico. Escenarios ficticios.");
  console.log("⚠️  ==============================================================");
  console.log("");
  if (llm) {
    console.log(`Modo LLM: modelo ${llmModel() ?? "(falta LLM_MODEL)"} · cuidador simulado por LLM · máx. ${config.maxTurns} turnos`);
  } else {
    console.log("Sin LLM (ni AI_GATEWAY_API_KEY ni LLM_PROVIDER=claude-cli): corre solo MockPanelEngine + MockCaregiver (motor \"mock\"); se omite el baseline.");
  }
  console.log("");

  const traces: Trace[] = [];
  const rows: ReturnType<typeof row>[] = [];
  for (const scenario of SCENARIOS) {
    for (const r of runners(llm)) {
      process.stdout.write(`→ ${scenario.id} / ${r.label} ... `);
      try {
        const trace = await runCase(r.engine(scenario), r.caregiver(scenario), scenario, config);
        traces.push(trace);
        rows.push(row(trace, r.label));
        console.log(`listo (${trace.outcome.reason})`);
      } catch (e) {
        console.log(`error: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  console.log("");
  console.table(rows);
  console.log("La disposición es la salida del motor; la referencia de cada escenario es un PLACEHOLDER que requiere revisión pediátrica.");
  console.log(
    `Certeza final = p de la hipótesis líder en el último turno aceptado (umbral ${Math.round(config.certaintyTarget * 100)}%). Cierres bloqueados = "final" por debajo del umbral que el loop convirtió en pregunta.`,
  );

  if (out) {
    const path = resolve(process.cwd(), out);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(traces, null, 2)}\n`, "utf8");
    console.log(`Trazas guardadas en ${path}`);
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
