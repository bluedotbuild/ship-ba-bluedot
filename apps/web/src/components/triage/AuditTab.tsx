"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { FactSlotId } from "@upa/contracts";
import { LUCAS_DIAGNOSIS } from "@upa/contracts/fixtures";
import {
  calculatePediatricDose,
  canonicalJson,
  DOSING_CATALOG,
  DOSING_CATALOG_VERSION,
  GENESIS_TRACE_HASH,
  PEDIATRIC_PROTOCOL,
  verifyCaseAuditChain,
  type AuditTurn,
  type AuditVerification,
  type DoseResult,
  type DrugId,
} from "@upa/triage-core";
import type { DiagnoseResponse } from "@/lib/triage/orchestrator";
import { diagnoseOnline, signOnline, type Session } from "./session";
import { webCryptoAvailable, webSha256Hex, webVerifyChain, type WebChainResult } from "./webcrypto";

const slotLabel = (id: FactSlotId) => PEDIATRIC_PROTOCOL.slots.find((s) => s.id === id)?.label ?? id;
const DOCTOR = "Dr. Pablo Alfaro";

interface DemoDifferential {
  readonly id: string;
  readonly label: string;
  readonly reasoning: string;
  readonly mustNotMiss: boolean;
}

/** Diferenciales de EJEMPLO (sintéticos). En producción los propone /api/diagnose sobre el JSON estructurado. */
function demoDifferentials(session: Session): DemoDifferential[] {
  if (session.demo.id === "lucas") return LUCAS_DIAGNOSIS.differentials.map((d) => ({ id: d.id, label: d.label, reasoning: d.reasoning, mustNotMiss: d.mustNotMiss }));
  return [
    { id: "dx-ivas", label: "Infección viral de vía aérea superior", reasoning: "Fiebre sin signos de alarma ni dificultad respiratoria.", mustNotMiss: false },
    { id: "dx-bronquiolitis", label: "Bronquiolitis leve", reasoning: "Compatible si hay tos y rinorrea, sin tiraje ni taquipnea.", mustNotMiss: false },
    { id: "dx-neumonia", label: "Neumonía", reasoning: "No se puede descartar sin examen físico.", mustNotMiss: true },
  ];
}

/** "500,0" o "500.5" → número; vacío u otra cosa → NaN (dosing.ts lo bloquea como invalid_prior_dose: hay que cargar 0 explícito). */
function parseLocaleNumber(raw: string): number {
  const s = raw.trim().replace(",", ".");
  return /^\d+(?:\.\d+)?$/.test(s) ? Number(s) : Number.NaN;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] extends object ? Mutable<T[K]> : T[K] };

/** Muta 1 dato de un turno EN MEMORIA (copia): flip de un hecho si hay evidencia; si no, 1 hex del decisionHash. */
function tamper(turns: readonly AuditTurn[], index: number): { turns: AuditTurn[]; description: string } {
  const copy = JSON.parse(JSON.stringify(turns)) as Mutable<AuditTurn>[];
  const t = copy[index]!;
  const fact = t.input.ruleFacts[0];
  if (fact) {
    const before = fact.value;
    fact.value = typeof before === "boolean" ? !before : typeof before === "number" ? before + 1 : before;
    return { turns: copy as AuditTurn[], description: "Turno #" + t.seq + ": " + fact.slot + " " + String(before) + " → " + String(fact.value) };
  }
  const last = t.decisionHash.slice(-1);
  t.decisionHash = t.decisionHash.slice(0, -1) + (last === "0" ? "1" : "0");
  return { turns: copy as AuditTurn[], description: "Turno #" + t.seq + ": último hex del decisionHash " + last + " → " + t.decisionHash.slice(-1) };
}

