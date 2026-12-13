import { describe, expect, it } from "vitest";
import { LUCAS_BASE, LUCAS_FACT_RETRACTIONS_ABSENT, LUCAS_FACT_RR, LUCAS_FACT_TEMP } from "@upa/contracts/fixtures";
import {
  GENESIS_TRACE_HASH,
  PEDIATRIC_PROTOCOL,
  buildPediatricProtocol,
  computeInputHash,
  computeTraceHash,
  createCaseState,
  reduceTurn,
  verifyCaseAuditChain,
  type AuditTurn,
  type CaseState,
} from "../src";
import { obs } from "./helpers";

function lucasCase(): CaseState {
  let s = createCaseState({ caseId: "case-lucas", base: LUCAS_BASE });
  s = reduceTurn(s, { turnId: "t1", observedAt: "2026-12-13T03:00:40-03:00", modelFacts: [LUCAS_FACT_TEMP, LUCAS_FACT_RR] }).state;
  s = reduceTurn(s, { turnId: "t2", observedAt: "2026-12-13T03:02:10-03:00", ruleFacts: [LUCAS_FACT_RETRACTIONS_ABSENT] }).state;
  s = reduceTurn(s, { turnId: "t3", observedAt: "2026-12-13T09:00:50-03:00", ruleFacts: [obs("intercostal_retractions", true, { id: "ret-6h", source: "measured_widget", extractedBy: "deterministic" })] }).state;
  return s;
}

