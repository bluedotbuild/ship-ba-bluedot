import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LUCAS_CONSULT_TEXT } from "@upa/contracts/fixtures";
import { PEDIATRIC_PROTOCOL, verifyCaseAuditChain } from "@upa/triage-core";
import { handleJson } from "@/lib/triage/http";
import { CaseStore, createTriageService, type TriageService } from "@/lib/triage/orchestrator";
import { ConsultRequestSchema, DiagnoseRequestSchema, SignRequestSchema, type TurnInputRequest } from "@/lib/triage/schemas";
import { createSealer } from "@/lib/triage/seal";
import { demoCase } from "../demo-cases";
import { planNextQuestion, type QuestionSpec } from "../question-spec";
import {
  applyServerTurn,
  buildConsultBody,
  consultOnline,
  diagnoseOnline,
  prepareTurn,
  commitTurn,
  signOnline,
  startSession,
  ONLINE_TIMEOUT_MS,
  ONLINE_TIMEOUTS_MS,
  localAlarmMissedByServer,
  verifyProposal,
  type Session,
  type TurnMeta,
} from "../session";
import { webVerifyChain } from "../webcrypto";
import { extractFactsEs } from "../extract-es";

/**
 * Wire contract REAL: las funciones cliente de session.ts contra los handlers reales de /api/consult, /api/diagnose
 * y /api/sign (handleJson + Zod + orquestador), con fetch redirigido en memoria. Nada mockeado del lado server.
 */
const sealer = createSealer("wire-contract-secret-0123456789", "configured");
const newService = () => createTriageService({ sealer, store: new CaseStore() });

interface Call {
  readonly path: string;
  readonly body: unknown;
  readonly status: number;
}

let svc: TriageService;
let calls: Call[];

function route(path: string, req: Request): Promise<Response> {
  if (path === "/api/consult") return handleJson(req, ConsultRequestSchema, (b) => svc.consult(b));
  if (path === "/api/diagnose") return handleJson(req, DiagnoseRequestSchema, (b) => svc.diagnose(b));
  if (path === "/api/sign") return handleJson(req, SignRequestSchema, (b, r) => svc.sign(b, r.headers.get("authorization")));
  return Promise.resolve(new Response("not found", { status: 404 }));
}

beforeEach(() => {
  svc = newService();
  calls = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "null")) as unknown;
    const res = await route(input, new Request("http://localhost" + input, { method: "POST", body: init?.body ?? null, headers: init?.headers }));
    calls.push({ path: input, body, status: res.status });
    return res;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function onlineTurn(session: Session, wire: TurnInputRequest, meta: TurnMeta, skipped?: Session["skipped"]): Promise<Session> {
  const res = await consultOnline(session, wire);
  if (!res.ok) throw new Error("consult falló: " + res.reason + " " + (res.message ?? ""));
  const applied = await applyServerTurn(session, res.data, meta, res.ms, skipped);
  if (!applied.ok) throw new Error("applyServerTurn rechazó: " + applied.reason);
  return applied.session;
}

/** Respuesta benigna (no dispara reglas) para cada control del QuestionCard. */
function benignAnswer(q: QuestionSpec): TurnInputRequest {
  if (q.slot === "age_months") throw new Error("age_months nunca se pregunta");
  if (q.control === "respiratory_rate_timer") return { kind: "tap_counter", slot: "respiratory_rate", tapTimestampsMs: [0, 1900, 3800, 5700, 7600, 9500, 11400, 13300], windowSeconds: 15, reportedRpm: 32 };
  if (q.control === "temperature") return { kind: "widget", slot: q.slot, value: 38.2 };
  if (q.control === "number") return { kind: "widget", slot: q.slot, value: q.slot === "hours_without_urine" ? 4 : 12 };
  return { kind: "widget", slot: q.slot, value: false };
}

