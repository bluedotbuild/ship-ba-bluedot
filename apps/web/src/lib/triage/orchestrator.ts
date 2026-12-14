import type { PatientBase } from "@upa/contracts";
import {
  DEFAULT_CONFIDENCE_THRESHOLD,
  DEFAULT_TURN_BUDGET,
  GENESIS_TRACE_HASH,
  PEDIATRIC_PROTOCOL,
  ageInMonthsAt,
  canonicalJson,
  createCaseState,
  mergeRuleAndModelFacts,
  protocolSha256,
  reduceTurn,
  sha256Hex,
  verifyCaseAuditChain,
  type AuditTurn,
  type CaseState,
  type CounterfactualEvaluation,
  type DecisionPayloadV2,
  type TriageProtocol,
} from "@upa/triage-core";
import { systemClock, toBuenosAiresIso, type Clock } from "./clock";
import {
  computeProposalHash,
  diagnosisModelForRequest,
  diagnosisModelFromEnv,
  generateDiagnosisProposal,
  type DiagnosisModel,
  type DiagnosisProposal,
} from "./diagnosis";
import { TriageHttpError } from "./errors";
import { extractFacts, modelExtractorForRequest, modelExtractorFromEnv, type ModelExtractor } from "./extractor";
import { planNextQuestion, triagePhase } from "./question-planner";
import { MAX_AUDIT_TURNS, type ConsultRequestBody, type DiagnoseRequestBody, type PatientBaseInput, type SignRequestBody } from "./schemas";
import { sealerFromEnv, type Sealer } from "./seal";

/**
 * Orquestador de turnos stateless / resumable.
 * - Con store en memoria (por instancia): el cliente manda caseId + revision.
 * - Tras un cold start (o en otra instancia): el cliente reenvía auditTrail + headSeal; el servidor verifica la cadena
 *   (hashes + re-ejecución completa del motor) y el sello HMAC de su head, y re-hidrata el CaseState exacto.
 * El protocolo, el umbral de confianza y el presupuesto de turnos son política del servidor: no los elige el cliente.
 */

// ───────────────────────── store por instancia ─────────────────────────

const MAX_CASES = 500;

class LruMap<V> {
  private readonly map = new Map<string, V>();
  constructor(private readonly cap: number) {}
  get(key: string): V | undefined {
    const v = this.map.get(key);
    if (v !== undefined) {
      this.map.delete(key);
      this.map.set(key, v);
    }
    return v;
  }
  set(key: string, value: V): void {
    this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.cap) this.map.delete(this.map.keys().next().value as string);
  }
}

export class CaseStore {
  readonly cases = new LruMap<CaseState>(MAX_CASES);
  readonly proposals = new LruMap<DiagnosisProposal>(MAX_CASES);
  private readonly locks = new Map<string, Promise<unknown>>();

