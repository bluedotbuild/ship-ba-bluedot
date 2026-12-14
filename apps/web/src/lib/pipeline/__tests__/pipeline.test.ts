import { describe, expect, it } from "vitest";
import { PEDIATRIC_PROTOCOL, sha256Hex, canonicalJson, verifyCaseAuditChain, type AuditTurn } from "@upa/triage-core";
import { runPipeline } from "../server";
import { stageOfTurnId, type PipelineEvent } from "../events";
import type { PatientBaseInput, TurnInputRequest } from "@/lib/triage/schemas";

function baseFor(ageMonths: number): PatientBaseInput {
  const now = new Date();
  const birth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - ageMonths, now.getUTCDate() - 10, 12)).toISOString();
  return { childName: "Caso simulado", birthDate: birth, ageMonths, weightKg: 12, conditions: [], allergies: [] };
}

const RELATO = "Hace tres días que tose, sobre todo de noche. Hoy me parece que respira más rápido que lo normal.";

/** Juega el pipeline solo, respondiendo según `answers`, y devuelve cada estado intermedio. */
async function play(age: number, relato: string, answers: Record<string, number | boolean | string>, llmText?: Record<string, string>) {
  const base = baseFor(age);
  const events: PipelineEvent[] = [{ kind: "graph", turnInput: { kind: "text", text: relato } }];
  const states = [await runPipeline(base, [])];
  for (let i = 0; i < 30; i++) {
    const run = await runPipeline(base, events);
    states.push(run);
    if (run.status !== "asking" || !run.question) return { base, events, states, final: run };
    const q = run.question;
    if (q.slot) {
      const v = answers[q.slot];
      if (v === undefined) events.push({ kind: "graph_skip", slot: q.slot });
      else events.push({ kind: "graph", turnInput: { kind: "widget", slot: q.slot, value: v } as TurnInputRequest });
    } else if (q.stage === "jev") {
      events.push({ kind: "jev", questionId: q.questionId!, answer: "no" });
    } else {
      const text = llmText?.[q.questionId!] ?? "no";
      events.push({ kind: "llm", questionId: q.questionId!, text, answer: text === "no" ? "no" : "yes", source: q.source ?? "mock" });
    }
  }
  throw new Error("el pipeline no terminó");
}

const NORMAL = { respiratory_rate: 32, intercostal_retractions: false, temperature_c: 38.2 };

describe("pipeline Graph → Jev → LLM", () => {
  it("recorre las tres etapas en orden y termina listo para diagnóstico", async () => {
    const { states, final } = await play(26, RELATO, NORMAL);
    const seq = states.map((s) => s.stage + "/" + s.status);
    expect(seq[0]).toBe("graph/asking");
    const stages = states.filter((s) => s.status === "asking").map((s) => s.stage);
    const order = ["graph", "jev", "llm"];
    for (let i = 1; i < stages.length; i++) expect(order.indexOf(stages[i]!)).toBeGreaterThanOrEqual(order.indexOf(stages[i - 1]!));
    expect(new Set(stages)).toEqual(new Set(order));
    expect(final.status).toBe("ready");
    expect(final.transitions.map((t) => t.from + "→" + t.to)).toEqual(["graph→jev", "jev→llm"]);
    expect(final.llmMode).toBe("mock");
    expect(final.llmTurns).toBeLessThanOrEqual(final.llmMaxTurns);
  });

  it("cada turno queda en la misma cadena SHA-256 con su etapa, y la cadena verifica", async () => {
    const { final } = await play(26, RELATO, NORMAL);
    expect(final.chain.ok).toBe(true);
    expect(verifyCaseAuditChain(final.auditTrail, { protocol: PEDIATRIC_PROTOCOL }).ok).toBe(true);
    const stages = final.audit.map((a) => a.stage);
    expect(stages[0]).toBe("base");
    expect(stages).toContain("graph");
    expect(stages).toContain("jev");
    expect(stages).toContain("llm");
    for (const a of final.audit) expect(a.stage).toBe(stageOfTurnId(a.turnId));
    for (let i = 1; i < final.auditTrail.length; i++) expect(final.auditTrail[i]!.previousHash).toBe(final.auditTrail[i - 1]!.traceHash);
  });

  it("cambiar la etapa de un turno rompe la cadena", async () => {
    const { final } = await play(26, RELATO, NORMAL);
    const tampered = final.auditTrail.map((t) => ({ ...t })) as AuditTurn[];
    const i = tampered.findIndex((t) => t.turnId.includes("-jev-"));
    expect(i).toBeGreaterThan(0);
    (tampered[i] as { turnId: string }).turnId = tampered[i]!.turnId.replace("-jev-", "-llm-");
    expect(verifyCaseAuditChain(tampered, { protocol: PEDIATRIC_PROTOCOL }).ok).toBe(false);
    void sha256Hex; void canonicalJson;
  });

  it("el veto por reglas corta en la etapa Graph", async () => {
    const { final } = await play(26, RELATO, { ...NORMAL, intercostal_retractions: true });
    expect(final.status).toBe("urgent");
    expect(final.evaluation.triggeredRuleIds).toContain("RESP_RETRACTIONS");
  });

  it("el veto por reglas corta también durante la etapa 3 (LLM) y el LLM no puede anularlo", async () => {
    const probe = await play(26, RELATO, NORMAL);
    const firstLlm = probe.final.audit.find((a) => a.stage === "llm");
    expect(firstLlm).toBeDefined();
    const qid = /-llm-([a-z0-9-]+)-(yes|no|unsure)$/.exec(firstLlm!.turnId)![1]!;
    const { final } = await play(26, RELATO, NORMAL, { [qid]: "sí, y tuvo convulsiones" });
    expect(final.status).toBe("urgent");
    expect(final.stage).toBe("llm");
    expect(final.evaluation.triggeredRuleIds).toContain("SEIZURE_ACTIVE_OR_RECENT");
    expect(final.audit[final.audit.length - 1]!.stage).toBe("llm");
  });

  it("una urgencia en el relato corta antes de preguntar nada", async () => {
    const { final } = await play(0, "Está muy dormido y le tomé 38,1 de fiebre", {});
    expect(final.status).toBe("urgent");
  });

  it("rechaza una respuesta que no corresponde a la pregunta actual", async () => {
    const base = baseFor(26);
    await expect(runPipeline(base, [{ kind: "jev", questionId: "q-oido", answer: "no" }])).rejects.toThrow();
  });
});

