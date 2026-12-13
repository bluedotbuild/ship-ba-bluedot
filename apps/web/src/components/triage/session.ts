import type { Branch, FactSlotId, PatientBase, SlotObservation } from "@upa/contracts";
import {
  canonicalJson,
  createCaseState,
  evaluateWithCounterfactuals,
  mergeRuleAndModelFacts,
  PEDIATRIC_PROTOCOL,
  protocolSha256,
  reduceTurn,
  sha256Hex,
  verifyCaseAuditChain,
  type AuditTurn,
  type CaseState,
  type TriageStatus,
  type TurnInput,
  type TurnResult,
} from "@upa/triage-core";
import { z } from "zod";
import type { ConsultTurnResponse, DiagnoseResponse, SignResponse } from "@/lib/triage/orchestrator";
import {
  AuditTrailSchema,
  CaseIdSchema,
  type ConsultRequestBody,
  type DiagnoseRequestBody,
  type PatientBaseInput,
  type SignRequestBody,
  type TurnInputRequest,
} from "@/lib/triage/schemas";
import { patientBaseFor, type DemoCase } from "./demo-cases";
import type { ObservationDraft } from "./extract-es";
import { webCryptoAvailable, webVerifyChain } from "./webcrypto";

/** Verificación de paridad de un turno Online: lo que devolvió el server re-calculado en el browser. */
export interface OnlineParity {
  /** decisionHash que devolvió /api/consult. */
  readonly serverDecisionHash: string;
  /** decisionHash del motor local (@upa/triage-core en el browser) sobre los MISMOS hechos sellados por el server. */
  readonly localDecisionHash: string;
  /** head de la cadena traceHash que devolvió el server. */
  readonly serverTraceHash: string;
  /** verifyCaseAuditChain local: hashes + re-ejecución del motor turno a turno. */
  readonly chainTurns: number;
  /** Segunda opinión obligatoria: crypto.subtle.digest sobre toda la cadena desde el génesis (sin WebCrypto no se adopta). */
  readonly web: "ok";
  /** Hechos que solo extrajo el LLM del server (re-evaluados igual por el motor local). */
  readonly modelFacts: number;
}

/** Cómo viajó el turno. En TODOS los casos la decisión que se muestra es la de @upa/triage-core corriendo en el browser. */
export type Transport =
  | { readonly mode: "local" }
  /** Solo se adopta un turno Online si la paridad verifica completa: si no, es fallback. */
  | { readonly mode: "online"; readonly parity: OnlineParity; readonly extractorMode: string; readonly sealMode: string; readonly latencyMs: number }
  | { readonly mode: "fallback"; readonly reason: string };

export interface TurnLogEntry {
  readonly seq: number;
  readonly turnId: string;
  readonly kind: "base" | "text" | "answer" | "skip";
  readonly title: string;
  readonly facts: readonly ObservationDraft[];
  readonly status: TriageStatus;
  readonly branch: Branch | null;
  readonly decisionHash: string;
  readonly traceHash: string;
  readonly evaluationMs: number;
  readonly transport: Transport;
}

/** Vínculo con el caso del server (modo Online): todo lo necesario para re-hidratarlo stateless tras un cold start. */
export interface OnlineLink {
  readonly caseId: string;
  readonly revision: number;
  readonly auditTrail: readonly AuditTurn[];
  readonly headHash: string;
  readonly headSeal: string;
  readonly sealMode: string;
}

export interface Session {
  /** Id estable de la sesión de UI (no cambia cuando el server asigna su caseId en el primer turno Online). */
  readonly uiKey: string;
  readonly demo: DemoCase;
  readonly state: CaseState;
  readonly result: TurnResult;
  readonly log: readonly TurnLogEntry[];
  /** Slots que el padre contestó «No sé»: no se vuelven a preguntar; quedan para Pablo. */
  readonly skipped: readonly FactSlotId[];
  /** Caso vivo en el server (null en Offline, antes del primer turno Online o tras un fallback). */
  readonly online: OnlineLink | null;
  /** Si un turno Online cayó a fallback, el caso sigue local (la cadena ya no es la del server) hasta Reiniciar. */
  readonly onlineLost: string | null;
}

export interface TurnMeta {
  readonly kind: TurnLogEntry["kind"];
  readonly title: string;
}

