import { useCallback, useEffect, useRef, useState } from "react";
import { es } from "../../i18n/es-AR";
import { turnCardId } from "../format";
import type { CaseSnapshot } from "../useCase";
import { QuestionTreeCanvas } from "./QuestionTreeCanvas";

const FOCUSABLE = 'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * Pestaña fija a la derecha + overlay con el árbol de preguntas del caso como lienzo horizontal.
 * Vista del panel/clínico: solo lee el snapshot, no cambia el caso.
 */
export function QuestionTree({ snap }: { snap: CaseSnapshot }) {
  const [open, setOpen] = useState(false);
  const tabRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const count = snap.turns.length;

  const close = useCallback(() => {
    setOpen(false);
    window.requestAnimationFrame(() => tabRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const els = [...dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const first = els[0];
      const last = els[els.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (!dialogRef.current.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, close]);

  const jumpToTurn = useCallback(
    (turn: number) => {
      const card = document.getElementById(turnCardId(turn));
      if (!card) return;
      close();
      if (card instanceof HTMLDetailsElement) card.open = true;
      window.requestAnimationFrame(() => {
        card.scrollIntoView({ behavior: "smooth", block: "start" });
        card.classList.remove("qtree-flash");
        void card.offsetWidth; // reinicia la animación
        card.classList.add("qtree-flash");
      });
    },
    [close],
  );

  return (
    <>
      {!open && (
        <button
          ref={tabRef}
          type="button"
          onClick={() => setOpen(true)}
          title={es.tree.tabTitle(count)}
          aria-label={es.tree.tabTitle(count)}
          data-testid="tree-tab"
          className="fixed top-1/2 right-0 z-[45] flex -translate-y-1/2 flex-col items-center gap-2 rounded-l-xl border border-r-0 border-line bg-card px-2 py-3 text-ink shadow-lg transition-colors hover:bg-brand-tint hover:text-brand-deep"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <circle cx="4" cy="12" r="2" />
            <circle cx="20" cy="6" r="2" />
            <circle cx="20" cy="18" r="2" />
            <path d="M6 12h6M12 12c3 0 3-6 6-6M12 12c3 0 3 6 6 6" />
          </svg>
          <span className="text-[12px] font-semibold tracking-wide [writing-mode:vertical-rl] rotate-180">{es.tree.tab}</span>
          <span className="grid h-5 min-w-5 place-items-center rounded-full bg-ink px-1 text-[10px] font-bold text-white tabular-nums">{count}</span>
        </button>
      )}

      {open && (
        <>
          <div className="fixed inset-0 z-[45] bg-ink/30 backdrop-blur-[2px]" onClick={close} aria-hidden data-testid="tree-backdrop" />
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="qtree-title"
            data-testid="tree-drawer"
            className="qtree-in fixed inset-3 z-[46] flex flex-col overflow-hidden rounded-2xl border border-line bg-paper shadow-2xl sm:inset-5"
          >
            <QuestionTreeCanvas snap={snap} onJump={jumpToTurn} onClose={close} closeRef={closeRef} />
          </div>
        </>
      )}
    </>
  );
}