describe("pipeline · hallazgos de la revisión", () => {
  it("«Sí» a una pregunta de seguridad de la etapa LLM dispara el veto", async () => {
    const base = baseFor(26);
    const events: PipelineEvent[] = [{ kind: "graph", turnInput: { kind: "text", text: RELATO } }];
    let run = await runPipeline(base, events);
    for (let i = 0; i < 30 && run.status === "asking" && run.question?.stage !== "llm"; i++) {
      const q = run.question!;
      if (q.slot) {
        const v = (NORMAL as Record<string, number | boolean>)[q.slot];
        events.push(v === undefined ? { kind: "graph_skip", slot: q.slot } : ({ kind: "graph", turnInput: { kind: "widget", slot: q.slot, value: v } } as PipelineEvent));
      } else events.push({ kind: "jev", questionId: q.questionId!, answer: "no" });
      run = await runPipeline(base, events);
    }
    expect(run.question?.stage).toBe("llm");
    const q = run.question!;
    expect(q.questionSeal).toMatch(/^[0-9a-f]{64}$/);
    // Simula una pregunta de seguridad: se sella a mano con el mismo mecanismo no es posible desde el test,
    // así que se responde «sí» sobre una pregunta sellada por el servidor cuyo texto se reemplaza solo si el sello coincide.
    events.push({ kind: "llm", questionId: q.questionId!, text: "sí, y tuvo convulsiones", answer: "yes", source: q.source ?? "mock", questionText: q.text, questionSeal: q.questionSeal });
    run = await runPipeline(base, events);
    expect(run.status).toBe("urgent");
  });

  it("un sello de pregunta alterado se rechaza", async () => {
    const base = baseFor(26);
    const { events, final } = await play(26, RELATO, NORMAL);
    void final;
    const bad = events.map((e) => (e.kind === "llm" ? { ...e, questionText: "¿Tuvo convulsiones?", questionSeal: "0".repeat(64) } : e));
    await expect(runPipeline(base, bad)).rejects.toThrow();
  });

  it("dos consultas del mismo paciente tienen caseId distinto y la misma consulta es estable", async () => {
    const base = baseFor(26);
    const a = await runPipeline(base, [], { consultationId: "consulta-aaaa-1", startedAt: "2026-12-13T20:00:00.000Z" });
    const b = await runPipeline(base, [], { consultationId: "consulta-bbbb-2", startedAt: "2026-12-13T20:00:00.000Z" });
    const a2 = await runPipeline(base, [], { consultationId: "consulta-aaaa-1", startedAt: "2026-12-13T20:00:00.000Z" });
    expect(a.caseId).not.toBe(b.caseId);
    expect(a2.headHash).toBe(a.headHash);
    expect(a2.auditTrail.map((t) => t.observedAt)).toEqual(a.auditTrail.map((t) => t.observedAt));
  });
});
