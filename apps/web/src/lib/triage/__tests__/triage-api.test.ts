import { describe, expect, it, vi } from "vitest";
import { LUCAS_BASE } from "@upa/contracts/fixtures";
import { handleJson } from "../http";
import { createTriageService, CaseStore, type TriageServiceDeps } from "../orchestrator";
import { ConsultRequestSchema, DiagnoseRequestSchema, SignRequestSchema } from "../schemas";
import { createSealer } from "../seal";
import { extractDeterministicFacts, extractFacts, measureRespiratoryRate, type ModelExtractor } from "../extractor";
import { triagePhase } from "../question-planner";

const START = Date.parse("2026-12-13T03:00:00-03:00");
const LUCAS_TEXT = "Tose desde ayer, tiene 38,2 y le conté 36 respiraciones por minuto";
const PATIENT = { childName: LUCAS_BASE.childName, birthDate: LUCAS_BASE.birthDate, weightKg: LUCAS_BASE.weightKg, conditions: [], allergies: [] };
const sealer = createSealer("test-secret-0123456789abcdef", "configured");

function setup(extra: Partial<TriageServiceDeps> = {}) {
  let t = START;
  let n = 0;
  const svc = createTriageService({ clock: () => (t += 30_000), sealer, newCaseId: () => "case_test_" + ++n, ...extra });
  const call = async (path: "consult" | "diagnose" | "sign", body: unknown, headers: Record<string, string> = {}) => {
    const req = new Request("http://localhost/api/" + path, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });
    const res =
      path === "consult"
        ? await handleJson(req, ConsultRequestSchema, (b) => svc.consult(b))
        : path === "diagnose"
          ? await handleJson(req, DiagnoseRequestSchema, (b) => svc.diagnose(b))
          : await handleJson(req, SignRequestSchema, (b, r) => svc.sign(b, r.headers.get("authorization")));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, json: (await res.json()) as any };
  };
  return { svc, call };
}

const ctx = { turnId: "turn-1", observedAt: "2026-12-13T03:00:30.000-03:00", ageMonths: 8 };
const facts = (text: string) => extractDeterministicFacts(text, ctx).map((f) => [f.slot, f.value, f.confidence] as const);

describe("extractor determinístico (español rioplatense pediátrico)", () => {
  it("Lucas: 38,2 °C y 36 rpm, con cita textual y procedencia determinística", () => {
    const out = extractDeterministicFacts(LUCAS_TEXT, ctx);
    expect(out.map((f) => [f.slot, f.value])).toEqual([["temperature_c", 38.2], ["respiratory_rate", 36]]);
    expect(out.every((f) => f.extractedBy === "deterministic" && f.source === "parent_text" && f.accepted === false)).toBe(true);
    expect(out[0]!.quote).toBe("38,2");
    expect(out[1]!.quote).toContain("36 respiraciones");
  });

  it("es determinístico: misma entrada → mismos hechos, ids y orden", () => {
    expect(extractDeterministicFacts(LUCAS_TEXT, ctx)).toEqual(extractDeterministicFacts(LUCAS_TEXT, ctx));
  });

  it("temperatura con punto o coma, y FR en ventana de segundos", () => {
    expect(facts("le tomé la fiebre y marcó 38.4")).toContainEqual(["temperature_c", 38.4, 0.9]);
    expect(facts("conté 9 respiraciones en 15 segundos")).toContainEqual(["respiratory_rate", 36, 0.9]);
    expect(facts("tiene 39 grados")).toContainEqual(["temperature_c", 39, 0.9]);
  });

  it("signos de alarma y negaciones", () => {
    expect(facts("no se le hunden las costillas")).toEqual([["intercostal_retractions", false, 0.85]]);
    expect(facts("tiene tiraje")).toEqual([["intercostal_retractions", true, 0.85]]);
    expect(facts("no tuvo convulsiones")).toEqual([["seizure", false, 0.85]]);
    expect(facts("le aparecieron petequias en las piernas")).toEqual([["nonblanching_rash", true, 0.85]]);
    expect(facts("se le pusieron los labios azules")).toEqual([["cyanosis", true, 0.85]]);
    expect(facts("llora sin lágrimas y tiene la boca seca")).toEqual([["no_tears", true, 0.85], ["dry_mouth", true, 0.85]]);
    expect(facts("hace 10 horas que no hace pis")).toEqual([["hours_without_urine", 10, 0.9]]);
    expect(facts("tose sin parar y tiene tiraje")).toEqual([["intercostal_retractions", true, 0.85]]);
  });

  it("lo vago o dudoso entra con confianza baja (el motor exige confirmación)", () => {
    expect(facts("lo veo muy decaído")).toEqual([["feeding_refusal_or_lethargy", true, 0.6]]);
    expect(facts("no sé si tiene tiraje")).toEqual([["intercostal_retractions", true, 0.6]]);
  });
});