function VerifyResult({ core, web, coreMs }: { core: AuditVerification; web: WebChainResult | null; coreMs: number }) {
  return (
    <div className="flex flex-col gap-1 text-sm" aria-live="polite">
      {core.ok ? (
        <p className="rounded-lg border-2 border-blue-800 bg-blue-50 p-2 font-semibold text-blue-950">
          <span aria-hidden="true">✓ </span>verifyCaseAuditChain: {core.turns} turnos íntegros, motor re-ejecutado turno a turno ({coreMs.toFixed(2)} ms). head {core.headHash.slice(0, 12)}
        </p>
      ) : (
        <p role="alert" className="rounded-lg border-4 border-orange-700 bg-orange-50 p-2 font-semibold text-orange-950">
          <span aria-hidden="true">⚠ </span>Alteración detectada en el turno índice {core.index} (#{core.index + 1}) · campo <code>{core.field}</code>: {core.message}
        </p>
      )}
      {web === null ? (
        <p className="text-slate-600">○ WebCrypto no disponible en este contexto (requiere HTTPS o localhost).</p>
      ) : web.ok ? (
        <p className="rounded-lg border border-blue-800 bg-white p-2 text-blue-950">
          <span aria-hidden="true">✓ </span>WebCrypto (crypto.subtle.digest): misma cadena desde génesis, bit a bit ({web.ms.toFixed(2)} ms).
        </p>
      ) : (
        <p className="rounded-lg border-2 border-orange-700 bg-white p-2 text-orange-950">
          <span aria-hidden="true">⚠ </span>WebCrypto también lo detecta: turno índice {web.index}, campo <code>{web.field}</code>.
        </p>
      )}
    </div>
  );
}

type Signature =
  | {
      kind: "signed";
      signedAt: string;
      proposalHash: string;
      revision: number;
      headHash: string;
      /** Solo Online: la firma del server cubre la selección concreta (cambiarla invalida la firma). */
      server?: { signatureHash: string; selectedDiagnosisId: string; selectedTreatmentId: string; clinicianAuth: "bearer" | "demo-unauthenticated" };
    }
  | { kind: "rejected"; message: string };

type RemoteProposal = { kind: "idle" } | { kind: "loading" } | { kind: "ok"; data: DiagnoseResponse; ms: number } | { kind: "error"; reason: string };

/** Propuesta real del server: diferenciales + planes + dosis de calculatePediatricDose, firmada con /api/sign. */
function OnlineProposalPanel({
  data,
  ms,
  caseRevision,
  chosen,
  onChoose,
  chosenTx,
  onChooseTx,
  signing,
  onSign,
  onReload,
  signature,
  signatureValid,
}: {
  data: DiagnoseResponse;
  ms: number;
  caseRevision: number;
  chosen: string | null;
  onChoose: (id: string) => void;
  chosenTx: string | null;
  onChooseTx: (id: string) => void;
  signing: boolean;
  onSign: () => void;
  onReload: () => void;
  signature: Signature | null;
  signatureValid: boolean;
}) {
  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-lg border border-indigo-700 bg-indigo-50 p-2 text-xs font-semibold text-indigo-950">
        <span aria-hidden="true">☁ </span>Propuesta de /api/diagnose · modo {data.mode === "llm" ? "LLM (AI Gateway) + dosis determinísticas" : "determinístico (sin API key)"} · {ms} ms
        {data.modelError ? " · LLM no disponible: " + data.modelError : ""}
      </p>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-sm font-semibold text-slate-900">Diferenciales propuestos por el server (ranking no calibrado)</legend>
        {data.proposal.differentials.map((d) => (
          <label key={d.id} className={"flex cursor-pointer gap-2 rounded-lg border-2 p-2 text-sm " + (chosen === d.id ? "border-indigo-800 bg-indigo-50" : "border-slate-200")}>
            <input type="radio" name="dx-online" value={d.id} checked={chosen === d.id} onChange={() => onChoose(d.id)} />
            <span>
              <b>
                {d.rank}. {d.label}
              </b>
              {d.mustNotMiss && <span className="ml-1 rounded border border-amber-700 bg-amber-50 px-1 text-xs font-semibold text-amber-950">! no perder</span>}
              <span className="block text-xs text-slate-700">{d.reasoning}</span>
            </span>
          </label>
        ))}
        {(data.proposal.ruleOut ?? []).length > 0 && (
          <p className="rounded-lg border-2 border-amber-700 bg-amber-50 p-2 text-xs font-semibold text-amber-950">
            ! A descartar (no hay que perderlo, fuera del top 3): {(data.proposal.ruleOut ?? []).map((r) => r.label).join(" · ")}
          </p>
        )}
      </fieldset>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-sm font-semibold text-slate-900">Plan (catálogo cerrado)</legend>
        {data.proposal.treatments.map((t) => (
          <label key={t.id} className={"flex cursor-pointer gap-2 rounded-lg border-2 p-2 text-sm " + (chosenTx === t.id ? "border-indigo-800 bg-indigo-50" : "border-slate-200")}>
            <input type="radio" name="tx-online" value={t.id} checked={chosenTx === t.id} onChange={() => onChooseTx(t.id)} />
            <span>
              <b>{t.label}</b>
              {t.homeCare.length > 0 && <span className="block text-xs text-slate-700">{t.homeCare.join(" · ")}</span>}
            </span>
          </label>
        ))}
      </fieldset>
      <div className="overflow-auto rounded-lg border border-slate-200">
        <table className="w-full text-left text-xs">
          <caption className="px-2 py-1 text-left text-xs text-slate-600">Dosis calculadas por el server con dosing.ts ({data.proposal.dosingCatalogVersion}) · asume 0 dosis en las últimas 24 h: Pablo lo confirma</caption>
          <thead className="bg-slate-100">
            <tr>
              <th className="px-2 py-1">Fármaco</th>
              <th className="px-2 py-1">Dosis</th>
              <th className="px-2 py-1">Estado</th>
            </tr>
          </thead>
          <tbody>
            {data.proposal.dosing.map(({ drug, result: d }) => (
              <tr key={drug} className="border-t border-slate-200 align-top">
                <td className="px-2 py-1 font-semibold">{DOSING_CATALOG[drug]?.name ?? drug}</td>
                <td className="px-2 py-1">
                  {d.ok ? (
                    <>
                      <b>{d.doseMg} mg</b> c/{d.everyHours} h · {d.mgPerKgPerDose} mg/kg · máx {d.dosesPerDay} tomas = {d.maxDailyMg} mg/día
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="px-2 py-1">{d.ok ? <span className="font-semibold text-blue-900">✓ Habilitado</span> : <span className="font-semibold text-orange-900">⛔ Bloqueado: {d.explanation}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-600">{data.proposal.disclaimer}</p>
      <span className="font-mono text-xs text-slate-700">
        revision {data.revision} (caso en {caseRevision}) · proposalHash {data.proposalHash.slice(0, 12)} · head {data.headHash.slice(0, 12)}
      </span>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!chosen || !chosenTx || signing || signatureValid} onClick={onSign} className="rounded-lg border-2 border-blue-900 bg-blue-900 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">
          {signing ? "✍ Firmando en /api/sign…" : "✍ Firmar y emitir indicación (/api/sign)"}
        </button>
        {data.revision !== caseRevision && (
          <button type="button" onClick={onReload} className="rounded-lg border-2 border-slate-600 px-3 py-2 text-sm font-semibold">
            ↺ Recargar propuesta (rev {caseRevision})
          </button>
        )}
      </div>
      {!chosen && <p className="text-xs text-slate-600">Elegí un diferencial para habilitar la firma.</p>}
      {signature?.kind === "rejected" && (
        <p role="alert" className="rounded-lg border-2 border-orange-700 bg-orange-50 p-2 text-sm font-semibold text-orange-950">
          <span aria-hidden="true">⛔ </span>
          {signature.message}
        </p>
      )}
      {signature?.kind === "signed" && !signatureValid && (
        <p role="alert" className="rounded-lg border-2 border-orange-700 bg-orange-50 p-2 text-sm font-semibold text-orange-950">
          <span aria-hidden="true">⚠ </span>Firma invalidada: cambió el caso (rev {signature.revision} → {caseRevision}) o la selección de diagnóstico / plan después de firmar. Volvé a firmar.
        </p>
      )}
      {signature?.kind === "signed" && signatureValid && (
        <p role="status" className="rounded-lg border-2 border-blue-800 bg-blue-50 p-2 text-sm text-blue-950">
          <b>✓ Firmado por {DOCTOR} en el server</b>
          {signature.server?.clinicianAuth === "demo-unauthenticated" && <span className="ml-1 rounded border border-slate-500 bg-white px-1 text-xs font-semibold text-slate-800">○ firma demo sin credencial</span>} · {new Date(signature.signedAt).toLocaleString("es-AR", { timeZone: "America/Buenos_Aires", hourCycle: "h23" })} (hora de Buenos Aires)
          <br />
          <span className="font-mono text-xs">
            signatureHash {signature.server?.signatureHash.slice(0, 16)} · proposalHash {signature.proposalHash.slice(0, 16)} · revision {signature.revision} · head {signature.headHash.slice(0, 12)}
          </span>
        </p>
      )}
    </div>
  );
}

export function AuditTab({ session, onGoConsult }: { session: Session; onGoConsult: () => void }) {
  const { state } = session;
  const e = session.result.evaluation;
  const [tampered, setTampered] = useState<{ turns: AuditTurn[]; description: string } | null>(null);
  const [tamperIndex, setTamperIndex] = useState<number | null>(null);
  const [result, setResult] = useState<{ core: AuditVerification; web: WebChainResult | null; coreMs: number } | null>(null);
  const chain = tampered?.turns ?? state.audit;

  const defaultIndex = useMemo(() => {
    for (let i = state.audit.length - 1; i >= 0; i--) if (state.audit[i]!.input.ruleFacts.length > 0) return i;
    return state.audit.length - 1;
  }, [state.audit]);
  const idx = tamperIndex !== null && tamperIndex < state.audit.length ? tamperIndex : defaultIndex;

  // Cada verificación tiene un id: una promesa vieja (verificar → alterar → restaurar rápido) nunca pisa la actual.
  const verifyRun = useRef(0);
  const verify = async (turns: readonly AuditTurn[]) => {
    const run = ++verifyRun.current;
    const t0 = performance.now();
    const core = verifyCaseAuditChain(turns, { protocol: PEDIATRIC_PROTOCOL, expectedHeadHash: state.headHash });
    const coreMs = performance.now() - t0;
    const web = webCryptoAvailable() ? await webVerifyChain(turns, state.headHash) : null;
    if (run === verifyRun.current) setResult({ core, web, coreMs });
  };

  // Un turno nuevo invalida el resultado y la alteración anteriores.
  useEffect(() => {
    verifyRun.current++;
    setResult(null);
    setTampered(null);
  }, [state.headHash]);

  // --- Propuesta, dosis y firma ---
  const ready = e.canProceedToDiagnosis;
  const differentials = useMemo(() => demoDifferentials(session), [session]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [given, setGiven] = useState<Record<DrugId, { mg: string; doses: string }>>({ paracetamol: { mg: "0", doses: "0" }, ibuprofen: { mg: "0", doses: "0" } });
  const [proposal, setProposal] = useState<{ revision: number; headHash: string } | null>(null);
  const [proposalHash, setProposalHash] = useState<string | null>(null);
  const [signature, setSignature] = useState<Signature | null>(null);

  // --- Modo Online: propuesta real de /api/diagnose y firma real en /api/sign ---
  const link = session.online;
  const [remote, setRemote] = useState<RemoteProposal>({ kind: "idle" });
  const [chosenTx, setChosenTx] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const diagnoseRun = useRef(0);
  const fetchProposal = async () => {
    if (!link) return;
    const run = ++diagnoseRun.current;
    setRemote({ kind: "loading" });
    setChosen(null);
    setChosenTx(null);
    setSignature(null);
    const res = await diagnoseOnline(link);
    if (run !== diagnoseRun.current) return;
    if (res.ok) {
      setRemote({ kind: "ok", data: res.data, ms: res.ms });
      setChosenTx(res.data.treatments[0]?.id ?? null);
    } else setRemote({ kind: "error", reason: res.reason + (res.message ? ": " + res.message : "") });
  };
  useEffect(() => {
    if (ready && link && remote.kind === "idle") void fetchProposal();
    // fetchProposal solo depende de link (ya en deps): se pide UNA vez al quedar listo; después, «Recargar propuesta».
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, link, remote.kind]);
  // Si el caso perdió el vínculo Online (fallback), toda operación remota pendiente queda invalidada.
  useEffect(() => {
    if (link) return;
    diagnoseRun.current++;
    setRemote({ kind: "idle" });
    setSigning(false);
  }, [link]);
  const onlineProposal = link && remote.kind === "ok" && remote.data.caseId === link.caseId ? remote.data : null;

  const signRemote = async () => {
    if (!link || !onlineProposal || !chosen || !chosenTx || signing) return;
    const run = diagnoseRun.current;
    setSigning(true);
    const res = await signOnline(link, onlineProposal, { selectedDiagnosisId: chosen, selectedTreatmentId: chosenTx, clinicianName: DOCTOR });
    // Una firma que vuelve después de perder el vínculo o de recargar la propuesta no pisa el estado actual.
    if (run !== diagnoseRun.current) return;
    setSigning(false);
    if (res.ok) {
      setSignature({
        kind: "signed",
        signedAt: res.data.signedAt,
        proposalHash: res.data.proposalHash,
        revision: res.data.revision,
        headHash: res.data.headHash,
        server: { signatureHash: res.data.signatureHash, selectedDiagnosisId: res.data.selectedDiagnosisId, selectedTreatmentId: res.data.selectedTreatmentId, clinicianAuth: res.data.clinicianAuth },
      });
    } else {
      const head =
        res.status === 409
          ? "409 · El server rechazó la firma (" + (res.code ?? "conflicto") + ")"
          : res.status === 401
            ? "401 · Firma reservada al pediatra: el server tiene UPA_CLINICIAN_KEY y esta demo no envía credencial"
            : "No se pudo firmar online (" + res.reason + ")";
      setSignature({ kind: "rejected", message: head + (res.message && res.status !== 401 ? ": " + res.message : "") });
    }
  };

  useEffect(() => {
    if (ready && proposal === null) setProposal({ revision: state.seq, headHash: state.headHash });
  }, [ready, proposal, state.seq, state.headHash]);

  const doses: DoseResult[] = useMemo(() => {
    const base = state.base;
    if (!base) return [];
    return (Object.keys(DOSING_CATALOG) as DrugId[]).map((drug) =>
      calculatePediatricDose({
        drug,
        weightKg: base.weightKg,
        ageMonths: base.ageMonths,
        allergies: base.allergies,
        mgGivenLast24h: parseLocaleNumber(given[drug].mg),
        dosesGivenLast24h: parseLocaleNumber(given[drug].doses),
      }),
    );
  }, [state.base, given]);

  const proposalPayload = useMemo(
    () =>
      proposal && chosen
        ? canonicalJson({
            caseId: state.caseId,
            revision: proposal.revision,
            headHash: proposal.headHash,
            decisionHash: e.decisionHash,
            chosenDifferentialId: chosen,
            doses: doses.flatMap((d) => (d.ok ? [{ drug: d.drug, doseMg: d.doseMg, everyHours: d.everyHours, maxDailyMg: d.maxDailyMg }] : [])),
            dosingCatalog: DOSING_CATALOG_VERSION,
            note: note.trim(),
          })
        : null,
    [proposal, chosen, state.caseId, e.decisionHash, doses, note],
  );

  useEffect(() => {
    let alive = true;
    setProposalHash(null);
    if (proposalPayload && webCryptoAvailable()) void webSha256Hex(proposalPayload).then((h) => alive && setProposalHash(h));
    return () => {
      alive = false;
    };
  }, [proposalPayload]);

  const invalidInputs = doses.some((d) => !d.ok && (d.reason === "invalid_prior_dose" || d.reason === "invalid_weight" || d.reason === "invalid_age"));
  const signatureValid =
    signature?.kind === "signed" &&
    signature.proposalHash === (onlineProposal ? onlineProposal.proposalHash : proposalHash) &&
    signature.revision === state.seq &&
    signature.headHash === state.headHash &&
    (!onlineProposal || (signature.server !== undefined && signature.server.selectedDiagnosisId === chosen && signature.server.selectedTreatmentId === chosenTx));

  const sign = () => {
    if (!proposal || !proposalHash || invalidInputs) return;
    if (proposal.revision !== state.seq || proposal.headHash !== state.headHash) {
      setSignature({ kind: "rejected", message: "409 · La propuesta se armó sobre la revisión " + proposal.revision + " y el caso ya está en la " + state.seq + ". Recargá la propuesta antes de firmar." });
      return;
    }
    setSignature({ kind: "signed", signedAt: new Date().toISOString(), proposalHash, revision: proposal.revision, headHash: proposal.headHash });
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <section aria-labelledby="chain-title" className="flex min-w-0 flex-col gap-3 rounded-xl border border-slate-300 bg-white p-4">
        <h2 id="chain-title" className="text-lg font-bold text-slate-900">Cadena criptográfica traceHash</h2>
        <p className="text-xs text-slate-600">
          traceHash = SHA-256(canonicalJson(previousHash, turno)) desde el génesis <code className="font-mono">{GENESIS_TRACE_HASH.slice(0, 16)}…</code>. Cambiar cualquier byte de un turno rompe ese turno y todos los siguientes.
        </p>
        <div className="overflow-auto rounded-lg border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-100">
              <tr>
                <th className="px-2 py-1">seq</th>
                <th className="px-2 py-1">status · branch</th>
                <th className="px-2 py-1">decisionHash</th>
                <th className="px-2 py-1">previous → traceHash</th>
                <th className="px-2 py-1">hechos</th>
              </tr>
            </thead>
            <tbody>
              {chain.map((t, i) => {
                const altered = tampered !== null && i === idx;
                return (
                  <tr key={t.turnId} className={"border-t border-slate-200 " + (altered ? "bg-orange-50" : "")}>
                    <td className="px-2 py-1 font-mono">
                      {altered && <span aria-label="turno alterado">⚠ </span>}#{t.seq}
                    </td>
                    <td className="px-2 py-1">
                      {t.decision.status} · {t.decision.branch ?? "—"}
                    </td>
                    <td className="px-2 py-1 font-mono" title={t.decisionHash}>
                      {t.decisionHash.slice(0, 12)}
                    </td>
                    <td className="px-2 py-1 font-mono" title={t.previousHash + " → " + t.traceHash}>
                      {t.previousHash.slice(0, 6)}→{t.traceHash.slice(0, 12)}
                    </td>
                    <td className="px-2 py-1">
                      {t.decision.normalizedFacts.length} aceptados · {t.decision.pendingFacts.length} pendientes
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void verify(chain)} className="rounded-lg border-2 border-blue-800 bg-blue-800 px-3 py-2 text-sm font-bold text-white hover:bg-blue-900">
            ✓ Verificar caso (WebCrypto)
          </button>
          <label className="flex items-center gap-1 text-sm text-slate-800">
            Turno a alterar
            <select value={idx} onChange={(ev) => setTamperIndex(Number(ev.target.value))} className="rounded-lg border-2 border-slate-400 px-1 py-1" disabled={tampered !== null}>
              {state.audit.map((t, i) => (
                <option key={t.turnId} value={i}>
                  #{t.seq}
                </option>
              ))}
            </select>
          </label>
          {tampered === null ? (
            <button
              type="button"
              onClick={() => {
                const tt = tamper(state.audit, idx);
                setTampered(tt);
                void verify(tt.turns);
              }}
              className="rounded-lg border-2 border-orange-700 bg-orange-50 px-3 py-2 text-sm font-bold text-orange-950 hover:bg-orange-100"
            >
              ⚠ Simular alteración (Tamper test)
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setTampered(null);
                void verify(state.audit);
              }}
              className="rounded-lg border-2 border-slate-600 bg-white px-3 py-2 text-sm font-bold text-slate-900"
            >
              ↺ Restaurar original
            </button>
          )}
        </div>
        {tampered && <p className="text-xs font-semibold text-orange-900">Alterado en memoria: {tampered.description}</p>}
        {result && <VerifyResult {...result} />}
      </section>

      <section aria-labelledby="sign-title" className="flex min-w-0 flex-col gap-3 rounded-xl border border-slate-300 bg-white p-4">
        <h2 id="sign-title" className="text-lg font-bold text-slate-900">Propuesta, dosis y firma de Pablo (HITL)</h2>
        {!ready ? (
          <div className="flex flex-col gap-2 text-sm">
            {e.status === "tripped" ? (
              <p className="rounded-lg border-2 border-orange-700 bg-orange-50 p-2 font-semibold text-orange-950">
                <span aria-hidden="true">⚠ </span>Urgencia ({e.triggeredRuleIds.join(", ")}): no hay diagnóstico ambulatorio. Pablo recibe la alerta; el padre, la indicación de ir a la guardia.
              </p>
            ) : (
              <>
                <p className="font-semibold text-slate-900">Todavía no está listo para diagnóstico. Falta:</p>
                <ul className="list-disc pl-5 text-slate-800">
                  {e.flippableSlots.map((f) => (
                    <li key={f.slot}>
                      ◎ {slotLabel(f.slot)} (puede disparar {f.ruleId})
                    </li>
                  ))}
                  {e.missingRequired
                    .filter((s) => !e.flippableSlots.some((f) => f.slot === s))
                    .map((s) => (
                      <li key={s}>! {slotLabel(s)} (obligatorio)</li>
                    ))}
                  {e.conflicts.map((c) => (
                    <li key={c.slot + c.kind}>? {c.explanation}</li>
                  ))}
                </ul>
                <button type="button" onClick={onGoConsult} className="self-start rounded-lg border-2 border-indigo-800 px-3 py-1.5 text-sm font-semibold text-indigo-900">
                  ← Volver a la consulta
                </button>
              </>
            )}
          </div>
        ) : link && (remote.kind === "idle" || remote.kind === "loading") ? (
          <p role="status" className="rounded-lg border border-indigo-700 bg-indigo-50 p-2 text-sm font-semibold text-indigo-950">
            <span aria-hidden="true">☁ … </span>Pidiendo la propuesta a /api/diagnose (revisión {link.revision})…
          </p>
        ) : onlineProposal ? (
          <OnlineProposalPanel
            data={onlineProposal}
            ms={remote.kind === "ok" ? remote.ms : 0}
            caseRevision={state.seq}
            chosen={chosen}
            onChoose={setChosen}
            chosenTx={chosenTx}
            onChooseTx={setChosenTx}
            signing={signing}
            onSign={() => void signRemote()}
            onReload={() => void fetchProposal()}
            signature={signature}
            signatureValid={signatureValid}
          />
        ) : (
          <div className="flex flex-col gap-3">
            {remote.kind === "error" && (
              <p role="status" className="rounded-lg border-2 border-amber-700 bg-amber-50 p-2 text-sm font-semibold text-amber-950">
                <span aria-hidden="true">↺ </span>Fallback local: /api/diagnose no respondió ({remote.reason}). Propuesta de ejemplo y firma locales.
                <button type="button" onClick={() => void fetchProposal()} className="ml-2 rounded border border-amber-800 px-2 py-0.5 text-xs">
                  Reintentar
                </button>
              </p>
            )}
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1 text-sm font-semibold text-slate-900">Diferenciales (ejemplo sintético; en producción los propone /api/diagnose)</legend>
              {differentials.map((d) => (
                <label key={d.id} className={"flex cursor-pointer gap-2 rounded-lg border-2 p-2 text-sm " + (chosen === d.id ? "border-indigo-800 bg-indigo-50" : "border-slate-200")}>
                  <input type="radio" name="dx" value={d.id} checked={chosen === d.id} onChange={() => setChosen(d.id)} />
                  <span>
                    <b>{d.label}</b>
                    {d.mustNotMiss && <span className="ml-1 rounded border border-amber-700 bg-amber-50 px-1 text-xs font-semibold text-amber-950">! no perder</span>}
                    <span className="block text-xs text-slate-700">{d.reasoning}</span>
                  </span>
                </label>
              ))}
            </fieldset>

            <div className="overflow-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <caption className="px-2 py-1 text-left text-xs text-slate-600">Dosis calculadas solo por dosing.ts ({DOSING_CATALOG_VERSION}) · borrador pendiente de firma clínica</caption>
                <thead className="bg-slate-100">
                  <tr>
                    <th className="px-2 py-1">Fármaco</th>
                    <th className="px-2 py-1">Dosis</th>
                    <th className="px-2 py-1">24 h previas</th>
                    <th className="px-2 py-1">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {doses.map((d) => {
                    const drug = d.drug as DrugId;
                    return (
                      <tr key={d.drug} className="border-t border-slate-200 align-top">
                        <td className="px-2 py-1 font-semibold">{DOSING_CATALOG[drug]?.name ?? d.drug}</td>
                        <td className="px-2 py-1">
                          {d.ok ? (
                            <>
                              <b>{d.doseMg} mg</b> c/{d.everyHours} h · {d.mgPerKgPerDose} mg/kg (exacta {d.exactMg} mg) · máx {d.dosesPerDay} tomas = {d.maxDailyMg} mg/día
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-2 py-1">
                          <input aria-label={"mg de " + drug + " en 24 h"} value={given[drug]?.mg ?? "0"} onChange={(ev) => setGiven((g) => ({ ...g, [drug]: { ...g[drug], mg: ev.target.value } }))} className="w-14 rounded border border-slate-400 px-1 font-mono" /> mg ·{" "}
                          <input aria-label={"tomas de " + drug + " en 24 h"} value={given[drug]?.doses ?? "0"} onChange={(ev) => setGiven((g) => ({ ...g, [drug]: { ...g[drug], doses: ev.target.value } }))} className="w-8 rounded border border-slate-400 px-1 font-mono" /> tomas
                        </td>
                        <td className="px-2 py-1">
                          {d.ok ? (
                            <span className="font-semibold text-blue-900">✓ Habilitado</span>
                          ) : (
                            <span className="font-semibold text-orange-900">⛔ Bloqueado: {d.explanation}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <label className="flex flex-col gap-1 text-sm font-semibold text-slate-900">
              Nota clínica de Pablo
              <textarea value={note} onChange={(ev) => setNote(ev.target.value)} rows={2} className="rounded-lg border-2 border-slate-300 p-2 text-sm font-normal" placeholder="Ej.: control en 6 h, lavados nasales, pautas de alarma" />
            </label>

            <div className="flex flex-col gap-1 text-xs text-slate-700">
              <span className="font-mono">
                revision {proposal?.revision ?? "—"} (caso en {state.seq}) · proposalHash {proposalHash ? proposalHash.slice(0, 12) : chosen ? "…" : "elegí un diferencial"}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={!proposalHash || invalidInputs} onClick={sign} className="rounded-lg border-2 border-blue-900 bg-blue-900 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">
                ✍ Firmar y emitir indicación
              </button>
              {proposal && proposal.revision !== state.seq && (
                <button
                  type="button"
                  onClick={() => {
                    setProposal({ revision: state.seq, headHash: state.headHash });
                    setSignature(null);
                  }}
                  className="rounded-lg border-2 border-slate-600 px-3 py-2 text-sm font-semibold"
                >
                  ↺ Recargar propuesta (rev {state.seq})
                </button>
              )}
            </div>
            {signature?.kind === "rejected" && (
              <p role="alert" className="rounded-lg border-2 border-orange-700 bg-orange-50 p-2 text-sm font-semibold text-orange-950">
                ⚠ {signature.message}
              </p>
            )}
            {invalidInputs && <p className="text-xs font-semibold text-orange-900">⚠ Completá las dosis previas de las últimas 24 h (0 si no recibió; mg y tomas enteras) para poder firmar.</p>}
            {signature?.kind === "signed" && !signatureValid && (
              <p role="alert" className="rounded-lg border-2 border-orange-700 bg-orange-50 p-2 text-sm font-semibold text-orange-950">
                ⚠ Firma invalidada: la propuesta o el caso cambiaron después de firmar (proposalHash {signature.proposalHash.slice(0, 12)} ≠ {proposalHash ? proposalHash.slice(0, 12) : "—"}, rev {signature.revision} → {state.seq}). Hay que volver a firmar.
              </p>
            )}
            {signature?.kind === "signed" && signatureValid && (
              <p role="status" className="rounded-lg border-2 border-blue-800 bg-blue-50 p-2 text-sm text-blue-950">
                <b>✓ Firmado por {DOCTOR}</b> · {new Date(signature.signedAt).toLocaleString("es-AR", { timeZone: "America/Buenos_Aires", hourCycle: "h23" })} (hora de Buenos Aires)
                <br />
                <span className="font-mono text-xs">
                  proposalHash {signature.proposalHash.slice(0, 16)} · revision {signature.revision} · head {signature.headHash.slice(0, 12)}
                </span>
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