/** Instante del turno: reloj real con zona explícita (Z), siempre estrictamente creciente. */
function nextObservedAt(state: CaseState): string {
  const last = state.lastObservedAt ? Date.parse(state.lastObservedAt) : Number.NEGATIVE_INFINITY;
  return new Date(Math.max(Date.now(), last + 1)).toISOString();
}

function seal(drafts: readonly ObservationDraft[], turnId: string, observedAt: string): SlotObservation[] {
  return drafts.map((d, i) => ({
    id: turnId + ":" + d.slot + ":" + i,
    slot: d.slot,
    value: d.value,
    confidence: d.confidence,
    quote: d.quote,
    source: d.source,
    extractedBy: "deterministic",
    observedAt,
    turnId,
    accepted: false,
  }));
}

export interface PreparedTurn {
  readonly input: TurnInput;
  readonly result: TurnResult;
}

/** Corre el reducer puro sobre el turno (no muta la sesión). */
export function prepareTurn(session: Pick<Session, "state">, drafts: readonly ObservationDraft[], kind: TurnMeta["kind"]): PreparedTurn {
  const seq = session.state.seq + 1;
  const turnId = "t" + String(seq).padStart(2, "0") + "-" + kind;
  const observedAt = nextObservedAt(session.state);
  const input: TurnInput = { turnId, observedAt, ruleFacts: seal(drafts, turnId, observedAt), ranOn: "device" };
  return { input, result: reduceTurn(session.state, input) };
}

export function commitTurn(session: Session, prepared: PreparedTurn, drafts: readonly ObservationDraft[], meta: TurnMeta, transport: Transport, skipped?: readonly FactSlotId[]): Session {
  const { result } = prepared;
  const e = result.evaluation;
  const entry: TurnLogEntry = {
    seq: result.state.seq,
    turnId: result.audit.turnId,
    kind: meta.kind,
    title: meta.title,
    facts: drafts,
    status: e.status,
    branch: e.branch,
    decisionHash: e.decisionHash,
    traceHash: result.audit.traceHash,
    evaluationMs: e.evaluationMs,
    transport,
  };
  return { ...session, state: result.state, result, log: [...session.log, entry], skipped: skipped ?? session.skipped };
}

/** Caso nuevo: el turno 1 sella el perfil base (sin hechos) y ya deja el grafo inicial. */
export function startSession(demo: DemoCase, nowMs: number): Session {
  const base: PatientBase = patientBaseFor(demo, nowMs);
  const caseId = "demo-" + demo.id + "-" + nowMs.toString(36);
  const state = createCaseState({ caseId, base });
  const prepared = prepareTurn({ state }, [], "base");
  const empty = { uiKey: caseId, demo, state, result: prepared.result, log: [], skipped: [], online: null, onlineLost: null } satisfies Session;
  return commitTurn(empty, prepared, [], { kind: "base", title: "Perfil base: " + base.childName + ", " + base.ageMonths + " meses, " + base.weightKg + " kg" }, { mode: "local" });
}

/** Caso que siguió local después de un fallback Online: no se vuelve a mezclar con la cadena del server. */
export function markOnlineLost(session: Session, reason: string): Session {
  return { ...session, online: null, onlineLost: reason };
}

// ───────────────────────── wire contract con /api/consult, /api/diagnose y /api/sign ─────────────────────────

/**
 * Timeouts por endpoint (red caída o 5xx = fallback inmediato, sin esperar). Con AI_GATEWAY_API_KEY el LLM tarda
 * 1,5–4 s y el server le da hasta 6 s al extractor (y 15 s al diagnóstico) antes de su propio fallback
 * determinístico: el cliente espera ese presupuesto + margen de transporte para no perder la respuesta del server.
 */
export const ONLINE_TIMEOUTS_MS = { consult: 8000, diagnose: 14000, sign: 6000 } as const;
export const ONLINE_TIMEOUT_MS = ONLINE_TIMEOUTS_MS.consult;

export type OnlineCallResult<T> =
  | { readonly ok: true; readonly data: T; readonly ms: number }
  | { readonly ok: false; readonly status: number | null; readonly code: string | null; readonly reason: string; readonly message: string | null };

const ErrorBodySchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

