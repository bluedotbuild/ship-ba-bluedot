import { canonicalJson, decisionHashPayload, GENESIS_TRACE_HASH, type AuditTurn, type TraceTurnPayload } from "@upa/triage-core";

/** SHA-256 con WebCrypto nativo del browser (implementación independiente del sha256 puro del motor). */
export async function webSha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export const webCryptoAvailable = () => typeof crypto !== "undefined" && typeof crypto.subtle?.digest === "function";

/** Pre-imagen exacta del traceHash (misma forma que computeTraceHash de @upa/triage-core). */
export function tracePreimage(previousHash: string, t: TraceTurnPayload): string {
  return canonicalJson({
    previousHash,
    turn: {
      schemaVersion: t.schemaVersion,
      caseId: t.caseId,
      seq: t.seq,
      turnId: t.turnId,
      observedAt: t.observedAt,
      inputHash: t.inputHash,
      decisionHash: t.decisionHash,
      ranOn: t.ranOn,
      pagerEventId: t.pagerEventId,
    },
  });
}

export type WebField = "previousHash" | "inputHash" | "decisionHash" | "traceHash" | "decision";

export type WebChainResult =
  | { readonly ok: true; readonly turns: number; readonly headHash: string; readonly ms: number }
  | { readonly ok: false; readonly index: number; readonly field: WebField; readonly ms: number };

/**
 * Recalcula con WebCrypto inputHash, decisionHash y traceHash de cada turno desde el génesis (64 ceros).
 * Es la segunda opinión del botón «Verificar caso»: si el sha256 puro del motor y el del browser coinciden,
 * hay paridad bit a bit.
 */
export async function webVerifyChain(turns: readonly AuditTurn[], expectedHeadHash?: string): Promise<WebChainResult> {
  const t0 = performance.now();
  const ms = () => Math.round((performance.now() - t0) * 100) / 100;
  let previous = GENESIS_TRACE_HASH;
  for (let i = 0; i < turns.length; i++) {
    const t = turns[i]!;
    if (t.previousHash !== previous) return { ok: false, index: i, field: "previousHash", ms: ms() };
    if ((await webSha256Hex(canonicalJson(t.input))) !== t.inputHash) return { ok: false, index: i, field: "inputHash", ms: ms() };
    let decision: string;
    try {
      decision = decisionHashPayload(t.decision);
    } catch {
      return { ok: false, index: i, field: "decision", ms: ms() };
    }
    if ((await webSha256Hex(decision)) !== t.decisionHash) return { ok: false, index: i, field: "decisionHash", ms: ms() };
    const trace = await webSha256Hex(tracePreimage(previous, t));
    if (trace !== t.traceHash) return { ok: false, index: i, field: "traceHash", ms: ms() };
    previous = trace;
  }
  if (expectedHeadHash !== undefined && expectedHeadHash !== previous) return { ok: false, index: Math.max(0, turns.length - 1), field: "traceHash", ms: ms() };
  return { ok: true, turns: turns.length, headHash: previous, ms: ms() };
}

/** Verifica SOLO el último turno (badge en vivo después de cada turno). */
export async function webVerifyTurn(t: AuditTurn): Promise<boolean> {
  try {
    const [input, decision, trace] = await Promise.all([
      webSha256Hex(canonicalJson(t.input)),
      webSha256Hex(decisionHashPayload(t.decision)),
      webSha256Hex(tracePreimage(t.previousHash, t)),
    ]);
    return input === t.inputHash && decision === t.decisionHash && trace === t.traceHash;
  } catch {
    return false;
  }
}

export const short = (hex: string, n = 12) => hex.slice(0, n);