  /**
   * Serializa las operaciones de un mismo caso en esta instancia: dos requests con la misma revisión no pueden
   * avanzar en paralelo (el segundo ve la revisión nueva y recibe 409). Entre instancias, la garantía la da la
   * cadena: dos forks con el mismo head son auditables, pero solo el que la UI siga queda vigente.
   */
  async withLock<T>(caseId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(caseId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(fn);
    const tail = run.catch(() => undefined);
    this.locks.set(caseId, tail);
    try {
      return await run;
    } finally {
      if (this.locks.get(caseId) === tail) this.locks.delete(caseId);
    }
  }
}

// ───────────────────────── servicio ─────────────────────────

export interface TriageServiceDeps {
  readonly clock?: Clock;
  readonly sealer?: Sealer;
  readonly store?: CaseStore;
  readonly modelExtractor?: ModelExtractor | null;
  readonly diagnosisModel?: DiagnosisModel | null;
  /** true: elegir el modelo en cada pedido (BYOK del visitante o entorno). */
  readonly perRequestModels?: boolean;
  /** Si está, /api/sign exige "Authorization: Bearer <clave>". Sin clave: modo demo, se informa en la respuesta. */
  readonly clinicianKey?: string | null;
  readonly newCaseId?: () => string;
}

export interface CompactEvaluation {
  readonly status: CounterfactualEvaluation["status"];
  readonly branch: CounterfactualEvaluation["branch"];
  readonly verdict: CounterfactualEvaluation["verdict"];
  readonly triggeredRuleIds: CounterfactualEvaluation["triggeredRuleIds"];
  readonly normalizedFacts: CounterfactualEvaluation["normalizedFacts"];
  readonly pendingFacts: CounterfactualEvaluation["pendingFacts"];
  readonly conflicts: CounterfactualEvaluation["conflicts"];
  readonly missingRequired: CounterfactualEvaluation["missingRequired"];
  readonly flippableSlots: CounterfactualEvaluation["flippableSlots"];
  readonly prunedSlots: CounterfactualEvaluation["prunedSlots"];
  readonly notAskedSlots: CounterfactualEvaluation["notAskedSlots"];
  readonly completeness: CounterfactualEvaluation["completeness"];
  readonly isTerminal: boolean;
  readonly canProceedToDiagnosis: boolean;
  readonly needsManualReview: boolean;
  readonly decisionHash: string;
}

function compact(e: CounterfactualEvaluation): CompactEvaluation {
  return {
    status: e.status,
    branch: e.branch,
    verdict: e.verdict,
    triggeredRuleIds: e.triggeredRuleIds,
    normalizedFacts: e.normalizedFacts,
    pendingFacts: e.pendingFacts,
    conflicts: e.conflicts,
    missingRequired: e.missingRequired,
    flippableSlots: e.flippableSlots,
    prunedSlots: e.prunedSlots,
    notAskedSlots: e.notAskedSlots,
    completeness: e.completeness,
    isTerminal: e.isTerminal,
    canProceedToDiagnosis: e.canProceedToDiagnosis,
    needsManualReview: e.needsManualReview,
    decisionHash: e.decisionHash,
  };
}

const round = (ms: number) => Math.round(ms * 1000) / 1000;
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

function defaultCaseId(): string {
  return "case_" + crypto.randomUUID().replace(/-/g, "");
}

export function createTriageService(deps: TriageServiceDeps = {}) {
  const protocol: TriageProtocol = PEDIATRIC_PROTOCOL;
  const protocolSha = protocolSha256(protocol);
  const clock = deps.clock ?? systemClock;
  const sealer = deps.sealer ?? sealerFromEnv();
  const store = deps.store ?? new CaseStore();
  // Con deps explícitas (tests) se respeta lo inyectado; el singleton resuelve por pedido para soportar BYOK.
  const resolveExtractor = (): ModelExtractor | null => (deps.perRequestModels ? modelExtractorForRequest() : (deps.modelExtractor ?? null));
  const resolveDiagnosisModel = (): DiagnosisModel | null => (deps.perRequestModels ? diagnosisModelForRequest() : (deps.diagnosisModel ?? null));
  const clinicianKey = deps.clinicianKey ?? null;
  const newCaseId = deps.newCaseId ?? defaultCaseId;

  const sealHead = (caseId: string, seq: number, headHash: string) => sealer.seal("head", [caseId, seq, headHash]);
  const sealProposal = (caseId: string, revision: number, headHash: string, proposalHash: string) =>
    sealer.seal("proposal", [caseId, revision, headHash, proposalHash]);

  function deriveBase(input: PatientBaseInput, observedAt: string): PatientBase {
    const ageMonths = ageInMonthsAt(input.birthDate, observedAt);
    if (!Number.isInteger(ageMonths) || ageMonths < 0 || ageMonths > 216) {
      throw new TriageHttpError(422, "invalid_request", "birthDate da una edad fuera de 0..216 meses al " + observedAt + ".", { ageMonths });
    }
    return {
      childName: input.childName,
      birthDate: input.birthDate,
      ageMonths,
      weightKg: input.weightKg,
      conditions: [...input.conditions],
      allergies: [...input.allergies],
    };
  }

  /** CaseState idéntico al que produjo reduceTurn, reconstruido desde una cadena ya verificada. */
  function rehydrate(trail: readonly AuditTurn[]): CaseState {
    const last = trail[trail.length - 1]!;
    const observations = trail.flatMap((t) => mergeRuleAndModelFacts(t.input.ruleFacts, t.input.modelFacts).facts);
    return {
      caseId: last.caseId,
      protocolSha256: protocolSha,
      base: last.input.base,
      screenSlots: [...last.input.screenSlots],
      confidenceThreshold: last.input.confidenceThreshold,
      turnBudget: last.input.turnBudget,
      observations,
      audit: [...trail],
      seq: last.seq,
      headHash: last.traceHash,
      lastObservedAt: last.observedAt,
    };
  }

  /** Carga un caso existente: memoria de la instancia, o cadena verificada + anclada con el sello del servidor. */
  async function loadCase(caseId: string, trail: readonly AuditTurn[] | undefined, headSeal: string | undefined): Promise<CaseState> {
    const cached = store.cases.get(caseId);
    if (!trail || trail.length === 0) {
      if (cached) return cached;
      throw new TriageHttpError(404, "unknown_case", "Esta instancia no conoce el caso: reenviá auditTrail y headSeal para re-hidratarlo.", { caseId });
    }
    if (trail.some((t) => t.caseId !== caseId)) {
      throw new TriageHttpError(409, "audit_chain_invalid", "El auditTrail pertenece a otro caso.", { caseId });
    }
    // Re-ejecución completa del motor turno a turno (mismo protocolo del servidor).
    const verification = verifyCaseAuditChain(trail, { protocol });
    if (!verification.ok) {
      throw new TriageHttpError(409, "audit_chain_invalid", "La cadena de auditoría no verifica: " + verification.message, verification);
    }
    const policy = trail.findIndex((t) => t.input.confidenceThreshold !== DEFAULT_CONFIDENCE_THRESHOLD || t.input.turnBudget !== DEFAULT_TURN_BUDGET || t.ranOn !== "server");
    if (policy !== -1) {
      throw new TriageHttpError(409, "audit_chain_invalid", "El turno " + (policy + 1) + " no se generó con la política del servidor (umbral, presupuesto u origen).", { index: policy });
    }
    if (cached) {
      if (cached.headHash === verification.headHash) return cached;
      if (cached.seq > trail.length) {
        throw new TriageHttpError(409, "stale_revision", "El auditTrail está desactualizado: el caso ya va por la revisión " + cached.seq + ".", { serverRevision: cached.seq, clientRevision: trail.length });
      }
    }
    // La cadena verificada prueba reproducibilidad, no emisión: entre instancias hace falta el sello compartido
    // (UPA_AUDIT_SECRET). Sin secreto, el sello es efímero por instancia y un cold start responde 409.
    const anchored = headSeal !== undefined && (await sealer.verify("head", [caseId, trail.length, verification.headHash], headSeal));
    if (!anchored) {
      throw new TriageHttpError(409, "audit_not_anchored", "La cadena es coherente pero el servidor no la emitió (headSeal ausente o inválido).", { headHash: verification.headHash });
    }
    const state = rehydrate(trail);
    store.cases.set(caseId, state);
    return state;
  }

  function assertRevision(state: CaseState, revision: number | undefined) {
    if (revision !== undefined && revision !== state.seq) {
      throw new TriageHttpError(409, "stale_revision", "La revisión " + revision + " no es la vigente (" + state.seq + "): recargá el caso.", { serverRevision: state.seq, clientRevision: revision });
    }
  }

  function lastDecision(state: CaseState): { turn: AuditTurn; decision: DecisionPayloadV2 } {
    const turn = state.audit[state.audit.length - 1];
    if (!turn) throw new TriageHttpError(409, "case_not_ready", "El caso no tiene turnos.");
    return { turn, decision: turn.decision };
  }

  function assertReady(state: CaseState): { turn: AuditTurn; decision: DecisionPayloadV2; base: PatientBase } {
    const { turn, decision } = lastDecision(state);
    const consolidatedAge = decision.normalizedFacts.find((f) => f.slot === "age_months")?.value;
    if (state.base && consolidatedAge !== state.base.ageMonths) {
      throw new TriageHttpError(409, "case_not_ready", "La edad que evaluó el motor no coincide con la del perfil base.", { consolidatedAge, baseAgeMonths: state.base.ageMonths });
    }
    if (!decision.canProceedToDiagnosis || decision.status !== "ready" || decision.branch !== "C_READY_FOR_DX" || !state.base) {
      throw new TriageHttpError(409, "case_not_ready", "El motor no habilitó el diagnóstico (estado: " + decision.status + ").", {
        status: decision.status,
        branch: decision.branch,
        triggeredRuleIds: decision.triggeredRuleIds,
        missingRequired: decision.missingRequired,
        flippableSlots: decision.flippableSlots,
        conflictSlots: decision.conflictSlots,
        needsManualReview: decision.needsManualReview,
      });
    }
    return { turn, decision, base: state.base };
  }

  async function consult(body: ConsultRequestBody) {
    return body.caseId ? store.withLock(body.caseId, () => consultTurn(body)) : consultTurn(body);
  }

  async function consultTurn(body: ConsultRequestBody) {
    const t0 = now();
    let state: CaseState;
    if (body.caseId) {
      state = await loadCase(body.caseId, body.auditTrail, body.headSeal);
      assertRevision(state, body.revision);
      if (state.seq >= MAX_AUDIT_TURNS) {
        throw new TriageHttpError(409, "case_not_ready", "El caso llegó al máximo de " + MAX_AUDIT_TURNS + " turnos: queda para revisión manual del pediatra.");
      }
    } else {
      if (body.auditTrail?.length) throw new TriageHttpError(400, "invalid_request", "auditTrail requiere caseId.");
      if (body.revision !== undefined && body.revision !== 0) throw new TriageHttpError(409, "stale_revision", "Un caso nuevo arranca en la revisión 0.");
      state = createCaseState({ caseId: newCaseId(), protocol });
    }

    // observedAt lo asigna el servidor, con zona explícita, estrictamente creciente dentro del caso.
    const lastMs = state.lastObservedAt ? Date.parse(state.lastObservedAt) : Number.NEGATIVE_INFINITY;
    const observedAt = toBuenosAiresIso(Math.max(clock(), lastMs + 1));
    const turnId = "turn-" + (state.seq + 1);

    let base: PatientBase | undefined;
    if (body.patientBase) base = deriveBase(body.patientBase, observedAt);
    else if (state.base && ageInMonthsAt(state.base.birthDate, observedAt) !== state.base.ageMonths) {
      // Cumplió un mes más durante el caso: la edad nueva entra como evidencia de este turno.
      base = { ...state.base, ageMonths: ageInMonthsAt(state.base.birthDate, observedAt) };
    }
    if (!base && !state.base) throw new TriageHttpError(400, "invalid_request", "Falta patientBase.");
    const ageMonths = base?.ageMonths ?? state.base?.ageMonths ?? null;

    const t1 = now();
    const extraction = await extractFacts(body.turnInput, { turnId, observedAt, ageMonths }, { modelExtractor: resolveExtractor() });
    const t2 = now();
    let result;
    try {
      result = reduceTurn(state, {
        turnId,
        observedAt,
        ruleFacts: extraction.ruleFacts,
        modelFacts: extraction.modelFacts,
        modelProvider: "frontier",
        base,
        protocol,
        ranOn: "server",
      });
    } catch (e) {
      throw new TriageHttpError(422, "engine_rejected", "El motor rechazó el turno: " + (e instanceof Error ? e.message : String(e)));
    }
    const t3 = now();
    const nextQuestion = planNextQuestion(result.evaluation, { protocol, ageMonths: result.state.base?.ageMonths ?? null });
    const t4 = now();
    store.cases.set(result.state.caseId, result.state);
    const headSeal = await sealHead(result.state.caseId, result.state.seq, result.state.headHash);

    return {
      caseId: result.state.caseId,
      revision: result.state.seq,
      turnSeq: result.state.seq,
      turnId,
      observedAt,
      phase: triagePhase(result.evaluation),
      /** Por qué no hay nextQuestion (null mientras se sigue preguntando). */
      stopReason: nextQuestion
        ? null
        : result.evaluation.status === "tripped"
          ? ("tripped" as const)
          : result.evaluation.canProceedToDiagnosis
            ? ("ready_for_dx" as const)
            : ("manual_review" as const),
      extractorMode: extraction.mode,
      extraction: {
        ruleFacts: extraction.ruleFacts.length,
        modelFacts: extraction.modelFacts.length,
        rejectedModelFacts: extraction.rejectedModelFacts,
        modelError: extraction.modelError,
        mergeConflicts: result.merge.conflicts,
        tapMeasurement: extraction.tapMeasurement,
      },
      timingsMs: {
        load: round(t1 - t0),
        extract: round(t2 - t1),
        reduce: round(t3 - t2),
        engine: result.evaluation.evaluationMs,
        plan: round(t4 - t3),
        total: round(now() - t0),
      },
      evaluation: compact(result.evaluation),
      decisionGraph: result.evaluation.decisionGraph,
      nextQuestion,
      auditTrail: result.state.audit,
      headHash: result.state.headHash,
      headSeal,
      sealMode: sealer.mode,
    };
  }

  async function diagnose(body: DiagnoseRequestBody) {
    return store.withLock(body.caseId, () => diagnoseCase(body));
  }

  async function diagnoseCase(body: DiagnoseRequestBody) {
    const state = await loadCase(body.caseId, body.auditTrail, body.headSeal);
    if (state.headHash !== body.auditTrail[body.auditTrail.length - 1]!.traceHash) {
      throw new TriageHttpError(409, "stale_revision", "El auditTrail no termina en el head vigente del caso.", { serverHeadHash: state.headHash });
    }
    assertRevision(state, body.revision);
    const { turn, decision, base } = assertReady(state);
    const result = await generateDiagnosisProposal(
      { caseId: state.caseId, revision: state.seq, headHash: turn.traceHash, decision, base, bankAnswers: body.bankAnswers ?? [] },
      { model: resolveDiagnosisModel() },
    );
    store.proposals.set(result.proposalHash, result.proposal);
    const proposalSeal = await sealProposal(state.caseId, state.seq, turn.traceHash, result.proposalHash);
    return {
      proposalId: result.proposalId,
      proposalHash: result.proposalHash,
      proposalSeal,
      revision: state.seq,
      caseId: state.caseId,
      headHash: turn.traceHash,
      createdAt: toBuenosAiresIso(clock()),
      mode: result.proposal.mode,
      modelError: result.modelError,
      differentials: result.proposal.differentials,
      treatments: result.proposal.treatments,
      plans: result.proposal.plans,
      ruleOut: result.proposal.ruleOut,
      jev: result.proposal.jev,
      dosing: result.proposal.dosing,
      disclaimer: result.proposal.disclaimer,
      proposal: result.proposal,
    };
  }

  async function sign(body: SignRequestBody, authorization: string | null) {
    if (clinicianKey) {
      // Comparación por HMAC de ambos lados: tiempo constante sin depender del largo de la credencial.
      const ok = authorization !== null && (await sealer.seal("auth", [authorization])) === (await sealer.seal("auth", ["Bearer " + clinicianKey]));
      if (!ok) {
        throw new TriageHttpError(401, "unauthorized", "Firma reservada al pediatra: falta la credencial.");
      }
    }
    const state = await loadCase(body.caseId, body.auditTrail, body.headSeal);
    if (state.headHash !== body.auditTrail[body.auditTrail.length - 1]!.traceHash) {
      throw new TriageHttpError(409, "stale_revision", "El auditTrail no termina en el head vigente del caso.", { serverHeadHash: state.headHash });
    }
    assertRevision(state, body.revision);
    const { turn } = assertReady(state);

    let proposal = store.proposals.get(body.proposalHash);
    if (!proposal) {
      if (!body.proposal || !body.proposalSeal) {
        throw new TriageHttpError(409, "proposal_mismatch", "La propuesta no está en esta instancia: reenviá proposal y proposalSeal.");
      }
      const candidate = body.proposal as unknown as DiagnosisProposal;
      let recomputed: string;
      try {
        recomputed = computeProposalHash(candidate);
      } catch {
        throw new TriageHttpError(409, "proposal_mismatch", "La propuesta enviada está mal formada.");
      }
      if (recomputed !== body.proposalHash) {
        throw new TriageHttpError(409, "proposal_mismatch", "La propuesta fue alterada: su hash no coincide con proposalHash.", { expected: body.proposalHash, actual: recomputed });
      }
      const sealOk = (await sealer.verify("proposal", [body.caseId, body.revision, turn.traceHash, body.proposalHash], body.proposalSeal));
      if (!sealOk) throw new TriageHttpError(409, "proposal_mismatch", "La propuesta no fue emitida por este servidor para esta revisión (proposalSeal inválido).");
      proposal = candidate;
    }
    if (proposal.caseId !== state.caseId || proposal.revision !== state.seq || proposal.headHash !== turn.traceHash) {
      throw new TriageHttpError(409, "proposal_mismatch", "La propuesta corresponde a otra revisión del caso: generá una nueva.", {
        proposalRevision: proposal.revision,
        caseRevision: state.seq,
      });
    }
    if (!Array.isArray(proposal.differentials) || !proposal.differentials.some((d) => d.id === body.selectedDiagnosisId)) {
      throw new TriageHttpError(422, "invalid_selection", "selectedDiagnosisId no está entre los diferenciales propuestos.");
    }
    if (!Array.isArray(proposal.treatments) || !proposal.treatments.some((t) => t.id === body.selectedTreatmentId)) {
      throw new TriageHttpError(422, "invalid_selection", "selectedTreatmentId no está entre los planes propuestos.");
    }
    const signedAt = toBuenosAiresIso(clock());
    const signed = {
      schema: "upa-signature-v1",
      caseId: state.caseId,
      revision: state.seq,
      headHash: turn.traceHash,
      proposalHash: body.proposalHash,
      selectedDiagnosisId: body.selectedDiagnosisId,
      selectedTreatmentId: body.selectedTreatmentId,
      clinicianName: body.clinicianName,
      signedAt,
    };
    const signatureHash = sha256Hex(canonicalJson(signed));
    return {
      signedAt,
      signatureHash,
      signatureSeal: await sealer.seal("signature", [signatureHash]),
      verifiedChain: true as const,
      caseId: state.caseId,
      revision: state.seq,
      headHash: turn.traceHash,
      proposalHash: body.proposalHash,
      selectedDiagnosisId: body.selectedDiagnosisId,
      selectedTreatmentId: body.selectedTreatmentId,
      clinicianName: body.clinicianName,
      clinicianAuth: clinicianKey ? ("bearer" as const) : ("demo-unauthenticated" as const),
    };
  }

  return { consult, diagnose, sign, store, sealMode: sealer.mode, genesis: GENESIS_TRACE_HASH };
}

export type TriageService = ReturnType<typeof createTriageService>;
export type ConsultTurnResponse = Awaited<ReturnType<TriageService["consult"]>>;
export type DiagnoseResponse = Awaited<ReturnType<TriageService["diagnose"]>>;
export type SignResponse = Awaited<ReturnType<TriageService["sign"]>>;

let singleton: TriageService | null = null;

/** Servicio por instancia serverless, configurado por env (AI Gateway por API key u OIDC, UPA_AUDIT_SECRET, UPA_CLINICIAN_KEY). */
export function getTriageService(): TriageService {
  singleton ??= createTriageService({
    modelExtractor: modelExtractorFromEnv(),
    diagnosisModel: diagnosisModelFromEnv(),
    perRequestModels: true,
    clinicianKey: process.env.UPA_CLINICIAN_KEY?.trim() || null,
  });
  return singleton;
}