async function postJson<T>(path: string, body: unknown, timeoutMs: number): Promise<OnlineCallResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  try {
    const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: controller.signal });
    // Leer el cuerpo dentro del mismo try: un timeout o JSON inválido es fallback, nunca "Online".
    const json: unknown = await res.json().catch(() => null);
    const ms = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0);
    if (!res.ok) {
      const err = ErrorBodySchema.safeParse(json);
      const code = err.success ? err.data.error.code : null;
      return { ok: false, status: res.status, code, reason: "API " + res.status + (code ? " · " + code : ""), message: err.success ? err.data.error.message : null };
    }
    if (!json || typeof json !== "object") return { ok: false, status: res.status, code: null, reason: "respuesta inválida", message: null };
    return { ok: true, data: json as T, ms };
  } catch (e) {
    const aborted = e instanceof DOMException && e.name === "AbortError";
    return { ok: false, status: null, code: null, reason: aborted ? "timeout " + timeoutMs / 1000 + " s" : "sin red", message: null };
  } finally {
    clearTimeout(timer);
  }
}

/** Perfil base tal como lo valida PatientBaseInputSchema (la edad la deriva el server de birthDate). */
export function toWirePatientBase(base: PatientBase): PatientBaseInput {
  return { childName: base.childName, birthDate: base.birthDate, weightKg: base.weightKg, conditions: [...base.conditions], allergies: [...base.allergies] };
}

/**
 * Body exacto de ConsultRequestSchema. Caso nuevo: patientBase + revision 0 (el server asigna un caseId único que
 * cumple CaseIdSchema). Caso existente: caseId + revision + auditTrail + headSeal (re-hidratación stateless).
 */
export function buildConsultBody(session: Pick<Session, "state" | "online">, turnInput: TurnInputRequest): ConsultRequestBody {
  const link = session.online;
  if (!link) {
    if (!session.state.base) throw new Error("El caso no tiene perfil base");
    return { revision: 0, patientBase: toWirePatientBase(session.state.base), turnInput };
  }
  return { caseId: link.caseId, revision: link.revision, turnInput, auditTrail: link.auditTrail as ConsultRequestBody["auditTrail"], headSeal: link.headSeal };
}

/** POST /api/consult (modo Online). */
export function consultOnline(session: Pick<Session, "state" | "online">, turnInput: TurnInputRequest): Promise<OnlineCallResult<ConsultTurnResponse>> {
  return postJson<ConsultTurnResponse>("/api/consult", buildConsultBody(session, turnInput), ONLINE_TIMEOUTS_MS.consult);
}

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const ConsultResponseShape = z.object({
  caseId: CaseIdSchema,
  revision: z.number().int().min(1),
  auditTrail: AuditTrailSchema.min(1),
  headHash: Hex64,
  headSeal: Hex64,
  sealMode: z.string(),
  extractorMode: z.string(),
  evaluation: z.looseObject({ decisionHash: Hex64 }),
});

function toDrafts(o: SlotObservation): ObservationDraft[] {
  return typeof o.value === "string" ? [] : [{ slot: o.slot, value: o.value, confidence: o.confidence, quote: o.quote, source: o.source }];
}

/** CaseState idéntico al que produjo reduceTurn en el server, reconstruido desde una cadena ya verificada. */
function rehydrate(trail: readonly AuditTurn[]): CaseState {
  const last = trail[trail.length - 1]!;
  return {
    caseId: last.caseId,
    protocolSha256: protocolSha256(PEDIATRIC_PROTOCOL),
    base: last.input.base,
    screenSlots: [...last.input.screenSlots],
    confidenceThreshold: last.input.confidenceThreshold,
    turnBudget: last.input.turnBudget,
    observations: trail.flatMap((t) => mergeRuleAndModelFacts(t.input.ruleFacts, t.input.modelFacts).facts),
    audit: [...trail],
    seq: last.seq,
    headHash: last.traceHash,
    lastObservedAt: last.observedAt,
  };
}

export type ApplyResult = { readonly ok: true; readonly session: Session; readonly parity: OnlineParity } | { readonly ok: false; readonly reason: string };

