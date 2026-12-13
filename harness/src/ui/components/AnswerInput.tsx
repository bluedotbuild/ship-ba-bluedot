import { useState } from "react";
import type { Answer, Question } from "../../core/types";
import { es } from "../../i18n/es-AR";

type Props = { question: Question; disabled?: boolean; onAnswer: (answer: Answer) => void };

/**
 * Respuesta del cuidador. Toda pregunta con opciones admite además texto libre:
 * como aclaración de la opción elegida o como respuesta propia.
 */
export function AnswerInput({ question, disabled = false, onAnswer }: Props) {
  const [num, setNum] = useState("");
  const [text, setText] = useState("");
  const [showText, setShowText] = useState(false);
  const [marked, setMarked] = useState<string[]>([]);

  const base = () => ({ question_id: question.question_id, answered_at: new Date().toISOString() });
  const extra = () => (text.trim() ? { text: text.trim() } : {});
  const unsure = () => onAnswer({ ...base(), unsure: true, ...extra() });

  const unsureButton = question.allow_unsure && (
    <button type="button" className="option-btn option-btn-unsure" disabled={disabled} onClick={unsure}>
      {es.caregiver.unsure}
    </button>
  );

  if (question.answer_type === "number") {
    const value = Number(num.replace(",", "."));
    const valid = num.trim() !== "" && Number.isFinite(value);
    return (
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) onAnswer({ ...base(), value });
        }}
      >
        <div className="relative">
          <input
            type="text"
            inputMode="decimal"
            autoFocus
            value={num}
            disabled={disabled}
            onChange={(e) => setNum(e.target.value)}
            placeholder={es.caregiver.numberPlaceholder}
            className={`field w-48! ${question.unit ? "pr-14!" : ""}`}
          />
          {question.unit && (
            <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-ink-mute">{question.unit}</span>
          )}
        </div>
        <button type="submit" className="btn btn-primary" disabled={disabled || !valid}>
          {es.caregiver.send}
        </button>
        {unsureButton}
      </form>
    );
  }

  if (question.answer_type === "free_text") {
    return (
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) onAnswer({ ...base(), text: text.trim() });
        }}
      >
        <textarea
          autoFocus
          rows={3}
          value={text}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          placeholder={es.caregiver.textPlaceholder}
          className="field resize-none"
        />
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn btn-primary" disabled={disabled || !text.trim()}>
            {es.caregiver.send}
          </button>
          {unsureButton}
        </div>
      </form>
    );
  }

  const freeText = (
    <div className="mt-1">
      {!showText ? (
        <button
          type="button"
          className="text-sm font-medium text-brand hover:underline disabled:opacity-50"
          disabled={disabled}
          onClick={() => setShowText(true)}
          data-testid="add-free-text"
        >
          {es.caregiver.addTextToggle}
        </button>
      ) : (
        <div className="flex flex-col gap-2">
          <textarea
            autoFocus
            rows={2}
            value={text}
            disabled={disabled}
            onChange={(e) => setText(e.target.value)}
            placeholder={es.caregiver.addText}
            className="field resize-none"
            data-testid="free-text"
          />
          <div className="flex flex-wrap items-center gap-3">
            {/* En preguntas críticas (banderas rojas) el texto solo acompaña a una opción: la regla determinística lee la opción. */}
            {question.answer_type === "single_choice" && !question.critical && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={disabled || !text.trim()}
                onClick={() => onAnswer({ ...base(), text: text.trim() })}
              >
                {es.caregiver.sendTextOnly}
              </button>
            )}
            <span className="text-xs text-ink-mute">{es.caregiver.textWithOption}</span>
          </div>
        </div>
      )}
    </div>
  );

  if (question.answer_type === "multi_choice") {
    const toggle = (code: string) =>
      setMarked((m) => (m.includes(code) ? m.filter((c) => c !== code) : [...m, code]));
    return (
      <div className="flex flex-col gap-2">
        <p className="text-xs text-ink-mute">{es.caregiver.multiHint}</p>
        <div className="flex flex-wrap gap-2">
          {question.options.map((o) => {
            const on = marked.includes(o.code);
            return (
              <button
                key={o.code}
                type="button"
                role="checkbox"
                aria-checked={on}
                className={`option-btn ${on ? "border-brand! bg-brand! text-white!" : ""}`}
                disabled={disabled}
                onClick={() => toggle(o.code)}
              >
                <span aria-hidden className="mr-1.5">{on ? "☑" : "☐"}</span>
                {o.label}
              </button>
            );
          })}
        </div>
        {freeText}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-primary"
            disabled={disabled || (marked.length === 0 && !text.trim())}
            onClick={() => onAnswer({ ...base(), codes: marked, ...extra() })}
          >
            {es.caregiver.sendSelection}
          </button>
          <button
            type="button"
            className="option-btn"
            disabled={disabled}
            onClick={() => onAnswer({ ...base(), codes: [], ...extra() })}
          >
            {es.caregiver.noneOfThese}
          </button>
          {unsureButton}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {question.options.map((o) => (
          <button
            key={o.code}
            type="button"
            className="option-btn"
            disabled={disabled}
            onClick={() => onAnswer({ ...base(), code: o.code, ...extra() })}
          >
            {o.label}
          </button>
        ))}
        {unsureButton}
      </div>
      {freeText}
    </div>
  );
}