async function lucasReady(): Promise<Session> {
  let s = startSession(demoCase("lucas"), Date.now());
  s = await onlineTurn(s, { kind: "text", text: LUCAS_CONSULT_TEXT }, { kind: "text", title: "Relato" });
  for (let i = 0; i < 8 && !s.result.evaluation.canProceedToDiagnosis; i++) {
    const q = planNextQuestion(s.result.evaluation, s.skipped);
    if (!q) break;
    s = await onlineTurn(s, benignAnswer(q), { kind: "answer", title: q.label });
  }
  return s;
}

describe("Online · /api/consult wire contract", () => {
  it("primer turno: body válido para ConsultRequestSchema, sin caseId (lo asigna el server) y con patientBase ISO", () => {
    const s = startSession(demoCase("lucas"), Date.now());
    const body = buildConsultBody(s, { kind: "text", text: "tiene 38,5" });
    expect(ConsultRequestSchema.safeParse(body).success).toBe(true);
    expect(body).not.toHaveProperty("caseId");
    expect(body.revision).toBe(0);
    expect(body.patientBase?.birthDate).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(body.patientBase).not.toHaveProperty("ageMonths");
  });

  it("timeouts por endpoint ≥ presupuesto del LLM en el server (extractor 6 s, diagnóstico 10 s) + margen", () => {
    expect(ONLINE_TIMEOUT_MS).toBe(8000);
    expect(ONLINE_TIMEOUTS_MS.diagnose).toBeGreaterThan(10000);
  });

  it("Lucas completo: 0 HTTP 4xx/5xx, paridad decisionHash local = server, cadena traceHash verificada con WebCrypto", async () => {
    const s = await lucasReady();
    expect(s.result.evaluation.canProceedToDiagnosis).toBe(true);
    expect(s.result.evaluation.branch).toBe("C_READY_FOR_DX");
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls.every((c) => c.status === 200)).toBe(true);
    for (const c of calls) expect(ConsultRequestSchema.safeParse(c.body).success).toBe(true);
    // Desde el 2.º turno viajan auditTrail + headSeal (re-hidratación stateless).
    for (const c of calls.slice(1)) {
      const b = c.body as { caseId: string; auditTrail: unknown[]; headSeal: string; revision: number };
      expect(b.caseId).toMatch(/^[A-Za-z0-9_-]{6,80}$/);
      expect(b.auditTrail.length).toBe(b.revision);
      expect(b.headSeal).toMatch(/^[0-9a-f]{64}$/);
    }
    // Cada turno quedó Online con paridad verificada (nunca fallback).
    for (const entry of s.log) {
      expect(entry.transport.mode).toBe("online");
      if (entry.transport.mode === "online") {
        expect(entry.transport.parity.localDecisionHash).toBe(entry.transport.parity.serverDecisionHash);
        expect(entry.transport.parity.web).toBe("ok");
      }
    }
    // La sesión ES la cadena del server, re-verificable de punta a punta.
    expect(s.online?.auditTrail.every((t) => t.ranOn === "server")).toBe(true);
    expect(verifyCaseAuditChain(s.state.audit, { protocol: PEDIATRIC_PROTOCOL, expectedHeadHash: s.online!.headHash }).ok).toBe(true);
    expect((await webVerifyChain(s.state.audit, s.online!.headHash)).ok).toBe(true);
    expect(s.state.headHash).toBe(s.online!.headHash);
  });

  it("re-hidratación stateless: un cold start (instancia nueva, misma UPA_AUDIT_SECRET) sigue el caso con auditTrail + headSeal", async () => {
    let s = startSession(demoCase("lucas"), Date.now());
    s = await onlineTurn(s, { kind: "text", text: LUCAS_CONSULT_TEXT }, { kind: "text", title: "Relato" });
    svc = newService(); // cold start: store vacío
    const q = planNextQuestion(s.result.evaluation, s.skipped)!;
    const next = await onlineTurn(s, benignAnswer(q), { kind: "answer", title: q.label });
    expect(next.state.seq).toBe(2);
    expect(next.online?.caseId).toBe(s.online?.caseId);
    expect(calls.map((c) => c.status)).toEqual([200, 200]);
  });

  it("caso neonatal: el circuit breaker del server dispara Urgencia en el primer turno y el browser lo verifica igual", async () => {
    let s = startSession(demoCase("neonatal"), Date.now());
    s = await onlineTurn(s, { kind: "text", text: demoCase("neonatal").consultText }, { kind: "text", title: "Relato" });
    expect(s.result.evaluation.status).toBe("tripped");
    expect(s.result.evaluation.triggeredRuleIds).toContain("FEVER_NEONATAL");
    expect(s.log[0]?.transport.mode).toBe("online");
    expect(calls.map((c) => c.status)).toEqual([200]);
  });

  it("una respuesta del server alterada (decisión cambiada) se rechaza en el browser: nunca se adopta", async () => {
    const s = startSession(demoCase("lucas"), Date.now());
    const res = await consultOnline(s, { kind: "text", text: LUCAS_CONSULT_TEXT });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const forged = JSON.parse(JSON.stringify(res.data)) as { auditTrail: { decision: { status: string } }[]; evaluation: { decisionHash: string } };
    forged.auditTrail[0]!.decision.status = "ready";
    const applied = await applyServerTurn(s, forged, { kind: "text", title: "Relato" }, 0);
    expect(applied.ok).toBe(false);
    const wrongHash = JSON.parse(JSON.stringify(res.data)) as { evaluation: { decisionHash: string } };
    wrongHash.evaluation.decisionHash = "0".repeat(64);
    const applied2 = await applyServerTurn(s, wrongHash, { kind: "text", title: "Relato" }, 0);
    expect(applied2.ok).toBe(false);
    if (!applied2.ok) expect(applied2.reason).toContain("paridad rota");
  });

  it("una cadena reenviada con headSeal inválido → 409 audit_not_anchored (fallback, no 400)", async () => {
    let s = startSession(demoCase("lucas"), Date.now());
    s = await onlineTurn(s, { kind: "text", text: LUCAS_CONSULT_TEXT }, { kind: "text", title: "Relato" });
    svc = newService();
    const res = await consultOnline({ ...s, online: { ...s.online!, headSeal: "f".repeat(64) } }, { kind: "unsure", slot: "intercostal_retractions" });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(409);
      expect(res.code).toBe("audit_not_anchored");
    }
  });
});

