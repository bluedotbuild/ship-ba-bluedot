import type { FactSlotId, PatientBase, SlotObservation } from "@upa/contracts";
import { canonicalJson } from "./canonical";
import { evaluateTriage } from "./engine";
import { mergeRuleAndModelFacts } from "./merge";
import { computeDecisionHash, decisionHashPayload, type DecisionPayloadV2 } from "./hash";
import { protocolSha256 } from "./protocol";
import { sha256Hex } from "./sha256";
import type { TriageProtocol } from "./types";

/** Génesis de la cadena: 64 ceros. */
export const GENESIS_TRACE_HASH = "0".repeat(64);
export const AUDIT_SCHEMA_VERSION = 2 as const;

/** Entrada exacta de un turno (lo necesario para re-ejecutar el motor). Datos sintéticos en la demo. */
export interface AuditTurnInput {
  /** Hechos NUEVOS del extractor por reglas, sellados (turnId y observedAt del servidor, accepted=false). */
  readonly ruleFacts: readonly SlotObservation[];
  /** Hechos NUEVOS del modelo, sellados y con procedencia forzada (extractedBy = proveedor del modelo). */
  readonly modelFacts: readonly SlotObservation[];
  readonly base: PatientBase | null;
  readonly screenSlots: readonly FactSlotId[];
  readonly confidenceThreshold: number;
  readonly turnBudget: number;
}

/** Lo que encadena el traceHash de un turno. */
export interface TraceTurnPayload {
  readonly schemaVersion: typeof AUDIT_SCHEMA_VERSION;
  readonly caseId: string;
  readonly seq: number;
  readonly turnId: string;
  readonly observedAt: string;
  readonly inputHash: string;
  readonly decisionHash: string;
  /** Metadatos operativos: entran a la traza (no al decisionHash). */
  readonly ranOn: "device" | "server";
  readonly pagerEventId: string | null;
}

export interface AuditTurn extends TraceTurnPayload {
  readonly input: AuditTurnInput;
  readonly decision: DecisionPayloadV2;
  readonly previousHash: string;
  readonly traceHash: string;
}

/** Edad en meses cumplidos a una fecha de referencia (UTC). */
export function ageInMonthsAt(birthDate: string, referenceIso: string): number {
  const b = new Date(Date.parse(birthDate));
  const r = new Date(Date.parse(referenceIso));
  let months = (r.getUTCFullYear() - b.getUTCFullYear()) * 12 + (r.getUTCMonth() - b.getUTCMonth());
  if (r.getUTCDate() < b.getUTCDate()) months--;
  return months;
}

/**
 * Invariantes de la entrada de un turno, compartidas por reduceTurn y verifyCaseAuditChain.
 * Devuelve el motivo del primer problema o null.
 */
/** ISO-8601 con zona explícita (Z u offset): sin zona, Date.parse depende de la zona horaria del runtime. */
const EXPLICIT_ZONE = /(Z|[+-]\d{2}:\d{2})$/;

export function turnInputIssue(input: AuditTurnInput, observedAt: string): string | null {
  if (!EXPLICIT_ZONE.test(observedAt)) return "observedAt debe tener zona horaria explícita (Z u offset): " + observedAt;
  if (!Number.isInteger(input.turnBudget) || input.turnBudget < 1) return "turnBudget debe ser un entero >= 1";
  if (!Number.isFinite(input.confidenceThreshold) || input.confidenceThreshold < 0 || input.confidenceThreshold > 1) return "confidenceThreshold fuera de 0..1";
  if (input.base) {
    const derived = ageInMonthsAt(input.base.birthDate, observedAt);
    if (Number.isNaN(derived) || derived !== input.base.ageMonths) {
      return "ageMonths (" + input.base.ageMonths + ") contradice birthDate (" + derived + " meses al " + observedAt + ")";
    }
  }
  return null;
}

/** SHA-256 de la entrada canónica del turno. */
export function computeInputHash(input: AuditTurnInput): string {
  return sha256Hex(canonicalJson(input));
}