/**
 * Adopta un turno de /api/consult SOLO si verifica en el browser:
 * 1. Forma (AuditTrailSchema) y continuidad con la cadena que ya teníamos (el server no puede reescribir turnos previos).
 * 2. verifyCaseAuditChain: inputHash, decisionHash, traceHash y re-ejecución del motor turno a turno.
 * 3. El motor local (@upa/triage-core) re-evalúa los hechos confirmados por el server (incluidos los del LLM)
 *    y tiene que dar el MISMO decisionHash SHA-256 que el server.
 * 4. WebCrypto (crypto.subtle) recalcula toda la cadena traceHash desde el génesis.
 * Cualquier falla → { ok: false } y el turno cae a fallback local (nunca se muestra una decisión no verificada).
 */
export async function applyServerTurn(session: Session, response: unknown, meta: TurnMeta, latencyMs: number, skipped?: readonly FactSlotId[]): Promise<ApplyResult> {
  const shape = ConsultResponseShape.safeParse(response);
  if (!shape.success) return { ok: false, reason: "respuesta del API fuera de contrato" };
  // La cadena se usa tal como llegó (el schema solo valida forma): re-serializarla cambiaría los hashes.
  const raw = response as { auditTrail: AuditTurn[]; caseId: string; revision: number; headHash: string; headSeal: string; sealMode: string; extractorMode: string; evaluation: { decisionHash: string } };
  const trail = raw.auditTrail;
  const prev = session.online;
  const expectedLength = prev ? prev.revision + 1 : 1;
  if (trail.length !== expectedLength || raw.revision !== trail.length) return { ok: false, reason: "⚠ revisión inesperada del server (" + raw.revision + " ≠ " + expectedLength + ")" };
  if (trail.some((t) => t.caseId !== raw.caseId) || (prev && raw.caseId !== prev.caseId)) return { ok: false, reason: "⚠ el server devolvió otro caso" };
  if (prev && prev.auditTrail.some((t, i) => trail[i]?.traceHash !== t.traceHash)) return { ok: false, reason: "⚠ el server reescribió turnos previos de la cadena" };

  const core = verifyCaseAuditChain(trail, { protocol: PEDIATRIC_PROTOCOL, expectedHeadHash: raw.headHash });
  if (!core.ok) return { ok: false, reason: "⚠ la cadena del server no verifica (turno #" + (core.index + 1) + ", " + core.field + ")" };

  const state = rehydrate(trail);
  const last = trail[trail.length - 1]!;
  // Mismos argumentos que reduceTurn del server: misma función pura, mismos hechos → mismo decisionHash.
  const evaluation = evaluateWithCounterfactuals({
    protocol: PEDIATRIC_PROTOCOL,
    facts: state.observations,
    base: state.base,
    screenSlots: state.screenSlots,
    confidenceThreshold: state.confidenceThreshold,
    turn: state.seq,
    turnsUsed: state.seq,
    turnBudget: state.turnBudget,
    ranOn: last.ranOn,
  });
  if (evaluation.decisionHash !== raw.evaluation.decisionHash || evaluation.decisionHash !== last.decisionHash) {
    return { ok: false, reason: "⚠ paridad rota: decisionHash local " + evaluation.decisionHash.slice(0, 12) + " ≠ server " + raw.evaluation.decisionHash.slice(0, 12) };
  }
  // WebCrypto es condición de adopción: sin él (contexto no seguro) o si digest falla, el turno cae a fallback local.
  if (!webCryptoAvailable()) return { ok: false, reason: "WebCrypto no disponible (requiere HTTPS): no se puede certificar la paridad" };
  try {
    const w = await webVerifyChain(trail, raw.headHash);
    if (!w.ok) return { ok: false, reason: "⚠ WebCrypto no verifica la cadena del server (turno #" + (w.index + 1) + ", " + w.field + ")" };
  } catch {
    return { ok: false, reason: "⚠ WebCrypto falló al verificar la cadena del server" };
  }
  const web = "ok" as const;

  const merge = mergeRuleAndModelFacts(last.input.ruleFacts, last.input.modelFacts);
  const result: TurnResult = { state, evaluation, audit: last, merge };
  const parity: OnlineParity = {
    serverDecisionHash: raw.evaluation.decisionHash,
    localDecisionHash: evaluation.decisionHash,
    serverTraceHash: raw.headHash,
    chainTurns: core.turns,
    web,
    modelFacts: last.input.modelFacts.length,
  };
  const transport: Transport = { mode: "online", parity, extractorMode: raw.extractorMode, sealMode: raw.sealMode, latencyMs };
  const entry: TurnLogEntry = {
    seq: last.seq,
    turnId: last.turnId,
    kind: meta.kind,
    title: prev ? meta.title : "Perfil base + " + meta.title,
    facts: merge.facts.flatMap(toDrafts),
    status: evaluation.status,
    branch: evaluation.branch,
    decisionHash: evaluation.decisionHash,
    traceHash: last.traceHash,
    evaluationMs: evaluation.evaluationMs,
    transport,
  };
  const online: OnlineLink = { caseId: raw.caseId, revision: raw.revision, auditTrail: trail, headHash: raw.headHash, headSeal: raw.headSeal, sealMode: raw.sealMode };
  return {
    ok: true,
    parity,
    session: {
      ...session,
      state,
      result,
      // El turno base local no existe en el server: el turno #1 del server ya sella perfil base + primera respuesta.
      log: prev ? [...session.log, entry] : [entry],
      skipped: skipped ?? session.skipped,
      online,
      onlineLost: null,
    },
  };
}