describe("Online · red de seguridad y verificación en el browser", () => {
  it("si el extractor local ve una alarma que el server no vio, se detecta para conservar la urgencia local", async () => {
    const text = "Tiene 38,2, 36 rpm, sin tiraje. Se pone azul.";
    const s = startSession(demoCase("lucas"), Date.now());
    const prepared = prepareTurn(s, extractFactsEs(text), "text");
    const server = await onlineTurn(s, { kind: "text", text }, { kind: "text", title: "Relato" });
    const missed = localAlarmMissedByServer(prepared.result.evaluation, server.result.evaluation);
    // Hoy el extractor del server no reconoce «se pone azul»; el local sí (RESP_CYANOSIS). Si se unifican, actualizar.
    expect(prepared.result.evaluation.status).toBe("tripped");
    expect(server.result.evaluation.status).not.toBe("tripped");
    expect(missed).toEqual(["RESP_CYANOSIS"]);
    expect(localAlarmMissedByServer({ status: "tripped", triggeredRuleIds: ["RESP_CYANOSIS"] }, { status: "ready" })).toEqual(["RESP_CYANOSIS"]);
    expect(localAlarmMissedByServer({ status: "tripped", triggeredRuleIds: ["X"] }, { status: "tripped" })).toBeNull();
  });

  it("sin WebCrypto no se adopta el turno Online (fallback), aunque el sha256 puro verifique", async () => {
    const s = startSession(demoCase("lucas"), Date.now());
    const res = await consultOnline(s, { kind: "text", text: LUCAS_CONSULT_TEXT });
    if (!res.ok) throw new Error(res.reason);
    vi.stubGlobal("crypto", { getRandomValues: (a: Uint8Array) => a });
    const applied = await applyServerTurn(s, res.data, { kind: "text", title: "Relato" }, 0);
    expect(applied.ok).toBe(false);
  });

  it("una propuesta alterada (o de otra revisión) se rechaza: proposalHash se recalcula en el browser", async () => {
    const s = await lucasReady();
    const dx = await diagnoseOnline(s.online!);
    if (!dx.ok) throw new Error(dx.reason);
    expect(verifyProposal(s.online!, dx.data).ok).toBe(true);
    const forged = JSON.parse(JSON.stringify(dx.data)) as { proposal: { differentials: { label: string }[] } };
    forged.proposal.differentials[0]!.label = "Diagnóstico inventado";
    expect(verifyProposal(s.online!, forged).ok).toBe(false);
    expect(verifyProposal({ ...s.online!, revision: s.online!.revision + 1 }, dx.data).ok).toBe(false);
  });
});

