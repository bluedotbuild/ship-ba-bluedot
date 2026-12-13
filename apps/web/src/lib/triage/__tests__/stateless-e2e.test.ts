import { describe, expect, it } from "vitest";
import { LUCAS_BASE } from "@upa/contracts/fixtures";
import { handleJson } from "../http";
import { createTriageService, CaseStore, type TriageServiceDeps } from "../orchestrator";
import { ConsultRequestSchema, DiagnoseRequestSchema, SignRequestSchema } from "../schemas";
import { createSealer, sealerFromEnv } from "../seal";
import type { DiagnosisModel } from "../diagnosis";

const START = Date.parse("2026-12-13T03:00:00-03:00");
const PATIENT = { childName: LUCAS_BASE.childName, birthDate: LUCAS_BASE.birthDate, weightKg: LUCAS_BASE.weightKg, conditions: [], allergies: [] };
let t = START;

/** Cada llamada = una instancia serverless nueva (store vacío) con UPA_AUDIT_SECRET compartido, como en Vercel producción. */
function coldInstance(extra: Partial<TriageServiceDeps> = {}) {
  return createTriageService({ clock: () => (t += 30_000), store: new CaseStore(), sealer: sealerFromEnv({ NODE_ENV: "production", UPA_AUDIT_SECRET: "vercel-shared-secret-0123456789" }), ...extra });
}

async function call(svc: ReturnType<typeof createTriageService>, path: "consult" | "diagnose" | "sign", body: unknown) {
  const req = new Request("http://localhost/api/" + path, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  const res =
    path === "consult"
      ? await handleJson(req, ConsultRequestSchema, (b) => svc.consult(b))
      : path === "diagnose"
        ? await handleJson(req, DiagnoseRequestSchema, (b) => svc.diagnose(b))
        : await handleJson(req, SignRequestSchema, (b, r) => svc.sign(b, r.headers.get("authorization")));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, json: (await res.json()) as any };
}

const llm: DiagnosisModel = {
  id: "gateway:test-model",
  async run() {
    return { rankedDifferentialIds: ["dx-bronquiolitis-leve", "dx-otitis-media"], likelihoods: [{ id: "dx-bronquiolitis-leve", level: "alta" }, { id: "dx-otitis-media", level: "media" }] };
  },
};