/** Body exacto de DiagnoseRequestSchema. */
export function buildDiagnoseBody(link: OnlineLink, bankAnswers?: DiagnoseRequestBody["bankAnswers"]): DiagnoseRequestBody {
  return { caseId: link.caseId, revision: link.revision, auditTrail: link.auditTrail as DiagnoseRequestBody["auditTrail"], headSeal: link.headSeal, ...(bankAnswers ? { bankAnswers: [...bankAnswers] } : {}) };
}

const DiagnoseResponseShape = z.object({
  caseId: CaseIdSchema,
  revision: z.number().int().min(1),
  headHash: Hex64,
  proposalHash: Hex64,
  proposalSeal: Hex64,
  mode: z.string(),
  modelError: z.string().nullable(),
  proposal: z.looseObject({
    caseId: z.string(),
    revision: z.number(),
    headHash: Hex64,
    mode: z.string(),
    disclaimer: z.string(),
    dosingCatalogVersion: z.string(),
    differentials: z.array(z.looseObject({ id: z.string(), label: z.string(), rank: z.number(), reasoning: z.string(), mustNotMiss: z.boolean() })).min(1),
    treatments: z.array(z.looseObject({ id: z.string(), label: z.string(), homeCare: z.array(z.string()) })).min(1),
    plans: z.array(z.looseObject({ diagnosisId: z.string(), treatmentId: z.string(), specificCare: z.array(z.string()), studies: z.array(z.string()), followUp: z.string() })),
    dosing: z.array(z.looseObject({ drug: z.string(), result: z.looseObject({ ok: z.boolean() }) })),
  }),
});

/** Valida la propuesta contra el caso vivo y recalcula su proposalHash en el browser (JSON canónico + SHA-256). */
export function verifyProposal(link: OnlineLink, data: unknown): { ok: true; data: DiagnoseResponse } | { ok: false; reason: string } {
  const shape = DiagnoseResponseShape.safeParse(data);
  if (!shape.success) return { ok: false, reason: "propuesta fuera de contrato" };
  const d = data as DiagnoseResponse;
  if (d.caseId !== link.caseId || d.revision !== link.revision || d.headHash !== link.headHash) return { ok: false, reason: "⚠ la propuesta es de otro caso o revisión" };
  if (d.proposal.caseId !== d.caseId || d.proposal.revision !== d.revision || d.proposal.headHash !== d.headHash) return { ok: false, reason: "⚠ la propuesta no está atada a este head" };
  if (sha256Hex(canonicalJson(d.proposal)) !== d.proposalHash) return { ok: false, reason: "⚠ proposalHash no coincide con la propuesta recibida" };
  const p = d.proposal;
  const txIds = new Set(p.treatments.map((t) => t.id));
  if (p.plans.length !== p.differentials.length || p.differentials.some((x) => !p.plans.some((pl) => pl.diagnosisId === x.id && txIds.has(pl.treatmentId)))) {
    return { ok: false, reason: "⚠ la propuesta no trae un plan válido para cada diagnóstico" };
  }
  return { ok: true, data: d };
}

