"use client";
import { ByokField } from "@/components/byok/ByokField";

import { useEffect, useMemo, useRef, useState } from "react";
import { AuditTab } from "./AuditTab";
import { ConsultPanel } from "./ConsultPanel";
import { GuidedFlow } from "./GuidedFlow";
import { DEMO_CASES, demoCase, type DemoCaseId } from "./demo-cases";
import type { ObservationDraft } from "./extract-es";
import { GraphPanel, TransportBadge, type Renderer } from "./GraphPanel";
import { PhaseBadge } from "./PhaseBadge";
import { planNextQuestion, type QuestionSpec } from "./question-spec";
import type { TurnInputRequest } from "@/lib/triage/schemas";
import { applyServerTurn, commitTurn, consultOnline, localAlarmMissedByServer, markOnlineLost, prepareTurn, startSession, widgetTurnInput, type Session, type Transport, type TurnMeta } from "./session";
import { HashPill, WebCryptoBadge, type CryptoBadgeState } from "./status-ui";
import { ReplayTab } from "./ReplayTab";
import { webCryptoAvailable, webVerifyTurn } from "./webcrypto";

export type Tab = "guiada" | "consulta" | "auditoria" | "replay";
type Mode = "offline" | "online";

const TABS: readonly { id: Tab; label: string }[] = [
  { id: "guiada", label: "▶ Demo guiada" },
  { id: "consulta", label: "Avanzado · Consulta + Grafo" },
  { id: "auditoria", label: "Avanzado · Auditoría y tamper-test" },
  { id: "replay", label: "CI Clínico · Replay 200 casos" },
];

