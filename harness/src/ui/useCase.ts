import { useCallback, useEffect, useRef, useState } from "react";
import type { Answer, CaseState, EngineKind, PanelEngine, Question, RoleToggles } from "../core/types";
import {
  DEFAULT_LOOP_CONFIG,
  FALLBACK_MESSAGE,
  applyAnswer,
  computeStats,
  emergencyOutcome,
  initialState,
  postTurnStop,
  preTurnStop,
  runReadout,
  lastAccepted,
  runTurn,
  type LoopConfig,
  type Outcome,
  type ScreeningItem,
  type Trace,
  type TurnRecord,
} from "../engine/loop";
import type { CaregiverResponder } from "../engine/types";
import { MockPanelEngine } from "../engine/mockEngine";
import { MockCaregiver } from "../engine/mockCaregiver";
import {
  RemoteCaregiver,
  RemotePanelEngine,
  fetchCaregiverTransport,
  fetchPanelTransport,
} from "../engine/remoteEngine";
import type { Scenario } from "../fixtures/scenarios";
import { isCustomScenario } from "../fixtures/customScenario";
import { redFlagQuestions } from "../safety/redFlags";

export type CaseMode = "manual" | "simulated";

export type CaseSetup = {
  scenario: Scenario;
  engine: EngineKind;
  mode: CaseMode;
  maxTurns: number;
  roles: RoleToggles;
  /** p mínima de la hipótesis líder para permitir un cierre "final" (0–1). */
  certaintyTarget: number;
  /** true si hay modelo disponible (decide qué cuidador simulado usar). */
  llm: boolean;
};

/**
 * Fases de la máquina de estados:
 * setup → screening (banderas rojas, una por vez) → thinking ⇄ asking → emergency | summary
 * El botón de emergencia lleva a "emergency" desde cualquier fase del caso.
 */
export type Phase = "setup" | "screening" | "thinking" | "asking" | "emergency" | "summary";

/** Estado de la lectura final del panel tras una emergencia determinística o manual. */
export type ReadoutStatus = "idle" | "loading" | "done" | "error";

export type CaseSnapshot = {
  phase: Phase;
  setup: CaseSetup | null;
  roles: RoleToggles;
  state: CaseState | null;
  screening: ScreeningItem[];
  /** Pregunta que espera respuesta (bandera roja o pregunta del panel). */
  pending: Question | null;
  screeningIndex: number;
  turns: TurnRecord[];
  outcome: Outcome | null;
  /** Lectura final para el clínico (posterior a la emergencia; nunca influye en la decisión). */
  readout: TurnRecord | null;
  readoutStatus: ReadoutStatus;
  startedAt: string | null;
  endedAt: string | null;
  totalMs: number;
};

const EMPTY: CaseSnapshot = {
  phase: "setup",
  setup: null,
  roles: DEFAULT_LOOP_CONFIG.roles,
  state: null,
  screening: [],
  pending: null,
  screeningIndex: 0,
  turns: [],
  outcome: null,
  readout: null,
  readoutStatus: "idle",
  startedAt: null,
  endedAt: null,
  totalMs: 0,
};

const MOCK_ENGINE_DELAY_MS = 900;
const SIMULATED_ANSWER_DELAY_MS = 1100;

const SCREENING_QUESTIONS = redFlagQuestions();

function makeEngine(setup: CaseSetup): PanelEngine {
  if (setup.engine === "mock") return new MockPanelEngine(setup.scenario.id, MOCK_ENGINE_DELAY_MS);
  return new RemotePanelEngine(setup.engine, fetchPanelTransport);
}

function makeCaregiver(setup: CaseSetup): CaregiverResponder {
  if (setup.engine === "mock" || !setup.llm) return new MockCaregiver(setup.scenario);
  return new RemoteCaregiver(
    setup.scenario.id,
    fetchCaregiverTransport,
    isCustomScenario(setup.scenario) ? setup.scenario : undefined,
  );
}

function isEmergencyOutcome(o: Outcome): boolean {
  return o.disposition === "emergency";
}

