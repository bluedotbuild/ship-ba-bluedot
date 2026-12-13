import { useEffect, useRef, type ReactNode } from "react";
import { es } from "../../i18n/es-AR";
import { answerLabel } from "../format";
import type { UseCase } from "../useCase";
import { AnswerInput } from "./AnswerInput";

function AssistantBubble({ children, tone = "default" }: { children: ReactNode; tone?: "default" | "note" }) {
  return (
    <div className="rise-in flex items-end gap-2.5">
      <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-tint text-brand" aria-label={es.caregiver.assistant}>
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
          <path d="M12 6v12M6 12h12" />
        </svg>
      </div>
      <div
        className={`max-w-[85%] rounded-2xl rounded-bl-md px-4 py-2.5 text-[15px] leading-relaxed ${
          tone === "note" ? "bg-line-soft text-ink-soft" : "border border-line bg-white text-ink shadow-sm"
        }`}
      >
        {children}
      </div>
    </div>
  );
}

function UserBubble({ children, unsure = false }: { children: ReactNode; unsure?: boolean }) {
  return (
    <div className="rise-in flex justify-end">
      <div
        className={`max-w-[80%] rounded-2xl rounded-br-md px-4 py-2.5 text-[15px] leading-relaxed ${
          unsure ? "border border-dashed border-brand/50 bg-brand-tint text-brand-deep italic" : "bg-brand text-white"
        }`}
      >
        {children}
      </div>
    </div>
  );
}

function Divider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 py-1">
      <span className="h-px flex-1 bg-line" />
      <span className="eyebrow">{label}</span>
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

function Thinking() {
  return (
    <div className="flex items-center gap-2.5" aria-live="polite">
      <div className="h-8 w-8 shrink-0" />
      <div className="flex items-center gap-2 rounded-2xl rounded-bl-md bg-line-soft px-4 py-2.5 text-sm text-ink-mute">
        <span className="flex gap-1">
          <span className="thinking-dot h-1.5 w-1.5 rounded-full bg-ink-mute" />
          <span className="thinking-dot h-1.5 w-1.5 rounded-full bg-ink-mute [animation-delay:150ms]" />
          <span className="thinking-dot h-1.5 w-1.5 rounded-full bg-ink-mute [animation-delay:300ms]" />
        </span>
        {es.caregiver.thinking}
      </div>
    </div>
  );
}

/**
 * Historial del chat (relato, chequeo de seguridad y preguntas respondidas), más la pregunta en curso.
 * SOLO preguntas y respuestas: nunca el diferencial ni internals del panel.
 */
export function ChatHistory({ kase }: { kase: UseCase }) {
  const { snap, screeningTotal } = kase;
  const answeredTurns = snap.turns.filter((t) => t.question && t.answer);
  const inPanel = snap.phase === "thinking" || snap.phase === "asking" || snap.turns.length > 0;
  return (
    <>
      {snap.setup && (
        <div className="flex justify-end">
          <div className="max-w-[80%]">
            <p className="eyebrow mb-1 text-right">{es.caregiver.narrativeLabel}</p>
            <div className="rounded-2xl rounded-br-md bg-[#e9eef0] px-4 py-2.5 font-display text-[15px] leading-relaxed text-ink italic">
              {snap.setup.scenario.narrative}
            </div>
          </div>
        </div>
      )}

      <Divider label={es.caregiver.screeningTitle} />
      <AssistantBubble tone="note">{es.caregiver.screeningIntro}</AssistantBubble>

      {snap.screening.map((item) => (
        <div key={item.question.question_id} className="space-y-2">
          <AssistantBubble>{item.question.text}</AssistantBubble>
          <UserBubble unsure={item.answer.unsure === true}>{answerLabel(item.question, item.answer)}</UserBubble>
        </div>
      ))}

      {snap.phase === "screening" && snap.pending && (
        <div className="space-y-1">
          <p className="eyebrow pl-10.5">{es.caregiver.screeningProgress(snap.screeningIndex + 1, screeningTotal)}</p>
          <AssistantBubble>{snap.pending.text}</AssistantBubble>
        </div>
      )}

      {inPanel && (
        <>
          <Divider label={es.caregiver.questionsTitle} />
          <AssistantBubble tone="note">{es.caregiver.panelIntro}</AssistantBubble>
        </>
      )}

      {answeredTurns.map((t) =>
        t.question && t.answer ? (
          <div key={t.turn} className="space-y-2">
            <AssistantBubble>{t.question.text}</AssistantBubble>
            <UserBubble unsure={t.answer.unsure === true}>{answerLabel(t.question, t.answer)}</UserBubble>
          </div>
        ) : null,
      )}
    </>
  );
}

/** Vista del cuidador: SOLO preguntas y respuestas. Nunca muestra el diferencial ni internals del panel. */
export function CaregiverView({ kase }: { kase: UseCase }) {
  const { snap, submitAnswer } = kase;
  const scrollRef = useRef<HTMLDivElement>(null);
  const simulated = snap.setup?.mode === "simulated";

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [snap.screening.length, snap.turns.length, snap.phase, snap.pending]);

  return (
    <section className="card flex h-[calc(100vh-13rem)] min-h-[520px] flex-col overflow-hidden">
      <header className="border-b border-line-soft px-5 py-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl text-ink">{es.caregiver.heading}</h2>
            <p className="text-xs text-ink-mute">{es.caregiver.subheading}</p>
          </div>
          {simulated && (
            <span className="rounded-full bg-warn-tint px-2.5 py-1 text-[11px] font-semibold text-warn">{es.modes.simulated.label}</span>
          )}
        </div>
      </header>

      <div ref={scrollRef} className="flex-1 space-y-3.5 overflow-y-auto px-5 py-5">
        <ChatHistory kase={kase} />

        {snap.phase === "asking" && snap.pending && <AssistantBubble>{snap.pending.text}</AssistantBubble>}
        {snap.phase === "thinking" && <Thinking />}
      </div>

      <footer className="border-t border-line-soft bg-[#fbfaf6] px-5 py-4">
        {snap.pending && (snap.phase === "screening" || snap.phase === "asking") ? (
          simulated ? (
            <div className="flex items-center gap-2 text-sm text-ink-mute">
              <span className="thinking-dot h-2 w-2 rounded-full bg-warn" />
              {es.caregiver.simulatedNote}
            </div>
          ) : (
            <AnswerInput key={snap.pending.question_id} question={snap.pending} onAnswer={submitAnswer} />
          )
        ) : (
          <div className="h-10.5 text-sm leading-10.5 text-ink-mute">{snap.phase === "thinking" ? es.caregiver.thinking : ""}</div>
        )}
      </footer>
    </section>
  );
}