describe("flujo real stateless en Vercel: consult → consult → diagnose → sign, cada request en otra instancia", () => {
  it("con UPA_AUDIT_SECRET re-hidrata en cada instancia fría (sin 404 ni 409)", async () => {
    const t1 = await call(coldInstance(), "consult", { patientBase: PATIENT, turnInput: { kind: "text", text: "Tose desde ayer, tiene 38,2 y le conté 36 respiraciones por minuto" } });
    expect(t1.status).toBe(200);
    expect(t1.json.sealMode).toBe("configured");
    const t2 = await call(coldInstance(), "consult", { caseId: t1.json.caseId, revision: 1, turnInput: { kind: "widget", slot: "intercostal_retractions", value: false }, auditTrail: t1.json.auditTrail, headSeal: t1.json.headSeal });
    expect(t2.status).toBe(200);
    expect(t2.json.phase).toBe("READY_FOR_DX");

    const dx = await call(coldInstance({ diagnosisModel: llm }), "diagnose", { caseId: t1.json.caseId, revision: 2, auditTrail: t2.json.auditTrail, headSeal: t2.json.headSeal, bankAnswers: [{ questionId: "q-silbido", answer: "yes", source: "pregunta" }] });
    expect(dx.status).toBe(200);
    expect(dx.json.mode).toBe("llm");
    expect(dx.json.differentials[0]).toMatchObject({ id: "dx-bronquiolitis-leve", level: "alta" });
    // Top 3 exacto; los mustNotMiss que el LLM no eligió quedan «a descartar», sin nivel inventado.
    expect(dx.json.differentials).toHaveLength(3);
    const neumonia = dx.json.differentials.find((d: { id: string }) => d.id === "dx-neumonia");
    if (neumonia) expect(neumonia).toMatchObject({ mustNotMiss: true });
    else expect(dx.json.ruleOut.map((r: { id: string }) => r.id)).toContain("dx-neumonia");
    // La evidencia del banco de Jev viaja en la propuesta (y por lo tanto en el proposalHash que se firma).
    expect(dx.json.jev.bankAnswers).toEqual([{ questionId: "q-silbido", answer: "yes", source: "pregunta" }]);
    // Un plan por diagnóstico, siempre con un tratamiento del catálogo aplicable.
    const txIds = dx.json.treatments.map((x: { id: string }) => x.id);
    expect(dx.json.plans.map((p: { diagnosisId: string }) => p.diagnosisId)).toEqual(dx.json.differentials.map((d: { id: string }) => d.id));
    for (const p of dx.json.plans) expect(txIds).toContain(p.treatmentId);
    const neumoniaPlan = dx.json.plans.find((p: { diagnosisId: string }) => p.diagnosisId === "dx-neumonia");
    if (neumoniaPlan) expect(neumoniaPlan.treatmentId).toBe("tx-control-presencial");
    expect(dx.json.plans.find((p: { diagnosisId: string }) => p.diagnosisId === "dx-bronquiolitis-leve").treatmentId).toBe("tx-paracetamol");

    const plan = dx.json.plans[0];
    const signed = await call(coldInstance(), "sign", {
      caseId: t1.json.caseId, revision: 2, auditTrail: t2.json.auditTrail, headSeal: t2.json.headSeal,
      proposalHash: dx.json.proposalHash, proposal: dx.json.proposal, proposalSeal: dx.json.proposalSeal,
      selectedDiagnosisId: plan.diagnosisId, selectedTreatmentId: plan.treatmentId, clinicianName: "Dr. Pablo Alfaro",
    });
    expect(signed.status).toBe(200);
    expect(signed.json).toMatchObject({ verifiedChain: true, selectedDiagnosisId: "dx-bronquiolitis-leve", selectedTreatmentId: "tx-paracetamol" });
  });

  it("sin UPA_AUDIT_SECRET (sello efímero) un cold start no acepta cadenas que no emitió: 409", async () => {
    const eph = () => createTriageService({ clock: () => (t += 30_000), store: new CaseStore(), sealer: sealerFromEnv({ NODE_ENV: "production" }) });
    const t1 = await call(eph(), "consult", { patientBase: PATIENT, turnInput: { kind: "text", text: "Tose desde ayer, tiene 38,2 y le conté 36 respiraciones por minuto" } });
    expect(t1.json.sealMode).toBe("ephemeral");
    const r = await call(eph(), "consult", { caseId: t1.json.caseId, revision: 1, turnInput: { kind: "widget", slot: "intercostal_retractions", value: false }, auditTrail: t1.json.auditTrail, headSeal: t1.json.headSeal });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe("audit_not_anchored");
  });

  it("una cadena alterada se rechaza aunque traiga un sello válido", async () => {
    const t1 = await call(coldInstance(), "consult", { patientBase: PATIENT, turnInput: { kind: "text", text: "Tose desde ayer, tiene 38,2 y le conté 36 respiraciones por minuto" } });
    const forged = structuredClone(t1.json.auditTrail);
    forged[0].input.ruleFacts[0].value = 36.5;
    const r = await call(coldInstance(), "consult", { caseId: t1.json.caseId, revision: 1, turnInput: { kind: "widget", slot: "intercostal_retractions", value: false }, auditTrail: forged, headSeal: t1.json.headSeal });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe("audit_chain_invalid");
  });

  it("con UPA_AUDIT_SECRET el sello sigue siendo obligatorio entre instancias", async () => {
    const sealer = createSealer("test-secret-0123456789abcdef", "configured");
    const a = coldInstance({ sealer });
    const t1 = await call(a, "consult", { patientBase: PATIENT, turnInput: { kind: "text", text: "Tose desde ayer, tiene 38,2 y le conté 36 respiraciones por minuto" } });
    const r = await call(coldInstance({ sealer }), "consult", { caseId: t1.json.caseId, revision: 1, turnInput: { kind: "widget", slot: "intercostal_retractions", value: false }, auditTrail: t1.json.auditTrail });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe("audit_not_anchored");
  });
});