/** La lectura final solo aplica cuando la emergencia la decidió la regla fija o el botón (no el panel). */
function needsReadout(o: Outcome): boolean {
  return o.reason === "deterministic_emergency" || o.reason === "manual_emergency";
}

export function useCase() {
  const [snap, setSnap] = useState<CaseSnapshot>(EMPTY);
  // Fuente de verdad mutable: evita closures viejos entre pasos async. `commit` la refleja en React.
  const ref = useRef<CaseSnapshot>(EMPTY);
  const engineRef = useRef<PanelEngine | null>(null);
  const caregiverRef = useRef<CaregiverResponder | null>(null);
  const t0Ref = useRef(0);
  // Cada caso (y cada corte) incrementa runId: los resultados async de un run viejo se descartan.
  const runIdRef = useRef(0);

  const commit = useCallback((patch: Partial<CaseSnapshot>) => {
    ref.current = { ...ref.current, ...patch };
    setSnap(ref.current);
  }, []);

  const loopConfig = useCallback((): LoopConfig => {
    const s = ref.current;
    return {
      maxTurns: s.setup?.maxTurns ?? DEFAULT_LOOP_CONFIG.maxTurns,
      maxRetries: DEFAULT_LOOP_CONFIG.maxRetries,
      roles: s.roles,
      certaintyTarget: s.setup?.certaintyTarget ?? DEFAULT_LOOP_CONFIG.certaintyTarget,
    };
  }, []);

  const finish = useCallback(
    (outcome: Outcome) => {
      runIdRef.current += 1;
      const readout = needsReadout(outcome);
      // La emergencia se muestra YA; la lectura del panel llega después y no la condiciona.
      commit({
        outcome,
        pending: null,
        phase: isEmergencyOutcome(outcome) ? "emergency" : "summary",
        endedAt: new Date().toISOString(),
        totalMs: performance.now() - t0Ref.current,
        readout: null,
        readoutStatus: readout ? "loading" : "idle",
      });
      const engine = engineRef.current;
      const state = ref.current.state;
      if (!readout || !engine || !state) {
        if (readout) commit({ readoutStatus: "error" });
        return;
      }
      const runId = runIdRef.current;
      runReadout(engine, state, loopConfig(), lastAccepted(ref.current.turns))
        .then((record) => {
          if (runId !== runIdRef.current) return; // caso reiniciado mientras leía
          commit({ readout: record, readoutStatus: record.fallback ? "error" : "done" });
        })
        .catch((e: unknown) => {
          if (runId !== runIdRef.current) return;
          console.warn("[readout] error en la lectura final del panel", e);
          commit({ readoutStatus: "error" });
        });
    },
    [commit, loopConfig],
  );

  const beginTurn = useCallback(
    async (state: CaseState) => {
      const config = loopConfig();
      const stop = preTurnStop(state, config);
      if (stop) return finish(stop);
      const engine = engineRef.current;
      if (!engine) return;
      const runId = runIdRef.current;
      commit({ phase: "thinking", pending: null, state });
      const record = await runTurn(engine, state, config, { previous: lastAccepted(ref.current.turns) });
      if (runId !== runIdRef.current) return; // caso cortado o reiniciado mientras pensaba
      const nextState: CaseState = { ...state, turn: record.turn };
      commit({ turns: [...ref.current.turns, record], state: nextState });
      const post = postTurnStop(record);
      if (post) return finish(post);
      if (!record.question) {
        return finish({
          reason: "fallback",
          disposition: null,
          caregiver_message: FALLBACK_MESSAGE,
          summary_for_clinician: null,
          red_flags: [],
        });
      }
      commit({ phase: "asking", pending: record.question });
    },
    [commit, finish, loopConfig],
  );

  const submitAnswer = useCallback(
    (answer: Answer) => {
      const s = ref.current;
      if (!s.state || !s.pending) return;
      const question = s.pending;
      if (answer.question_id !== question.question_id) return;

      if (s.phase === "screening") {
        const r = applyAnswer(s.state, question, answer);
        const screening = [...s.screening, { question, answer }];
        commit({ screening, state: r.state, pending: null });
        if (r.emergency) return finish(r.emergency); // determinístico, sin LLM
        const nextIndex = s.screeningIndex + 1;
        const nextQ = SCREENING_QUESTIONS[nextIndex];
        if (nextQ) {
          commit({ screeningIndex: nextIndex, pending: nextQ });
          return;
        }
        void beginTurn(r.state);
        return;
      }

      if (s.phase === "asking") {
        const last = s.turns[s.turns.length - 1];
        if (!last) return;
        const turns = [...s.turns.slice(0, -1), { ...last, answer }];
        const r = applyAnswer(s.state, question, answer);
        commit({ turns, state: r.state, pending: null });
        if (r.emergency) return finish(r.emergency);
        void beginTurn(r.state);
      }
    },
    [beginTurn, commit, finish],
  );

  const start = useCallback(
    (setup: CaseSetup) => {
      runIdRef.current += 1;
      engineRef.current = makeEngine(setup);
      caregiverRef.current = makeCaregiver(setup);
      t0Ref.current = performance.now();
      const first = SCREENING_QUESTIONS[0] ?? null;
      commit({
        ...EMPTY,
        phase: "screening",
        setup,
        roles: setup.roles,
        state: initialState(setup.scenario),
        pending: first,
        startedAt: new Date().toISOString(),
      });
      if (!first) void beginTurn(initialState(setup.scenario));
    },
    [beginTurn, commit],
  );

  const declareEmergency = useCallback(() => {
    finish(emergencyOutcome("manual_emergency", []));
  }, [finish]);

  const setRoles = useCallback((roles: RoleToggles) => commit({ roles }), [commit]);

  const showSummary = useCallback(() => commit({ phase: "summary" }), [commit]);

  const reset = useCallback(() => {
    runIdRef.current += 1;
    engineRef.current = null;
    caregiverRef.current = null;
    commit(EMPTY);
  }, [commit]);

  const buildTrace = useCallback((): Trace | null => {
    const s = ref.current;
    if (!s.setup || !s.outcome || !s.startedAt) return null;
    return {
      schema: "mai-demo-trace/v1",
      disclaimer: "Demo experimental — no es consejo médico",
      scenario_id: s.setup.scenario.id,
      ...(isCustomScenario(s.setup.scenario) ? { custom_scenario: s.setup.scenario } : {}),
      engine: s.setup.engine,
      mode: s.setup.mode,
      config: loopConfig(),
      started_at: s.startedAt,
      ended_at: s.endedAt ?? new Date().toISOString(),
      screening: s.screening,
      turns: s.turns,
      readout: needsReadout(s.outcome) ? s.readout : null,
      outcome: s.outcome,
      stats: computeStats(s.screening, s.turns, s.totalMs),
    };
  }, [loopConfig]);

  // Modo simulado: responde solo, con una pausa para poder seguir el chat.
  useEffect(() => {
    if (snap.setup?.mode !== "simulated") return;
    if (snap.phase !== "screening" && snap.phase !== "asking") return;
    const question = snap.pending;
    const state = snap.state;
    const caregiver = caregiverRef.current;
    if (!question || !state || !caregiver) return;
    const runId = runIdRef.current;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      caregiver
        .answer(question, state)
        .then((answer) => {
          if (cancelled || runId !== runIdRef.current) return;
          submitAnswer({ ...answer, question_id: question.question_id });
        })
        .catch((e: unknown) => {
          if (cancelled || runId !== runIdRef.current) return;
          console.warn("[caregiver] error del cuidador simulado; respondo «No sé»", e);
          submitAnswer({ question_id: question.question_id, unsure: true, answered_at: new Date().toISOString() });
        });
    }, SIMULATED_ANSWER_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [snap.phase, snap.pending, snap.state, snap.setup, submitAnswer]);

  return {
    snap,
    screeningTotal: SCREENING_QUESTIONS.length,
    start,
    submitAnswer,
    declareEmergency,
    setRoles,
    showSummary,
    reset,
    buildTrace,
  };
}

export type UseCase = ReturnType<typeof useCase>;
