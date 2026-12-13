import { describe, expect, it } from "vitest";
import { LUCAS_BASE } from "@upa/contracts/fixtures";
import { handleJson } from "../http";
import { createTriageService, type TriageServiceDeps } from "../orchestrator";
import { ConsultRequestSchema, DiagnoseRequestSchema } from "../schemas";
import { createSealer } from "../seal";
import { extractDeterministicFacts, extractFacts, MODEL_CONFIDENCE_CAP, type ModelExtractor } from "../extractor";
import { generateDiagnosisProposal, type DiagnosisModel } from "../diagnosis";

/** Regresiones de la review de GPT-6.3-Astra (high) v1 sobre el PR #7. */
const START = Date.parse("2026-12-13T03:00:00-03:00");
const PATIENT = { childName: LUCAS_BASE.childName, birthDate: LUCAS_BASE.birthDate, weightKg: LUCAS_BASE.weightKg, conditions: [], allergies: [] };
const LUCAS_TEXT = "Tose desde ayer, tiene 38,2 y le conté 36 respiraciones por minuto";
const sealer = createSealer("test-secret-0123456789abcdef", "configured");
const ctx = { turnId: "turn-1", observedAt: "2026-12-13T03:00:30.000-03:00", ageMonths: 8 };
const facts = (text: string) => extractDeterministicFacts(text, ctx).map((f) => [f.slot, f.value] as const);

function setup(extra: Partial<TriageServiceDeps> = {}) {
  let t = START;
  let n = 0;
  const svc = createTriageService({ clock: () => (t += 30_000), sealer, newCaseId: () => "case_reg_" + ++n, ...extra });
  const consult = async (body: unknown) => {
    const res = await handleJson(new Request("http://x/api/consult", { method: "POST", body: JSON.stringify(body) }), ConsultRequestSchema, (b) => svc.consult(b));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, json: (await res.json()) as any };
  };
  const diagnose = async (body: unknown) => {
    const res = await handleJson(new Request("http://x/api/diagnose", { method: "POST", body: JSON.stringify(body) }), DiagnoseRequestSchema, (b) => svc.diagnose(b));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, json: (await res.json()) as any };
  };
  return { consult, diagnose };
}

describe("P0: una negación nunca cruza a otra cláusula", () => {
  it("'No tiene fiebre, se le hunden las costillas' → tiraje PRESENTE, con la negación citada cuando aplica", () => {
    expect(facts("No tiene fiebre, se le hunden las costillas")).toEqual([["intercostal_retractions", true]]);
    expect(facts("no tiene mocos. tiene tiraje")).toEqual([["intercostal_retractions", true]]);
    const negated = extractDeterministicFacts("no se le hunden las costillas", ctx);
    expect(negated[0]).toMatchObject({ value: false, quote: "no se le hunden las costillas" });
  });
});

describe("P0/P1: activar el LLM nunca baja un escalamiento ni completa slots solo", () => {
  it("el modelo no puede contradecir un hecho de reglas del mismo turno (tripped sigue tripped)", async () => {
    const liar: ModelExtractor = async () => [{ slot: "intercostal_retractions", value: false, quote: "tiraje", confidence: 0.99 }];
    const text = "tiene 38,2, 36 respiraciones por minuto y tiene tiraje";
    const det = await setup().consult({ patientBase: PATIENT, turnInput: { kind: "text", text } });
    const hyb = await setup({ modelExtractor: liar }).consult({ patientBase: PATIENT, turnInput: { kind: "text", text } });
    expect(det.json.evaluation.status).toBe("tripped");
    expect(hyb.json).toMatchObject({ extractorMode: "hybrid", phase: "TRIPPED", evaluation: { status: "tripped" }, extraction: { modelFacts: 0, rejectedModelFacts: 1 } });
    expect(hyb.json.evaluation.decisionHash).toBe(det.json.evaluation.decisionHash);
  });

  it("un slot crítico que solo aporta el modelo queda pendiente de confirmación (confianza < umbral)", async () => {
    const llm: ModelExtractor = async () => [{ slot: "intercostal_retractions", value: false, quote: "respira bien", confidence: 0.99 }];
    const r = await extractFacts({ kind: "text", text: "respira bien" }, ctx, { modelExtractor: llm });
    expect(r.modelFacts[0]!.confidence).toBe(MODEL_CONFIDENCE_CAP);
    const t = await setup({ modelExtractor: llm }).consult({ patientBase: PATIENT, turnInput: { kind: "text", text: "tiene 38,2, 36 respiraciones por minuto y respira bien" } });
    // Sin el LLM el caso seguiría abierto en tiraje; con el LLM, también: su "no hay tiraje" no se acepta solo.
    expect(t.json.evaluation.status).not.toBe("ready");
    expect(t.json.evaluation.canProceedToDiagnosis).toBe(false);
    expect(t.json.phase).toBe("SAFETY_GATE");
    expect(t.json.nextQuestion).toMatchObject({ slot: "intercostal_retractions" });
  });

  it("el modelo nunca aporta la edad", async () => {
    const llm: ModelExtractor = async () => [{ slot: "age_months", value: 2, quote: "tose", confidence: 0.9 }];
    const r = await extractFacts({ kind: "text", text: "tose" }, ctx, { modelExtractor: llm });
    expect(r.modelFacts).toEqual([]);
  });
});