/** traceHash = SHA-256(canonicalJson({ previousHash, turn })). Cambiar cualquier turno anterior rompe todos los siguientes. */
export function computeTraceHash(previousHash: string, turn: TraceTurnPayload): string {
  return sha256Hex(
    canonicalJson({
      previousHash,
      turn: {
        schemaVersion: turn.schemaVersion,
        caseId: turn.caseId,
        seq: turn.seq,
        turnId: turn.turnId,
        observedAt: turn.observedAt,
        inputHash: turn.inputHash,
        decisionHash: turn.decisionHash,
        ranOn: turn.ranOn,
        pagerEventId: turn.pagerEventId,
      },
    }),
  );
}

export type AuditField = "structure" | "schemaVersion" | "caseId" | "seq" | "inputHash" | "decision" | "decisionHash" | "previousHash" | "traceHash" | "reexecution" | "head";

export type AuditVerification =
  | { readonly ok: true; readonly turns: number; readonly headHash: string; readonly reexecuted: boolean }
  | {
      readonly ok: false;
      /** Índice (0-based) del primer turno alterado; para "head", el último. */
      readonly index: number;
      readonly field: AuditField;
      readonly expected: string;
      readonly actual: string;
      readonly message: string;
    };

export interface VerifyOptions {
  /** Si viene, re-ejecuta el motor turno a turno y compara cada decisión (botón «Verificar caso»). */
  readonly protocol?: TriageProtocol;
  /** Último traceHash anclado en el servidor / en la firma de Pablo. */
  readonly expectedHeadHash?: string;
}

/**
 * Verificación pura e isomórfica de la cadena de auditoría de un caso: recalcula inputHash, decisionHash y
 * traceHash de cada turno (y opcionalmente re-ejecuta el motor) y señala el índice exacto de la primera alteración.
 */