/** initialTab: /graph abre la primera versión (consulta + grafo del protocolo); /jev y /triage abren la demo guiada. */
export default function TriageDemo({ initialTab = "guiada" }: { initialTab?: Tab } = {}) {
  const [caseId, setCaseId] = useState<DemoCaseId>("tos2a");
  const [nonce, setNonce] = useState(0);
  const [session, setSession] = useState<Session | null>(null);
  const [mode, setMode] = useState<Mode>("online");
  const [tab, setTab] = useState<Tab>(initialTab);
  const [renderer, setRenderer] = useState<Renderer>("svg");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [crypto, setCrypto] = useState<CryptoBadgeState>({ kind: "pending" });
  /** Generación de sesión: una respuesta Online vieja nunca pisa un caso nuevo o reiniciado. */
  const generation = useRef(0);

  // El caso se crea en el cliente (usa el reloj real): sin riesgo de mismatch de hidratación.
  useEffect(() => {
    generation.current++;
    setSession(startSession(demoCase(caseId), Date.now()));
    setError(null);
    setBusy(false);
    // Cambiar de modo reinicia el caso: una cadena Offline (device) no se mezcla con la del server, y en Offline no sale ningún request.
  }, [caseId, nonce, mode]);

  const lastAudit = session?.result.audit;
  useEffect(() => {
    if (!lastAudit) return;
    if (!webCryptoAvailable()) {
      setCrypto({ kind: "unavailable" });
      return;
    }
    let alive = true;
    setCrypto({ kind: "pending" });
    void webVerifyTurn(lastAudit).then((ok) => alive && setCrypto(ok ? { kind: "ok", turns: lastAudit.seq } : { kind: "mismatch" }));
    return () => {
      alive = false;
    };
  }, [lastAudit]);

  const question: QuestionSpec | null = useMemo(() => (session ? planNextQuestion(session.result.evaluation, session.skipped) : null), [session]);

  const runTurn = async (drafts: ObservationDraft[], meta: TurnMeta, wire: TurnInputRequest | null, skipped?: Session["skipped"]) => {
    if (!session || busy) return;
    // Una urgencia disparada no se puede "des-disparar" con relatos o respuestas nuevas: solo Reiniciar.
    if (session.result.evaluation.status === "tripped") return;
    const gen = generation.current;
    const revision = session.state.seq;
    const sameCase = (current: Session | null): current is Session => current !== null && current.state.seq === revision && current.state.caseId === session.state.caseId;
    setBusy(true);
    setError(null);
    try {
      if (mode === "online" && session.onlineLost === null) {
        // Online: el server sella el turno; el browser re-verifica todo antes de adoptarlo (applyServerTurn).
        // El turno local se calcula igual (es instantáneo): sirve de fallback y de red de seguridad clínica.
        const prepared = prepareTurn(session, drafts, meta.kind);
        let reason: string;
        if (wire) {
          const res = await consultOnline(session, wire);
          if (gen !== generation.current) return;
          if (res.ok) {
            const applied = await applyServerTurn(session, res.data, meta, res.ms, skipped);
            if (gen !== generation.current) return;
            const localTrip = applied.ok ? localAlarmMissedByServer(prepared.result.evaluation, applied.session.result.evaluation) : null;
            if (applied.ok && localTrip) {
              // Los extractores determinísticos no son idénticos: si el browser ve una alarma que el server no vio,
              // gana la conducta más segura (urgencia local) y el caso sigue local. Nunca se apaga una alerta.
              reason = "⚠ el extractor local detectó una alarma (" + localTrip.join(", ") + ") que el server no vio: se conserva la urgencia";
            } else if (applied.ok) {
              setSession((current) => (sameCase(current) ? applied.session : current));
              return;
            } else reason = applied.reason;
          } else reason = res.reason;
        } else reason = "respuesta sin formato de API";
        // Fallback: mismo reduceTurn en el browser; desde acá el caso sigue local hasta Reiniciar.
        const transport: Transport = { mode: "fallback", reason };
        setSession((current) => (sameCase(current) ? markOnlineLost(commitTurn(current, prepared, drafts, meta, transport, skipped), reason) : current));
        return;
      }
      const prepared = prepareTurn(session, drafts, meta.kind);
      const transport: Transport = mode === "online" ? { mode: "fallback", reason: "caso local desde: " + session.onlineLost + " (Reiniciar para volver a Online)" } : { mode: "local" };
      setSession((current) => (sameCase(current) ? commitTurn(current, prepared, drafts, meta, transport, skipped) : current));
    } catch (e) {
      if (gen === generation.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (gen === generation.current) setBusy(false);
    }
  };

  const demo = demoCase(caseId);
  const last = session?.log[session.log.length - 1];

  return (
    <main className="mx-auto flex max-w-[1600px] flex-col gap-3 px-3 py-3 sm:px-5">
      <header className="card flex flex-col gap-2 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="font-display text-xl text-ink sm:text-2xl"><a href="/" className="hover:text-brand-deep">Upa</a> · Triage pediátrico</h1>
            <p className="text-xs text-slate-600">Traé tu LLM. Upa pone el protocolo, la urgencia y la firma. · Casos sintéticos · Protocolo borrador pendiente de firma clínica</p>
          </div>
          <div className={(tab === "guiada" || tab === "replay" ? "hidden" : "flex") + " flex-wrap items-center gap-2"}>
            <label className="flex w-full min-w-0 max-w-full items-center gap-1 text-sm font-semibold text-slate-800 sm:w-auto">
              Caso
              <select value={caseId} onChange={(ev) => setCaseId(ev.target.value as DemoCaseId)} className="w-full min-w-0 max-w-full rounded-lg border-2 border-slate-400 bg-white px-2 py-1 text-sm">
                {DEMO_CASES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </label>
            <div role="radiogroup" aria-label="Modo de ejecución" className="inline-flex rounded-lg border-2 border-slate-700 bg-white p-0.5 text-sm font-semibold">
              {(
                [
                  ["offline", "⌂ Offline ($0)"],
                  ["online", "☁ Online (API)"],
                ] as const
              ).map(([id, label]) => (
                <button key={id} type="button" role="radio" aria-checked={mode === id} onClick={() => setMode(id)} className={"rounded-md px-2.5 py-1 " + (mode === id ? "bg-slate-800 text-white" : "text-slate-800 hover:bg-slate-100")}>
                  {label}
                </button>
              ))}
            </div>
            <button type="button" onClick={() => setNonce((n) => n + 1)} className="rounded-lg border-2 border-slate-500 px-3 py-1 text-sm font-semibold text-slate-900 hover:bg-slate-100">
              ↺ Reiniciar
            </button>
          </div>
        </div>
        {tab !== "guiada" && tab !== "replay" && (
          <p className="text-xs text-slate-700">
            <span aria-hidden="true">▸ </span>
            {demo.script}
          </p>
        )}
        <ByokField />
        <nav aria-label="Vistas" className="flex flex-wrap gap-1" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={"tab-" + t.id}
              aria-controls={"panel-" + t.id}
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={"rounded-t-lg border-b-4 px-3 py-1.5 text-sm font-bold " + (tab === t.id ? "border-indigo-800 text-indigo-950" : "border-transparent text-slate-600 hover:text-slate-900")}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      {error && (
        <p role="alert" className="rounded-lg border-2 border-orange-700 bg-orange-50 p-2 text-sm font-semibold text-orange-950">
          ⚠ {error}
        </p>
      )}

      {!session ? (
        <p className="rounded-xl border border-slate-300 bg-white p-6 text-center text-slate-600">Inicializando motor local…</p>
      ) : (
        <>
          {(tab === "consulta" || tab === "auditoria") && (
            <div className="flex flex-wrap items-center gap-2" aria-label="Estado del caso">
              <PhaseBadge evaluation={session.result.evaluation} />
              {last && <TransportBadge t={last.transport} crypto={crypto} onlinePending={mode === "online" && !session.online && !session.onlineLost} />}
              {!(last?.transport.mode === "local" && crypto.kind === "ok") && <WebCryptoBadge state={crypto} />}
              {tab === "auditoria" && <HashPill label="traceHash" hash={session.state.headHash} />}
            </div>
          )}
          <div id="panel-consulta" role="tabpanel" aria-labelledby="tab-consulta" hidden={tab !== "consulta"}>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
              <ConsultPanel
                key={session.uiKey}
                session={session}
                question={question}
                busy={busy}
                onText={(text, drafts) => void runTurn(drafts, { kind: "text", title: "Relato: «" + (text.length > 60 ? text.slice(0, 59) + "…" : text) + "»" }, { kind: "text", text })}
                onAnswer={(drafts, title, wire) => void runTurn(drafts, { kind: "answer", title }, wire ?? widgetTurnInput(drafts))}
                onSkip={(q) =>
                  void runTurn([], { kind: "skip", title: q.label + ": No sé (queda para Pablo)" }, q.slot === "age_months" ? null : { kind: "unsure", slot: q.slot }, [...session.skipped, q.slot])
                }
                onGoAudit={() => setTab("auditoria")}
              />
              <GraphPanel session={session} nextSlot={question?.slot ?? null} renderer={renderer} onRenderer={setRenderer} crypto={crypto} onlinePending={mode === "online" && !session.online && !session.onlineLost} />
            </div>
          </div>
          <div id="panel-auditoria" role="tabpanel" aria-labelledby="tab-auditoria" hidden={tab !== "auditoria"}>
            <AuditTab key={session.uiKey} session={session} onGoConsult={() => setTab("consulta")} />
          </div>
        </>
      )}
      <div id="panel-guiada" role="tabpanel" aria-labelledby="tab-guiada" hidden={tab !== "guiada"}>
        <GuidedFlow />
      </div>
      <div id="panel-replay" role="tabpanel" aria-labelledby="tab-replay" hidden={tab !== "replay"}>
        <ReplayTab />
      </div>
    </main>
  );
}