describe("traceHash encadenado + verifyCaseAuditChain («Verificar caso»)", () => {
  it("génesis = 64 ceros y cada turno encadena el anterior", () => {
    const s = lucasCase();
    expect(GENESIS_TRACE_HASH).toBe("0".repeat(64));
    expect(s.audit[0]!.previousHash).toBe(GENESIS_TRACE_HASH);
    for (let i = 1; i < s.audit.length; i++) expect(s.audit[i]!.previousHash).toBe(s.audit[i - 1]!.traceHash);
    expect(s.headHash).toBe(s.audit[2]!.traceHash);
    expect(s.audit.map((t) => t.decision.status)).toEqual(["collecting", "ready", "tripped"]);
  });

  it("cadena íntegra → ok, con re-ejecución del motor y head anclado", () => {
    const s = lucasCase();
    expect(verifyCaseAuditChain(s.audit)).toEqual({ ok: true, turns: 3, headHash: s.headHash, reexecuted: false });
    expect(verifyCaseAuditChain(s.audit, { protocol: PEDIATRIC_PROTOCOL, expectedHeadHash: s.headHash })).toMatchObject({ ok: true, reexecuted: true });
    // Sobrevive a JSON (lo que se exporta / persiste).
    const roundTrip = JSON.parse(JSON.stringify(s.audit)) as AuditTurn[];
    expect(verifyCaseAuditChain(roundTrip, { protocol: PEDIATRIC_PROTOCOL })).toMatchObject({ ok: true });
  });

  it("alterar la evidencia de un turno → falla en ese índice exacto (inputHash)", () => {
    const s = lucasCase();
    const turns = structuredClone(s.audit) as AuditTurn[];
    (turns[1]!.input.ruleFacts[0] as { value: unknown }).value = true;
    expect(verifyCaseAuditChain(turns)).toMatchObject({ ok: false, index: 1, field: "inputHash" });
  });

  it("alterar la decisión → falla en decisionHash; recalcular solo ese hash rompe el traceHash", () => {
    const s = lucasCase();
    const turns = structuredClone(s.audit) as AuditTurn[];
    (turns[2]!.decision as { status: string }).status = "ready";
    expect(verifyCaseAuditChain(turns)).toMatchObject({ ok: false, index: 2, field: "decisionHash" });
  });

  it("reconstruir toda la cadena con evidencia adulterada pasa los hashes pero falla la re-ejecución o el head anclado", () => {
    const s = lucasCase();
    const forged = structuredClone(s.audit) as AuditTurn[];
    // El atacante borra el tiraje del turno 3 y recalcula inputHash + traceHash, pero deja la decisión original.
    const t3 = forged[2]!;
    (t3.input as unknown as { ruleFacts: unknown[] }).ruleFacts = [];
    (t3 as { inputHash: string }).inputHash = computeInputHash(t3.input);
    (t3 as { traceHash: string }).traceHash = computeTraceHash(t3.previousHash, t3);
    expect(verifyCaseAuditChain(forged)).toMatchObject({ ok: true });
    expect(verifyCaseAuditChain(forged, { protocol: PEDIATRIC_PROTOCOL })).toMatchObject({ ok: false, index: 2, field: "reexecution" });
    expect(verifyCaseAuditChain(forged, { expectedHeadHash: s.headHash })).toMatchObject({ ok: false, field: "head" });
  });

  it("borrar o reordenar un turno → falla seq; cortar la cadena → previousHash", () => {
    const s = lucasCase();
    expect(verifyCaseAuditChain([s.audit[0]!, s.audit[2]!])).toMatchObject({ ok: false, index: 1, field: "seq" });
    const cut = structuredClone(s.audit) as AuditTurn[];
    (cut[1] as { previousHash: string }).previousHash = GENESIS_TRACE_HASH;
    expect(verifyCaseAuditChain(cut)).toMatchObject({ ok: false, index: 1, field: "previousHash" });
  });

  it("re-ejecutar con otro protocolo (hot-swap) se detecta", () => {
    const s = lucasCase();
    expect(verifyCaseAuditChain(s.audit, { protocol: buildPediatricProtocol({ tachypneaUnder12mRpm: 50 }) })).toMatchObject({ ok: false, index: 0, field: "reexecution" });
  });

  it("hallazgos del review: invariantes del reducer en el verificador y JSON incompleto → índice, no excepción", () => {
    const s = lucasCase();
    const noInput = structuredClone(s.audit) as AuditTurn[];
    delete (noInput[1] as { input?: unknown }).input;
    expect(verifyCaseAuditChain(noInput)).toMatchObject({ ok: false, index: 1, field: "structure" });

    const resealed = structuredClone(s.audit) as AuditTurn[];
    (resealed[1]!.input.ruleFacts[0] as { observedAt: string }).observedAt = "2026-12-13T03:00:40-03:00";
    expect(verifyCaseAuditChain(resealed)).toMatchObject({ ok: false, index: 1, field: "structure" });

    const spoofed = structuredClone(s.audit) as AuditTurn[];
    (spoofed[0]!.input.modelFacts[0] as { extractedBy: string }).extractedBy = "deterministic";
    expect(verifyCaseAuditChain(spoofed)).toMatchObject({ ok: false, index: 0, field: "structure" });
  });

  it("re-review: el verificador rechaza ids repetidos, turnBudget inválido y perfiles incoherentes aunque se recalculen los hashes", () => {
    const s = lucasCase();
    const rehash = (turns: AuditTurn[]) => {
      let prev = GENESIS_TRACE_HASH;
      for (const t of turns) {
        (t as { inputHash: string }).inputHash = computeInputHash(t.input);
        (t as { previousHash: string }).previousHash = prev;
        (t as { traceHash: string }).traceHash = computeTraceHash(prev, t);
        prev = t.traceHash;
      }
      return turns;
    };
    const dupIds = structuredClone(s.audit) as AuditTurn[];
    (dupIds[2]!.input.ruleFacts[0] as { id: string }).id = dupIds[1]!.input.ruleFacts[0]!.id;
    expect(verifyCaseAuditChain(rehash(dupIds))).toMatchObject({ ok: false, index: 2, field: "structure" });
    const budget = structuredClone(s.audit) as AuditTurn[];
    (budget[0]!.input as { turnBudget: number }).turnBudget = 0;
    expect(verifyCaseAuditChain(rehash(budget))).toMatchObject({ ok: false, index: 0, field: "structure" });
    const age = structuredClone(s.audit) as AuditTurn[];
    (age[0]!.input.base as { ageMonths: number }).ageMonths = 3;
    expect(verifyCaseAuditChain(rehash(age))).toMatchObject({ ok: false, index: 0, field: "structure" });
  });

  it("los metadatos operativos (pagerEventId, ranOn) y la separación reglas/modelo entran a la traza", () => {
    const a = createCaseState({ caseId: "c", base: LUCAS_BASE });
    const t = { turnId: "t1", observedAt: "2026-12-13T03:00:40-03:00" };
    const ruleOnly = reduceTurn(a, { ...t, ruleFacts: [LUCAS_FACT_TEMP] }).audit;
    const modelOnly = reduceTurn(a, { ...t, modelFacts: [LUCAS_FACT_TEMP] }).audit;
    const device = reduceTurn(a, { ...t, ruleFacts: [LUCAS_FACT_TEMP], ranOn: "device" }).audit;
    expect(ruleOnly.decisionHash).toBe(modelOnly.decisionHash);
    expect(ruleOnly.traceHash).not.toBe(modelOnly.traceHash);
    expect(ruleOnly.traceHash).not.toBe(device.traceHash);
  });

  it("cadena vacía es válida y su head es el génesis", () => {
    expect(verifyCaseAuditChain([])).toEqual({ ok: true, turns: 0, headHash: GENESIS_TRACE_HASH, reexecuted: false });
  });
});