/** POST /api/diagnose: diferenciales + planes + dosis determinísticas del server, atados a (revision, headHash). */
export async function diagnoseOnline(link: OnlineLink, bankAnswers?: DiagnoseRequestBody["bankAnswers"]): Promise<OnlineCallResult<DiagnoseResponse>> {
  const res = await postJson<DiagnoseResponse>("/api/diagnose", buildDiagnoseBody(link, bankAnswers), ONLINE_TIMEOUTS_MS.diagnose);
  if (!res.ok) return res;
  const v = verifyProposal(link, res.data);
  return v.ok ? { ...res, data: v.data } : { ok: false, status: 200, code: null, reason: v.reason, message: null };
}

export interface SignSelection {
  readonly selectedDiagnosisId: string;
  readonly selectedTreatmentId: string;
  readonly clinicianName: string;
}

/**
 * Body exacto de SignRequestSchema. revision = la revisión sobre la que se armó la propuesta: si el caso avanzó,
 * el server responde 409 (firma sobre una revisión desactualizada).
 */
export function buildSignBody(link: OnlineLink, proposal: Pick<DiagnoseResponse, "revision" | "proposalHash" | "proposal" | "proposalSeal">, selection: SignSelection): SignRequestBody {
  return {
    caseId: link.caseId,
    revision: proposal.revision,
    auditTrail: link.auditTrail as SignRequestBody["auditTrail"],
    headSeal: link.headSeal,
    proposalHash: proposal.proposalHash,
    proposal: proposal.proposal as unknown as Record<string, unknown>,
    proposalSeal: proposal.proposalSeal,
    ...selection,
  };
}

const SignResponseShape = z.object({
  signedAt: z.string(),
  signatureHash: Hex64,
  verifiedChain: z.literal(true),
  caseId: CaseIdSchema,
  revision: z.number().int().min(1),
  headHash: Hex64,
  proposalHash: Hex64,
  selectedDiagnosisId: z.string(),
  selectedTreatmentId: z.string(),
  clinicianName: z.string(),
  clinicianAuth: z.enum(["bearer", "demo-unauthenticated"]),
});

/** POST /api/sign. La respuesta tiene que devolver exactamente lo que se firmó (caso, propuesta y selección). */
export async function signOnline(link: OnlineLink, proposal: Pick<DiagnoseResponse, "revision" | "proposalHash" | "proposal" | "proposalSeal">, selection: SignSelection): Promise<OnlineCallResult<SignResponse>> {
  const res = await postJson<SignResponse>("/api/sign", buildSignBody(link, proposal, selection), ONLINE_TIMEOUTS_MS.sign);
  if (!res.ok) return res;
  const shape = SignResponseShape.safeParse(res.data);
  const d = res.data;
  const matches =
    shape.success &&
    d.caseId === link.caseId &&
    d.proposalHash === proposal.proposalHash &&
    d.revision === proposal.revision &&
    d.selectedDiagnosisId === selection.selectedDiagnosisId &&
    d.selectedTreatmentId === selection.selectedTreatmentId;
  return matches ? res : { ok: false, status: 200, code: null, reason: "respuesta de firma fuera de contrato", message: null };
}

/**
 * Red de seguridad clínica del modo Online: los extractores determinísticos del browser y del server no son idénticos.
 * Si el turno local dispara una urgencia que el turno del server no dispara, devuelve las reglas locales (gana la
 * conducta más segura: el turno cae a fallback local y la alerta nunca se apaga). null si no hay discrepancia.
 */
export function localAlarmMissedByServer(local: Pick<TurnResult["evaluation"], "status" | "triggeredRuleIds">, server: Pick<TurnResult["evaluation"], "status">): readonly string[] | null {
  return local.status === "tripped" && server.status !== "tripped" ? local.triggeredRuleIds : null;
}

/** Respuesta de un micro-widget → turnInput autoritativo (un slot por turno). null si no es representable. */
export function widgetTurnInput(drafts: readonly ObservationDraft[]): TurnInputRequest | null {
  if (drafts.length !== 1) return null;
  const d = drafts[0]!;
  if (d.slot === "age_months") return null;
  return { kind: "widget", slot: d.slot, value: d.value };
}