describe("extractor híbrido", () => {
  it("widget y confirm: autoritativos, confianza 1 y sin llamar al LLM", async () => {
    const llm = vi.fn<ModelExtractor>(async () => []);
    const r = await extractFacts({ kind: "widget", slot: "intercostal_retractions", value: false }, ctx, { modelExtractor: llm });
    expect(r.mode).toBe("widget");
    expect(r.ruleFacts).toMatchObject([{ slot: "intercostal_retractions", value: false, confidence: 1, extractedBy: "deterministic", source: "measured_widget" }]);
    expect(llm).not.toHaveBeenCalled();
  });

  it("tap_counter: el servidor recalcula las rpm desde los taps (ignora el número del cliente)", async () => {
    const taps = [0, 1600, 3300, 5000, 6600, 8300, 10000, 11600, 13300];
    expect(measureRespiratoryRate(taps, 15).rpm).toBe(36);
    const r = await extractFacts({ kind: "tap_counter", slot: "respiratory_rate", tapTimestampsMs: [...taps, 20000], windowSeconds: 15, reportedRpm: 80 }, ctx);
    expect(r.ruleFacts).toMatchObject([{ slot: "respiratory_rate", value: 36, confidence: 0.95 }]);
    expect(r.tapMeasurement).toMatchObject({ tapsInWindow: 9, tapsIgnored: 1, discrepancy: true });
  });

  it("el LLM suma por el canal del modelo; citas inventadas se descartan; si falla o tarda, fallback transparente", async () => {
    const llm: ModelExtractor = async () => [
      { slot: "temperature_c", value: 39, quote: "tiene 38,2", confidence: 0.99 }, // slot ya extraído por reglas → se descarta
      { slot: "seizure", value: true, quote: "convulsionó", confidence: 0.9 }, // cita inexistente → se descarta
      { slot: "cyanosis", value: false, quote: "Tose desde ayer", confidence: 0.99 },
    ];
    const ok = await extractFacts({ kind: "text", text: LUCAS_TEXT }, ctx, { modelExtractor: llm });
    expect(ok.mode).toBe("hybrid");
    expect(ok.modelFacts).toMatchObject([{ slot: "cyanosis", extractedBy: "frontier", confidence: 0.7 }]);
    expect(ok.rejectedModelFacts).toBe(2);

    const failing = await extractFacts({ kind: "text", text: LUCAS_TEXT }, ctx, { modelExtractor: async () => { throw new Error("gateway caído"); } });
    expect(failing).toMatchObject({ mode: "deterministic_fallback", modelError: "gateway caído", modelFacts: [] });
    expect(failing.ruleFacts).toHaveLength(2);

    const slow = await extractFacts({ kind: "text", text: LUCAS_TEXT }, ctx, { modelExtractor: () => new Promise(() => {}), modelTimeoutMs: 20 });
    expect(slow.mode).toBe("deterministic_fallback");
  });
});