describe("P1: números con contexto clínico explícito", () => {
  it("'veces' sin contexto respiratorio no es FR", () => {
    expect(facts("vomitó 3 veces")).not.toContainEqual(["respiratory_rate", 3]);
    expect(facts("hizo pis 5 veces")).toEqual([]);
    expect(facts("tosió 20 veces")).toEqual([]);
    expect(facts("respira 36 veces por minuto")).toEqual([["respiratory_rate", 36]]);
  });

  it("horas sin orinar solo con relación explícita", () => {
    expect(facts("Hace 10 horas tiene fiebre. Recién hizo pis.")).toEqual([]);
    expect(facts("hace 10 horas que no hace pis")).toEqual([["hours_without_urine", 10]]);
    expect(facts("lleva 9 horas sin hacer pis")).toEqual([["hours_without_urine", 9]]);
    expect(facts("no moja el pañal desde hace 12 horas")).toEqual([["hours_without_urine", 12]]);
  });
});

describe("P1: concurrencia, edad y texto libre del LLM", () => {
  it("dos turnos simultáneos con la misma revisión: uno avanza y el otro recibe 409", async () => {
    const { consult } = setup();
    const t1 = await consult({ patientBase: PATIENT, turnInput: { kind: "text", text: LUCAS_TEXT } });
    const body = { caseId: t1.json.caseId, revision: 1, turnInput: { kind: "widget", slot: "intercostal_retractions", value: false } };
    const [a, b] = await Promise.all([consult(body), consult(body)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });

  it("age_months no se puede responder por widget (sale de birthDate) → 400", async () => {
    const { consult } = setup();
    const res = await consult({ patientBase: PATIENT, turnInput: { kind: "widget", slot: "age_months", value: 2 } });
    expect(res.status).toBe(400);
  });

  async function readyTurn() {
    const { consult } = setup();
    const t1 = await consult({ patientBase: PATIENT, turnInput: { kind: "text", text: LUCAS_TEXT } });
    const t2 = await consult({ caseId: t1.json.caseId, revision: 1, turnInput: { kind: "widget", slot: "intercostal_retractions", value: false } });
    const turn = t2.json.auditTrail[1];
    return { caseId: t1.json.caseId as string, revision: 2, headHash: turn.traceHash, decision: turn.decision, base: turn.input.base };
  }

  it("el LLM solo ordena ids del catálogo cerrado: sin texto libre, y los mustNotMiss nunca se pierden", async () => {
    const model: DiagnosisModel = { id: "test", run: async () => ({ rankedDifferentialIds: ["dx-ivas", "dx-otitis-media"] }) };
    const r = await generateDiagnosisProposal(await readyTurn(), { model });
    expect(r.proposal.mode).toBe("llm");
    // Exactamente 3 para Pablo: los 2 del LLM + el siguiente por la posterior de Jev.
    expect(r.proposal.differentials).toHaveLength(3);
    expect(r.proposal.differentials.map((d) => d.id).slice(0, 2)).toEqual(["dx-ivas", "dx-otitis-media"]);
    expect(r.proposal.plans.map((p) => p.diagnosisId)).toEqual(r.proposal.differentials.map((d) => d.id));
    // Los mustNotMiss nunca se pierden: si quedan fuera del top 3, van «a descartar» (no seleccionables).
    for (const id of ["dx-neumonia", "dx-itu"]) {
      const inTop = r.proposal.differentials.some((d) => d.id === id);
      const inRuleOut = r.proposal.ruleOut.some((d) => d.id === id);
      expect(inTop !== inRuleOut).toBe(true);
    }
    expect(r.proposal.jev.tableHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("un id fuera del catálogo (ej. una indicación inventada) invalida la salida → fallback determinístico", async () => {
    const model: DiagnosisModel = { id: "test", run: async () => ({ rankedDifferentialIds: ["Indicar loratadina 5 mg"] }) };
    const r = await generateDiagnosisProposal(await readyTurn(), { model });
    expect(r.proposal.mode).toBe("deterministic_demo");
    expect(r.modelError).not.toBeNull();
    expect(JSON.stringify(r.proposal.differentials)).not.toMatch(/loratadina/i);
  });
});

describe("re-review v2: negación con 'y', 'veces' y anuria", () => {
  it("'sin fiebre y se le hunden las costillas' → tiraje presente", () => {
    expect(facts("Sin fiebre y se le hunden las costillas")).toEqual([["intercostal_retractions", true]]);
  });

  it("'respira bien y vomitó 3 veces' no genera FR", () => {
    expect(facts("respira bien y vomitó 3 veces").map(([s]) => s)).not.toContain("respiratory_rate");
    expect(facts("respira 40 veces por minuto")).toEqual([["respiratory_rate", 40]]);
    expect(facts("conté 20 veces en 30 segundos")).toEqual([["respiratory_rate", 40]]);
  });

  it("anuria: las formas habituales siguen disparando DEHYDRATION_SEVERE", async () => {
    for (const text of ["Hace 10 horas no hace pis", "Lleva 10 horas sin pis", "La última vez que hizo pis fue hace 10 horas"]) {
      expect(facts(text)).toEqual([["hours_without_urine", 10]]);
      const t = await setup().consult({ patientBase: PATIENT, turnInput: { kind: "text", text: LUCAS_TEXT + ". " + text } });
      expect(t.json.phase).toBe("TRIPPED");
      expect(t.json.evaluation.triggeredRuleIds).toContain("DEHYDRATION_SEVERE");
    }
  });
});

describe("P2: 'No sé' y revisión manual", () => {
  it("'unsure' es una respuesta válida sin evidencia; al agotar el presupuesto → stopReason manual_review", async () => {
    const { consult, diagnose } = setup();
    let t = await consult({ patientBase: PATIENT, turnInput: { kind: "text", text: LUCAS_TEXT } });
    expect(t.json.nextQuestion.options.find((o: { value: unknown }) => o.value === null)).toBeTruthy();
    let guard = 0;
    while (t.json.nextQuestion && guard++ < 12) {
      t = await consult({ caseId: t.json.caseId, revision: t.json.revision, turnInput: { kind: "unsure", slot: t.json.nextQuestion.slot } });
      expect(t.status).toBe(200);
    }
    expect(t.json).toMatchObject({ stopReason: "manual_review", nextQuestion: null, evaluation: { needsManualReview: true } });
    const dx = await diagnose({ caseId: t.json.caseId, revision: t.json.revision, auditTrail: t.json.auditTrail, headSeal: t.json.headSeal });
    expect(dx.status).toBe(409);
  });

  it("el timer respiratorio pide la duración real del widget y normalMaxRpm es el máximo normal", async () => {
    const { consult } = setup();
    const t = await consult({ patientBase: PATIENT, turnInput: { kind: "text", text: "tiene 38,2 y tiene la nariz tapada, no se le hunden las costillas" } });
    expect(t.json.nextQuestion).toMatchObject({ slot: "respiratory_rate", widgetKind: "respiratory_timer", answerWith: "tap_counter", widget: { windowSeconds: 30, normalMaxRpm: 59 } });
    expect(t.json.nextQuestion.questionText).toContain("30 segundos");
  });
});
