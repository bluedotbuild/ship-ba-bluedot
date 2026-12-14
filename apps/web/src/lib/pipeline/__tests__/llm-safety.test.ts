import { describe, expect, it, vi } from "vitest";

vi.mock("../llm-stage", async (orig) => {
  const m = await orig<typeof import("../llm-stage")>();
  return {
    ...m,
    llmStageAvailable: () => true,
    nextLlmQuestion: async (input: { asked: readonly string[] }) =>
      input.asked.length === 0
        ? { kind: "ask", question: { id: "llm-1", text: "¿Tuvo convulsiones?", help: null }, source: "llm" }
        : { kind: "stop", source: "llm", note: null },
  };
});

const { runPipeline } = await import("../server");
import type { PipelineEvent } from "../events";
import type { PatientBaseInput, TurnInputRequest } from "@/lib/triage/schemas";

function base(): PatientBaseInput {
  const now = new Date();
  const birth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 26, now.getUTCDate() - 10, 12)).toISOString();
  return { childName: "Caso simulado", birthDate: birth, ageMonths: 26, weightKg: 12, conditions: [], allergies: [] };
}

async function toLlm(b: PatientBaseInput) {
  const events: PipelineEvent[] = [{ kind: "graph", turnInput: { kind: "text", text: "Hace tres días que tose, sobre todo de noche." } }];
  let run = await runPipeline(b, events);
  const normal: Record<string, number | boolean> = { respiratory_rate: 32, intercostal_retractions: false, temperature_c: 38.2 };
  for (let i = 0; i < 30 && run.status === "asking" && run.question?.stage !== "llm"; i++) {
    const q = run.question!;
    if (q.slot) {
      const v = normal[q.slot];
      events.push(v === undefined ? { kind: "graph_skip", slot: q.slot } : ({ kind: "graph", turnInput: { kind: "widget", slot: q.slot, value: v } as TurnInputRequest } as PipelineEvent));
    } else events.push({ kind: "jev", questionId: q.questionId!, answer: "no" });
    run = await runPipeline(b, events);
  }
  return { events, run };
}

describe("etapa LLM · respuestas en contexto", () => {
  it("«Sí» a «¿Tuvo convulsiones?» dispara el veto", async () => {
    const b = base();
    const { events, run } = await toLlm(b);
    const q = run.question!;
    expect(q.text).toBe("¿Tuvo convulsiones?");
    const next = await runPipeline(b, [...events, { kind: "llm", questionId: q.questionId!, text: "sí", answer: "yes", source: "llm", questionText: q.text, questionSeal: q.questionSeal }]);
    expect(next.status).toBe("urgent");
    expect(next.evaluation.triggeredRuleIds.length).toBeGreaterThan(0);
  });

  it("«No» a «¿Tuvo convulsiones?» no dispara el veto", async () => {
    const b = base();
    const { events, run } = await toLlm(b);
    const q = run.question!;
    const next = await runPipeline(b, [...events, { kind: "llm", questionId: q.questionId!, text: "no", answer: "no", source: "llm", questionText: q.text, questionSeal: q.questionSeal }]);
    expect(next.status).not.toBe("urgent");
  });

  it("si el LLM regenera otra pregunta, se respeta la sellada que vio la persona", async () => {
    const b = base();
    const { events, run } = await toLlm(b);
    const q = run.question!;
    const next = await runPipeline(b, [...events, { kind: "llm", questionId: "llm-1", text: "no", answer: "no", source: "llm", questionText: q.text, questionSeal: q.questionSeal }]);
    expect(next.llmTranscript[0]?.question).toBe("¿Tuvo convulsiones?");
  });
});
