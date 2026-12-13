import type { Branch, FactSlotId, PatientBase, SlotObservation } from "@upa/contracts";
import { createCaseState, reduceTurn, type CaseState, type TriageStatus, type TurnInput, type TurnResult } from "@upa/triage-core";
import { patientBaseFor, type DemoCase } from "./demo-cases";
import type { ObservationDraft } from "./extract-es";

/** Cómo viajó el turno. En TODOS los casos la decisión que se muestra es la de reduceTurn (misma función pura). */
export type Transport =
  | { readonly mode: "local" }
  /** parity: decisionHash Y traceHash del server == los del reduceTurn local (null si el server no los devolvió). */
  | { readonly mode: "online"; readonly serverDecisionHash: string | null; readonly serverTraceHash: string | null; readonly parity: boolean | null }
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

export interface Session {
  readonly demo: DemoCase;
  readonly state: CaseState;
  readonly result: TurnResult;
  readonly log: readonly TurnLogEntry[];
  /** Slots que el padre contestó «No sé»: no se vuelven a preguntar; quedan para Pablo. */
  readonly skipped: readonly FactSlotId[];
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
  const empty = { demo, state, result: prepared.result, log: [], skipped: [] } satisfies Session;
  return commitTurn(empty, prepared, [], { kind: "base", title: "Perfil base: " + base.childName + ", " + base.ageMonths + " meses, " + base.weightKg + " kg" }, { mode: "local" });
}

/**
 * Modo Online: POST /api/consult. Si el endpoint todavía no existe, no hay red o tarda más de 1,5 s,
 * fallback inmediato al motor local. Si el server responde decisionHash / traceHash, se comparan bit a bit con los locales.
 */
export async function consultOnline(session: Session, input: TurnInput, local: { decisionHash: string; traceHash: string }): Promise<Transport> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch("/api/consult", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ caseId: session.state.caseId, revision: session.state.seq, patientBase: session.state.base, turnInput: input }),
      signal: controller.signal,
    });
    if (!res.ok) return { mode: "fallback", reason: "API " + res.status };
    // Leer el cuerpo dentro del mismo try: un timeout o JSON inválido es fallback, nunca "Online".
    const json: unknown = await res.json();
    if (!json || typeof json !== "object") return { mode: "fallback", reason: "respuesta inválida" };
    const serverDecisionHash = pickHash(json, "decisionHash");
    const serverTraceHash = pickHash(json, "traceHash");
    // Paridad solo si el server devolvió LOS DOS hashes; uno solo no certifica nada.
    const parity = serverDecisionHash === null || serverTraceHash === null ? null : serverDecisionHash === local.decisionHash && serverTraceHash === local.traceHash;
    return { mode: "online", serverDecisionHash, serverTraceHash, parity };
  } catch (e) {
    return { mode: "fallback", reason: e instanceof DOMException && e.name === "AbortError" ? "timeout 1,5 s" : e instanceof SyntaxError ? "respuesta inválida" : "sin red" };
  } finally {
    clearTimeout(timer);
  }
}

/** Busca el hash en la raíz, en evaluation o en audit de la respuesta (el contrato de /api/consult lo cierra el PR del API). */
function pickHash(json: unknown, key: "decisionHash" | "traceHash"): string | null {
  if (!json || typeof json !== "object") return null;
  const o = json as Record<string, unknown>;
  for (const c of [o, o.evaluation, o.audit]) {
    if (c && typeof c === "object" && typeof (c as Record<string, unknown>)[key] === "string") return (c as Record<string, string>)[key] ?? null;
  }
  return null;
}