export function verifyCaseAuditChain(turns: readonly AuditTurn[], options: VerifyOptions = {}): AuditVerification {
  let previous = GENESIS_TRACE_HASH;
  let previousTime = Number.NEGATIVE_INFINITY;
  const caseId = turns[0]?.caseId ?? "";
  const seenTurnIds = new Set<string>();
  const seenObservationIds = new Set<string>();
  const facts: SlotObservation[] = [];
  const fail = (index: number, field: AuditField, expected: string, actual: string, message: string): AuditVerification => ({
    ok: false, index, field, expected, actual, message,
  });
  const expectedProtocolSha = options.protocol ? protocolSha256(options.protocol) : null;

  for (let i = 0; i < turns.length; i++) {
    const t = turns[i]!;
    try {
      if (!t || typeof t !== "object" || !t.input || !Array.isArray(t.input.ruleFacts) || !Array.isArray(t.input.modelFacts) || !t.decision) {
        return fail(i, "structure", "AuditTurn completo", "turno incompleto", "Al turno le faltan campos (input / decision).");
      }
      if (t.schemaVersion !== AUDIT_SCHEMA_VERSION) return fail(i, "schemaVersion", String(AUDIT_SCHEMA_VERSION), String(t.schemaVersion), "Versión de auditoría desconocida.");
      if (t.caseId !== caseId) return fail(i, "caseId", caseId, t.caseId, "El turno pertenece a otro caso.");
      if (t.seq !== i + 1) return fail(i, "seq", String(i + 1), String(t.seq), "Secuencia de turnos alterada (falta, sobra o se reordenó un turno).");
      // Mismas invariantes que reduceTurn: turnId único, tiempo estrictamente creciente, evidencia sellada con el turno.
      const time = Date.parse(t.observedAt);
      if (seenTurnIds.has(t.turnId)) return fail(i, "structure", "turnId único", t.turnId, "turnId repetido.");
      if (Number.isNaN(time) || time <= previousTime) return fail(i, "structure", "observedAt creciente", t.observedAt, "observedAt inválido o no creciente.");
      const sealed = [...t.input.ruleFacts, ...t.input.modelFacts];
      const bad = sealed.find((o) => o.turnId !== t.turnId || o.observedAt !== t.observedAt || o.accepted !== false);
      if (bad) return fail(i, "structure", t.turnId + " @ " + t.observedAt, bad.turnId + " @ " + bad.observedAt, "Hay evidencia que no está sellada con este turno.");
      if (t.input.modelFacts.some((o) => o.extractedBy === "deterministic")) {
        return fail(i, "structure", "modelFacts no determinísticos", "deterministic", "Un hecho del modelo se atribuye autoridad determinística.");
      }
      const dupId = sealed.find((o) => seenObservationIds.has(o.id) || sealed.filter((x) => x.id === o.id).length > 1);
      if (dupId) return fail(i, "structure", "ids de observación únicos", dupId.id, "Id de observación repetido en el caso.");
      const issue = turnInputIssue(t.input, t.observedAt);
      if (issue) return fail(i, "structure", "entrada de turno válida", issue, "La entrada del turno viola una invariante del reducer.");
      if (i > 0 && turns[i - 1]!.input.base && !t.input.base) return fail(i, "structure", "perfil base presente", "null", "Se borró el perfil base del caso.");
      if (i > 0) {
        const dropped = turns[i - 1]!.input.screenSlots.find((s) => !t.input.screenSlots.includes(s));
        if (dropped) return fail(i, "structure", "screenSlots acumulativos", dropped, "Se eliminó una pregunta de screening (el reducer solo las suma).");
      }
      for (const o of sealed) seenObservationIds.add(o.id);
      seenTurnIds.add(t.turnId);
      previousTime = time;

      const inputHash = computeInputHash(t.input);
      if (inputHash !== t.inputHash) return fail(i, "inputHash", inputHash, t.inputHash, "La evidencia del turno fue modificada.");
      let decisionHash: string;
      try {
        decisionHash = computeDecisionHash(t.decision);
      } catch (e) {
        return fail(i, "decision", "DecisionPayloadV2 válido", String(e instanceof Error ? e.message : e), "La decisión está mal formada.");
      }
      if (decisionHash !== t.decisionHash) return fail(i, "decisionHash", decisionHash, t.decisionHash, "La decisión no coincide con su hash.");
      if (t.previousHash !== previous) return fail(i, "previousHash", previous, t.previousHash, "La cadena está cortada: previousHash no es el traceHash del turno anterior.");
      const traceHash = computeTraceHash(previous, t);
      if (traceHash !== t.traceHash) return fail(i, "traceHash", traceHash, t.traceHash, "El traceHash del turno no coincide.");

      facts.push(...mergeRuleAndModelFacts(t.input.ruleFacts, t.input.modelFacts).facts);
      if (options.protocol) {
        if (t.decision.protocolSha256 !== expectedProtocolSha) {
          return fail(i, "reexecution", expectedProtocolSha!, t.decision.protocolSha256, "El turno se decidió con otro protocolo.");
        }
        const replayed = evaluateTriage({
          protocol: options.protocol,
          facts,
          base: t.input.base,
          screenSlots: t.input.screenSlots,
          confidenceThreshold: t.input.confidenceThreshold,
          turn: t.seq,
          turnsUsed: t.seq,
          turnBudget: t.input.turnBudget,
        });
        if (replayed.decisionHash !== t.decisionHash) {
          return fail(i, "reexecution", replayed.decisionHash, t.decisionHash,
            "Re-ejecutar el motor con la misma evidencia da otra decisión: " + decisionHashPayload(replayed.decisionPayload));
        }
      }
      previous = t.traceHash;
    } catch (e) {
      return fail(i, "structure", "turno válido", String(e instanceof Error ? e.message : e), "El turno no se pudo verificar.");
    }
  }
  if (options.expectedHeadHash !== undefined && options.expectedHeadHash !== previous) {
    return fail(Math.max(0, turns.length - 1), "head", options.expectedHeadHash, previous, "El último hash no coincide con el anclado en el servidor.");
  }
  return { ok: true, turns: turns.length, headHash: previous, reexecuted: Boolean(options.protocol) };
}