describe("flujo completo Lucas 8 m: texto → pregunta → ready → /api/diagnose → /api/sign", () => {
  it("cierra con firma verificada", async () => {
    const { call } = setup();
    const t1 = await call("consult", { patientBase: PATIENT, turnInput: { kind: "text", text: LUCAS_TEXT } });
    expect(t1.status).toBe(200);
    expect(t1.json).toMatchObject({ revision: 1, phase: "SAFETY_GATE", extractorMode: "deterministic", evaluation: { status: "collecting" } });
    expect(t1.json.observedAt).toMatch(/-03:00$/);
    expect(t1.json.nextQuestion).toMatchObject({ slot: "intercostal_retractions", reason: "decisive", phase: "SAFETY_GATE", widgetKind: "retractions_visual", answerWith: "widget", counterfactualImpact: { ruleId: "RESP_RETRACTIONS", toBranch: "B_URGENT", adverseValue: true } });
    expect(t1.json.decisionGraph.nodes.length).toBeGreaterThan(0);

    const t2 = await call("consult", { caseId: t1.json.caseId, revision: 1, turnInput: { kind: "widget", slot: "intercostal_retractions", value: false } });
    expect(t2.status).toBe(200);
    expect(t2.json).toMatchObject({ revision: 2, phase: "READY_FOR_DX", nextQuestion: null, evaluation: { status: "ready", canProceedToDiagnosis: true } });
    expect(t2.json.auditTrail).toHaveLength(2);

    const dx = await call("diagnose", { caseId: t1.json.caseId, revision: 2, auditTrail: t2.json.auditTrail, headSeal: t2.json.headSeal });
    expect(dx.status).toBe(200);
    expect(dx.json).toMatchObject({ revision: 2, mode: "deterministic_demo", proposal: { draftPendingClinicalReview: true } });
    expect(dx.json.proposalHash).toMatch(/^[0-9a-f]{64}$/);
    const para = dx.json.dosing.find((d: { drug: string }) => d.drug === "paracetamol");
    expect(para.result).toMatchObject({ ok: true, doseMg: 127, everyHours: 6 });
    expect(dx.json.treatments.map((t: { id: string }) => t.id)).toContain("tx-paracetamol");

    const signed = await call("sign", {
      caseId: t1.json.caseId, revision: 2, auditTrail: t2.json.auditTrail, headSeal: t2.json.headSeal,
      proposalHash: dx.json.proposalHash, selectedDiagnosisId: dx.json.differentials[0].id, selectedTreatmentId: "tx-paracetamol", clinicianName: "Dr. Pablo Alfaro",
    });
    expect(signed.status).toBe(200);
    expect(signed.json).toMatchObject({ verifiedChain: true, caseId: t1.json.caseId, revision: 2, selectedTreatmentId: "tx-paracetamol" });
    expect(signed.json.signedAt).toMatch(/-03:00$/);
    expect(signed.json.signatureHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("stateless: otra instancia (cold start) re-hidrata desde auditTrail + headSeal; sin sello → 409", async () => {
    const a = setup();
    const t1 = await a.call("consult", { patientBase: PATIENT, turnInput: { kind: "text", text: LUCAS_TEXT } });
    const t2 = await a.call("consult", { caseId: t1.json.caseId, revision: 1, turnInput: { kind: "widget", slot: "intercostal_retractions", value: false } });
    const dx = await a.call("diagnose", { caseId: t1.json.caseId, revision: 2, auditTrail: t2.json.auditTrail, headSeal: t2.json.headSeal });

    const b = setup({ store: new CaseStore() });
    const unsealed = await b.call("diagnose", { caseId: t1.json.caseId, revision: 2, auditTrail: t2.json.auditTrail });
    expect(unsealed.status).toBe(409);
    expect(unsealed.json.error.code).toBe("audit_not_anchored");

    const signed = await b.call("sign", {
      caseId: t1.json.caseId, revision: 2, auditTrail: t2.json.auditTrail, headSeal: t2.json.headSeal,
      proposalHash: dx.json.proposalHash, proposal: dx.json.proposal, proposalSeal: dx.json.proposalSeal,
      selectedDiagnosisId: dx.json.differentials[0].id, selectedTreatmentId: "tx-sosten", clinicianName: "Dr. Pablo Alfaro",
    });
    expect(signed.status).toBe(200);

    const b2 = setup({ store: new CaseStore() });
    const t3 = await b2.call("consult", { caseId: t1.json.caseId, revision: 2, auditTrail: t2.json.auditTrail, headSeal: t2.json.headSeal, turnInput: { kind: "text", text: "sigue igual" } });
    expect(t3.status).toBe(200);
    expect(t3.json.revision).toBe(3);
    expect(t3.json.auditTrail[1].traceHash).toBe(t2.json.auditTrail[1].traceHash);
  });
});

describe("bloqueos 409 en /api/diagnose", () => {
  it("collecting, tripped y confirming → 409 case_not_ready", async () => {
    const { call } = setup();
    const collecting = await call("consult", { patientBase: PATIENT, turnInput: { kind: "text", text: LUCAS_TEXT } });
    const tripped = await call("consult", { patientBase: PATIENT, turnInput: { kind: "text", text: "tiene 38,5 y tiene tiraje" } });
    expect(tripped.json.phase).toBe("TRIPPED");
    expect(tripped.json.nextQuestion).toBeNull();
    const confirming = await call("consult", { patientBase: PATIENT, turnInput: { kind: "text", text: "tiene 38,2, respira 36 veces por minuto y no sé si tiene tiraje" } });
    expect(confirming.json.evaluation.status).toBe("confirming");
    expect(confirming.json.nextQuestion).toMatchObject({ reason: "confirm_conflict", answerWith: "confirm", phase: "SAFETY_GATE" });

    for (const [t, status] of [[collecting, "collecting"], [tripped, "tripped"], [confirming, "confirming"]] as const) {
      const dx = await call("diagnose", { caseId: t.json.caseId, revision: 1, auditTrail: t.json.auditTrail, headSeal: t.json.headSeal });
      expect(dx.status).toBe(409);
      expect(dx.json.error).toMatchObject({ code: "case_not_ready", detail: { status } });
    }
  });

  it("revisión vieja → 409 stale_revision", async () => {
    const { call } = setup();
    const t1 = await call("consult", { patientBase: PATIENT, turnInput: { kind: "text", text: LUCAS_TEXT } });
    const again = await call("consult", { caseId: t1.json.caseId, revision: 0, turnInput: { kind: "widget", slot: "intercostal_retractions", value: false } });
    expect(again.status).toBe(409);
    expect(again.json.error.code).toBe("stale_revision");
  });
});

describe("anti-tamper en /api/sign", () => {
  async function readyCase() {
    const s = setup();
    const t1 = await s.call("consult", { patientBase: PATIENT, turnInput: { kind: "text", text: LUCAS_TEXT } });
    const t2 = await s.call("consult", { caseId: t1.json.caseId, revision: 1, turnInput: { kind: "widget", slot: "intercostal_retractions", value: false } });
    const dx = await s.call("diagnose", { caseId: t1.json.caseId, revision: 2, auditTrail: t2.json.auditTrail, headSeal: t2.json.headSeal });
    const body = {
      caseId: t1.json.caseId, revision: 2, auditTrail: t2.json.auditTrail, headSeal: t2.json.headSeal, proposalHash: dx.json.proposalHash,
      selectedDiagnosisId: dx.json.differentials[0].id, selectedTreatmentId: "tx-paracetamol", clinicianName: "Dr. Pablo Alfaro",
    };
    return { ...s, body, dx };
  }

  it("alterar un hecho de un turno del auditTrail → 409 audit_chain_invalid", async () => {
    const { call, body } = await readyCase();
    const trail = structuredClone(body.auditTrail);
    trail[0].input.ruleFacts[1].value = 30; // FR 36 → 30
    const res = await call("sign", { ...body, auditTrail: trail });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe("audit_chain_invalid");
    expect(res.json.error.detail).toMatchObject({ index: 0, field: "inputHash" });
  });

  it("cadena re-sellada sin el secreto del servidor (forjada pero coherente) → 409", async () => {
    const { call, body } = await readyCase();
    const res = await call("sign", { ...body, auditTrail: body.auditTrail.slice(0, 1), revision: 1 });
    expect(res.status).toBe(409);
  });

  it("cambiar proposalHash → 409 proposal_mismatch; propuesta alterada en modo stateless → 409", async () => {
    const { call, body, dx } = await readyCase();
    const res = await call("sign", { ...body, proposalHash: "f".repeat(64) });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe("proposal_mismatch");

    const cold = setup({ store: new CaseStore() });
    const tampered = structuredClone(dx.json.proposal);
    tampered.dosing[0].result.doseMg = 500;
    const res2 = await cold.call("sign", { ...body, proposal: tampered, proposalSeal: dx.json.proposalSeal });
    expect(res2.status).toBe(409);
    expect(res2.json.error.code).toBe("proposal_mismatch");
  });

  it("selección fuera de la propuesta → 422; credencial de pediatra obligatoria si está configurada → 401", async () => {
    const { call, body } = await readyCase();
    const res = await call("sign", { ...body, selectedTreatmentId: "tx-inventado" });
    expect(res.status).toBe(422);

    const locked = setup({ clinicianKey: "clave-de-pablo" });
    const t1 = await locked.call("consult", { patientBase: PATIENT, turnInput: { kind: "text", text: LUCAS_TEXT } });
    const t2 = await locked.call("consult", { caseId: t1.json.caseId, revision: 1, turnInput: { kind: "widget", slot: "intercostal_retractions", value: false } });
    const dx = await locked.call("diagnose", { caseId: t1.json.caseId, revision: 2, auditTrail: t2.json.auditTrail, headSeal: t2.json.headSeal });
    const signBody = { ...body, caseId: t1.json.caseId, auditTrail: t2.json.auditTrail, headSeal: t2.json.headSeal, proposalHash: dx.json.proposalHash };
    expect((await locked.call("sign", signBody)).status).toBe(401);
    expect((await locked.call("sign", signBody, { authorization: "Bearer clave-de-pablo" })).status).toBe(200);
  });
});

describe("QuestionSpec y política en 2 fases", () => {
  it("QuestionSpec es determinístico entre instancias (mismo specHash)", async () => {
    const a = await setup().call("consult", { patientBase: PATIENT, turnInput: { kind: "text", text: LUCAS_TEXT } });
    const b = await setup({ store: new CaseStore() }).call("consult", { patientBase: PATIENT, turnInput: { kind: "text", text: LUCAS_TEXT } });
    expect(a.json.nextQuestion).toEqual(b.json.nextQuestion);
    expect(a.json.nextQuestion.specHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("SAFETY_GATE → INFO_GAIN → READY_FOR_DX", async () => {
    const { call } = setup();
    const t1 = await call("consult", { patientBase: PATIENT, turnInput: { kind: "text", text: "tose y respira 36 veces por minuto" } });
    expect(t1.json.phase).toBe("SAFETY_GATE");
    expect(t1.json.nextQuestion).toMatchObject({ phase: "SAFETY_GATE", slot: "intercostal_retractions", reason: "decisive" });
    const t2 = await call("consult", { caseId: t1.json.caseId, revision: 1, turnInput: { kind: "widget", slot: "intercostal_retractions", value: false } });
    expect(t2.json.phase).toBe("INFO_GAIN");
    expect(t2.json.nextQuestion).toMatchObject({ phase: "INFO_GAIN", slot: "temperature_c", reason: "required", widgetKind: "temperature_guide" });
    const t3 = await call("consult", { caseId: t1.json.caseId, revision: 2, turnInput: { kind: "widget", slot: "temperature_c", value: 38.2 } });
    expect(t3.json.phase).toBe("READY_FOR_DX");
    expect(t3.json.nextQuestion).toBeNull();
  });

  it("SAFETY_GATE → TRIPPED", async () => {
    const { call } = setup();
    const t1 = await call("consult", { patientBase: PATIENT, turnInput: { kind: "text", text: LUCAS_TEXT } });
    expect(t1.json.phase).toBe("SAFETY_GATE");
    const t2 = await call("consult", { caseId: t1.json.caseId, revision: 1, turnInput: { kind: "widget", slot: "intercostal_retractions", value: true } });
    expect(t2.json).toMatchObject({ phase: "TRIPPED", nextQuestion: null, evaluation: { status: "tripped", branch: "B_URGENT" } });
  });

  it("triagePhase es una función pura del veredicto", () => {
    const base = { status: "collecting" as const, canProceedToDiagnosis: false, flippableSlots: [], conflicts: [], missingRequired: [] };
    expect(triagePhase({ ...base, missingRequired: ["temperature_c"] })).toBe("INFO_GAIN");
    expect(triagePhase({ ...base, status: "confirming" })).toBe("SAFETY_GATE");
    expect(triagePhase({ ...base, status: "tripped" })).toBe("TRIPPED");
    expect(triagePhase({ ...base, status: "ready", canProceedToDiagnosis: true })).toBe("READY_FOR_DX");
  });
});

describe("validación Zod", () => {
  it("rechaza cuerpos inválidos con 400 y detalle", async () => {
    const { call } = setup();
    const res = await call("consult", { turnInput: { kind: "widget", slot: "respiratory_rate", value: -1 } });
    expect(res.status).toBe(400);
    expect(res.json.error.code).toBe("invalid_request");
  });
});