describe("Online · /api/diagnose + /api/sign wire contract", () => {
  it("diagnose → sign con payload exacto de SignRequestSchema; tras cold start re-hidrata con auditTrail + headSeal + proposalSeal", async () => {
    const s = await lucasReady();
    const link = s.online!;
    const dx = await diagnoseOnline(link);
    expect(dx.ok).toBe(true);
    if (!dx.ok) return;
    expect(DiagnoseRequestSchema.safeParse(calls[calls.length - 1]!.body).success).toBe(true);
    expect(dx.data.revision).toBe(link.revision);
    expect(dx.data.proposalHash).toMatch(/^[0-9a-f]{64}$/);
    expect(dx.data.differentials.length).toBeGreaterThan(0);
    expect(dx.data.dosing.length).toBeGreaterThan(0);

    svc = newService(); // la firma cae en otra instancia
    const selection = { selectedDiagnosisId: dx.data.differentials[0]!.id, selectedTreatmentId: dx.data.treatments[0]!.id, clinicianName: "Dr. Pablo Alfaro" };
    const signed = await signOnline(link, dx.data, selection);
    expect(SignRequestSchema.safeParse(calls[calls.length - 1]!.body).success).toBe(true);
    expect(signed.ok).toBe(true);
    if (signed.ok) {
      expect(signed.data.verifiedChain).toBe(true);
      expect(signed.data.proposalHash).toBe(dx.data.proposalHash);
      expect(signed.data.revision).toBe(link.revision);
    }
  });

  it("firma sobre una revisión desactualizada → 409 del server (el caso avanzó después de la propuesta)", async () => {
    const s = await lucasReady();
    const dx = await diagnoseOnline(s.online!);
    if (!dx.ok) throw new Error(dx.reason);
    const advanced = await onlineTurn(s, { kind: "text", text: "sigue con tos" }, { kind: "text", title: "Relato extra" });
    expect(advanced.state.seq).toBe(s.state.seq + 1);
    const res = await signOnline(advanced.online!, dx.data, { selectedDiagnosisId: dx.data.differentials[0]!.id, selectedTreatmentId: dx.data.treatments[0]!.id, clinicianName: "Dr. Pablo Alfaro" });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(409);
      expect(res.code).toBe("stale_revision");
    }
  });
});

describe("Offline · 0 requests de red", () => {
  it("startSession + turnos locales no llaman a fetch", () => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    let s = startSession(demoCase("lucas"), Date.now());
    const prepared = prepareTurn(s, [{ slot: "temperature_c", value: 38.2, confidence: 0.95, quote: "38,2", source: "measured_widget" }], "answer");
    s = commitTurn(s, prepared, [], { kind: "answer", title: "t" }, { mode: "local" });
    expect(s.state.seq).toBe(2);
    expect(s.online).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });
});
