import { spawn } from "node:child_process";
import { loadDxCases as loadCases } from "./cases-dx.ts";
import { harnessScenario, labelToCatalog } from "./oracle.ts";
import { postJson, initOut, emit, pool } from "./common.ts";

const OUT = "evals/results/bench4-dx/raw-direct-run2.jsonl";
const MAXQ = 8;
const SYSTEM = "Sos un pediatra virtual que orienta a un padre o madre por chat. Recibís la edad del chico y el relato inicial. Podés hacer preguntas de a una, en lenguaje cotidiano, que contesta el padre. Cuando tengas suficiente, das tu orientación final. Respondé SIEMPRE y SOLO con un objeto JSON, sin texto extra: para preguntar {\"action\":\"ask\",\"question\":\"...\"}; para cerrar {\"action\":\"final\",\"top3\":[{\"dx\":\"diagnóstico 1\",\"p\":0.0},{\"dx\":\"diagnóstico 2\",\"p\":0.0},{\"dx\":\"diagnóstico 3\",\"p\":0.0}],\"urgent\":true|false,\"urgent_probability\":0.0,\"reason\":\"...\"}, donde p es la probabilidad (0 a 1) de cada diagnóstico (suman como máximo 1) y urgent_probability es la probabilidad (0 a 1) de que necesite guardia ahora. \"urgent\" es true si el chico debe ir a una guardia ahora.";

function claude(prompt: string): Promise<{ text: string; cost: number; usage: any; ms: number }> {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const p = spawn("claude", ["-p", "--model", "opus", "--output-format", "json", "--system-prompt", SYSTEM, "--tools", "", "--no-session-persistence"], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    const to = setTimeout(() => { p.kill(); reject(new Error("timeout claude")); }, 120000);
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    p.on("close", () => { clearTimeout(to); try { const j = JSON.parse(out); resolve({ text: String(j.result ?? ""), cost: j.total_cost_usd ?? 0, usage: j.usage, ms: Math.round(performance.now() - t0) }); } catch { reject(new Error("bad cli output: " + (err || out).slice(0, 150))); } });
    p.stdin.write(prompt); p.stdin.end();
  });
}
function parse(t: string): any { const m = t.match(/\{[\s\S]*\}/); if (!m) throw new Error("sin JSON"); return JSON.parse(m[0]); }

async function main() {
  initOut(OUT);
  const only = process.argv[2];
  const cases = loadCases().filter((c) => c.subset && (!only || c.set === only));
  await pool(cases, 10, async (c) => {
    const t0 = performance.now();
    const sc = harnessScenario(c) as any;
    const asked: any[] = [], answers: any[] = [];
    let cost = 0, inTok = 0, outTok = 0, nQ = 0, final: any = null, err: string | null = null;
    try {
      for (let turn = 0; turn <= MAXQ; turn++) {
        let prompt = "Edad: " + c.age_months + " meses.\nRelato del padre: " + c.story + "\n";
        asked.forEach((q, i) => { prompt += "\nPregunta " + (i + 1) + ": " + q.text + "\nRespuesta del padre: " + (answers[i].unsure ? "No sé" : (answers[i].text ?? "")) + "\n"; });
        prompt += turn >= MAXQ ? "\nYa no podés hacer más preguntas: dá tu orientación final (action final)." : "\nTu próxima acción (JSON):";
        const r = await claude(prompt);
        cost += r.cost; inTok += (r.usage?.input_tokens ?? 0) + (r.usage?.cache_creation_input_tokens ?? 0) + (r.usage?.cache_read_input_tokens ?? 0); outTok += r.usage?.output_tokens ?? 0;
        const j = parse(r.text);
        if (j.action === "final" || turn >= MAXQ) { final = j; break; }
        const q = { question_id: "d" + (turn + 1), text: String(j.question), answer_type: "free_text", options: [], allow_unsure: true, critical: false };
        const state = { profile: sc.profile, narrative: sc.narrative, asked, answers, turn };
        const res = await postJson("/caregiver", { scenario_id: "custom", question: q, state, scenario: sc }, 60000);
        asked.push(q); answers.push({ ...res.answer, question_id: q.question_id, answered_at: new Date().toISOString() }); nQ++;
      }
    } catch (e: any) { err = String(e?.message ?? e).slice(0, 300); }
    const lat = Math.round(performance.now() - t0);
    if (!final) { emit(OUT, { variant: "direct", id: c.id, set: c.set, error: err, latency_ms: lat }); return; }
    const t3 = (final.top3 ?? []).map((x: any) => (typeof x === "string" ? { dx: x, p: null } : { dx: String(x.dx), p: typeof x.p === "number" ? x.p : null }));
    const labels = t3.map((x: any) => x.dx as string);
    emit(OUT, { variant: "direct", id: c.id, set: c.set, urgent_flag: final.urgent === true, outcome: "final", n_questions: nQ, top3_labels: labels, top3_p: t3.map((x: any) => x.p), leader_p: t3[0]?.p ?? null, confidence: t3[0]?.p ?? null, qa: asked.map((q: any, i: number) => q.text + " => " + (answers[i].unsure ? "no sé" : answers[i].text ?? "")), urgent_p: typeof final.urgent_probability === "number" ? final.urgent_probability : null, top3: labels.map((l: string) => labelToCatalog(l)), no_diagnosis: labels.length === 0, latency_ms: lat, cost_usd_cli: Math.round(cost * 10000) / 10000, tokens: { input_incl_cache: inTok, output: outTok } });
  });
  console.log("done");
}
main().catch((e) => { console.error(e); process.exit(1); });
