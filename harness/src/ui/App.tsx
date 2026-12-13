import { useEffect, useState } from "react";
import { fetchHealth, type Health } from "../engine/remoteEngine";
import { es } from "../i18n/es-AR";
import { useCase } from "./useCase";
import { SetupScreen } from "./components/SetupScreen";
import { CaseScreen } from "./components/CaseScreen";
import { EmergencyScreen } from "./components/EmergencyScreen";
import { SummaryScreen } from "./components/SummaryScreen";
import { EmergencyButton } from "./components/EmergencyButton";
import { QuestionTree } from "./components/QuestionTree";

export function App() {
  const kase = useCase();
  const { snap } = kase;
  const [health, setHealth] = useState<Health | null>(null);

  useEffect(() => {
    let alive = true;
    fetchHealth()
      .then((h) => {
        if (!alive) return;
        const maxTurns = Number.isFinite(h.maxTurns) && h.maxTurns > 0 ? h.maxTurns : 10;
        setHealth({ llm: h.llm === true, model: h.model ?? null, maxTurns });
      })
      .catch(() => alive && setHealth({ llm: false, model: null, maxTurns: 10 }));
    return () => {
      alive = false;
    };
  }, []);

  const inCase = snap.phase === "screening" || snap.phase === "thinking" || snap.phase === "asking";

  return (
    <div className="min-h-screen">
      <div className="sticky top-0 z-40 border-b border-warn/30 bg-[#fdf6e7]/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1440px] items-center justify-center gap-3 px-4 py-2 text-sm">
          <span aria-hidden className="inline-block h-2 w-2 rounded-full bg-warn" />
          <strong className="font-semibold text-[#7a4f0e]">{es.app.banner}</strong>
          <span className="hidden text-[#8a6a33] md:inline">· {es.app.bannerDetail}</span>
        </div>
      </div>

      <header className="mx-auto flex max-w-[1440px] items-end justify-between gap-4 px-6 pt-7 pb-5">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-brand text-white shadow-md">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
              <path d="M12 5v14M5 12h14" />
            </svg>
          </div>
          <div>
            <h1 className="font-display text-2xl leading-tight text-ink">{es.app.title}</h1>
            <p className="text-sm text-ink-mute">{es.app.subtitle}</p>
          </div>
        </div>
      </header>

      <main className={`mx-auto max-w-[1440px] px-6 ${inCase ? "pb-28" : "pb-16"}`}>
        {snap.phase === "setup" && <SetupScreen health={health} onStart={kase.start} />}
        {inCase && <CaseScreen kase={kase} />}
        {snap.phase === "emergency" && snap.outcome && <EmergencyScreen kase={kase} />}
        {snap.phase === "summary" && <SummaryScreen kase={kase} />}
      </main>

      {(inCase || snap.phase === "emergency" || snap.phase === "summary") && snap.state && <QuestionTree snap={snap} />}
      {inCase && <EmergencyButton onClick={kase.declareEmergency} />}
    </div>
  );
}
