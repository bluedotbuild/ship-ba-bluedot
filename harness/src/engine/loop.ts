import { DEFAULT_CERTAINTY_TARGET, leaderProbability } from "../core/types";
import type {
  Answer,
  CaseState,
  Disposition,
  EngineKind,
  PanelEngine,
  PanelOutput,
  Question,
  RoleToggles,
  TokenUsage,
} from "../core/types";
import { chosenQuestion, isRepeated, questionIssues, validatePanelOutput } from "../core/validate";
import { redFlagQuestions, triggeredRedFlags } from "../safety/redFlags";
import type { Scenario } from "../fixtures/scenarios";
import { isCustomScenario } from "../fixtures/customScenario";
import { EngineOutputError, type CaregiverResponder } from "./types";

export const FALLBACK_MESSAGE = "Te recomiendo consultar a un profesional de salud";
export const EMERGENCY_MESSAGE =
  "Por lo que contás, conviene buscar atención médica urgente ahora. Si podés, llamá al servicio de emergencias de tu zona o acercate a la guardia más cercana.";

export type LoopConfig = {
  maxTurns: number;
  maxRetries: number;
  roles: RoleToggles;
  /** p mínima de la hipótesis líder para aceptar un "final" (salvo en el último turno). */
  certaintyTarget: number;
};
export const DEFAULT_LOOP_CONFIG: LoopConfig = {
  maxTurns: 10,
  maxRetries: 2,
  roles: { challenger: true, stewardship: true, checklist: true, destroyer: true, studies: true },
  certaintyTarget: DEFAULT_CERTAINTY_TARGET,
};

export type Attempt = {
  attempt: number;
  latency_ms: number;
  output: PanelOutput | null;
  issues: string[];
  usage?: TokenUsage;
};

export type TurnRecord = {
  turn: number;
  engine: EngineKind;
  roles: RoleToggles;
  started_at: string;
  attempts: Attempt[];
  accepted: PanelOutput | null;
  question: Question | null;
  answer: Answer | null;
  fallback: boolean;
  /** true si la pregunta elegida difiere de la primera candidata del Selector (cambio por Abogado/Carga/Destructor). */
  changed_from_initial_pick: boolean;
  /** true si ganó la pregunta del Dr. Destructor EN LUGAR de la inicial del Selector (candidates[0]). */
  chosen_by_destroyer: boolean;
  /** true si el Destructor propuso la misma pregunta que la inicial del Selector y fue la elegida. */
  destroyer_agrees_with_selector: boolean;
  /** p de la hipótesis líder en la salida aceptada (certeza medida). */
  leader_p: number | null;
  /** true si el panel quiso cerrar por debajo del umbral y el loop siguió con su candidata. */
  closure_blocked: boolean;
};

export type OutcomeReason =
  | "deterministic_emergency"
  | "manual_emergency"
  | "panel_final"
  | "panel_emergency"
  | "max_turns"
  | "fallback";

export type Outcome = {
  reason: OutcomeReason;
  disposition: Disposition | null;
  caregiver_message: string;
  summary_for_clinician: string | null;
  red_flags: string[];
};

export function initialState(scenario: Scenario): CaseState {
  return { profile: scenario.profile, narrative: scenario.narrative, asked: [], answers: [], turn: 0 };
}

export function emergencyOutcome(reason: "deterministic_emergency" | "manual_emergency", redFlags: string[]): Outcome {
  return {
    reason,
    disposition: "emergency",
    caregiver_message: EMERGENCY_MESSAGE,
    summary_for_clinician: null,
    red_flags: redFlags,
  };
}

/** Registra una pregunta + respuesta y aplica la regla determinística de banderas rojas (sin LLM). */
export function applyAnswer(state: CaseState, question: Question, answer: Answer): { state: CaseState; emergency: Outcome | null } {
  const next: CaseState = { ...state, asked: [...state.asked, question], answers: [...state.answers, answer] };
  const flags = triggeredRedFlags(next.answers);
  return {
    state: next,
    emergency: flags.length > 0 ? emergencyOutcome("deterministic_emergency", flags.map((f) => f.id)) : null,
  };
}

/** Reglas de corte previas a llamar al motor. La certeza autoinformada NUNCA corta. */
export function preTurnStop(state: CaseState, config: LoopConfig): Outcome | null {
  const flags = triggeredRedFlags(state.answers);
  if (flags.length > 0) return emergencyOutcome("deterministic_emergency", flags.map((f) => f.id));
  if (state.turn >= config.maxTurns)
    return { reason: "max_turns", disposition: null, caregiver_message: FALLBACK_MESSAGE, summary_for_clinician: null, red_flags: [] };
  return null;
}

/** Reglas de corte posteriores a un turno del panel. */
export function postTurnStop(record: TurnRecord): Outcome | null {
  if (record.fallback || !record.accepted)
    return { reason: "fallback", disposition: null, caregiver_message: FALLBACK_MESSAGE, summary_for_clinician: null, red_flags: [] };
  const out = record.accepted;
  if ((out.decision === "final" && out.checklist.valid) || out.decision === "emergency") {
    return {
      reason: out.decision === "final" ? "panel_final" : "panel_emergency",
      disposition: out.final?.disposition ?? (out.decision === "emergency" ? "emergency" : null),
      caregiver_message: out.final?.caregiver_message ?? (out.decision === "emergency" ? EMERGENCY_MESSAGE : FALLBACK_MESSAGE),
      summary_for_clinician: out.final?.summary_for_clinician ?? null,
      red_flags: [],
    };
  }
  return null;
}

/** Un turno del panel: llama al motor, valida y reintenta hasta maxRetries pasando los errores. */
export async function runTurn(
  engine: PanelEngine,
  state: CaseState,
  config: LoopConfig,
  opts: { readout?: boolean; previous?: TurnRecord | null } = {},
): Promise<TurnRecord> {
  const previousDifferential = opts.previous?.accepted?.hypothesis.differential.map(({ label, p }) => ({ label, p }));
  const attempts: Attempt[] = [];
  let retryErrors: string[] = [];
  const started_at = new Date().toISOString();
  for (let i = 0; i <= config.maxRetries; i++) {
    const t0 = performance.now();
    let usage: TokenUsage | undefined;
    let raw: unknown = null;
    let issues: string[] = [];
    try {
      raw = await engine.next(state, {
        roles: config.roles,
        retryErrors,
        readout: opts.readout ?? false,
        certaintyTarget: config.certaintyTarget,
        turnsLeft: Math.max(1, config.maxTurns - state.turn),
        ...(previousDifferential?.length ? { previousDifferential } : {}),
        onUsage: (u) => (usage = u),
      });
    } catch (e) {
      issues = e instanceof EngineOutputError ? e.issues : [`Error del motor: ${e instanceof Error ? e.message : String(e)}`];
    }
    const latency_ms = Math.round(performance.now() - t0);
    if (issues.length === 0) {
      const v = validatePanelOutput(raw, state);
      const gate = v.ok ? closureGate(v.output, state, config, opts.readout ?? false) : null;
      if (v.ok && gate && gate.issues.length === 0) {
        const output = gate.output;
        attempts.push({ attempt: i + 1, latency_ms, output: v.output, issues: [], usage });
        const question = output.decision === "ask" ? (chosenQuestion(output) ?? null) : null;
        const first = output.question_chooser.candidates[0]?.question.question_id;
        const destroyerId = output.hypothesis_destroyer.proposed_question_id.trim();
        return {
          turn: state.turn + 1,
          engine: engine.kind,
          roles: config.roles,
          started_at,
          attempts,
          accepted: output,
          question,
          answer: null,
          fallback: false,
          changed_from_initial_pick: question !== null && first !== undefined && first !== question.question_id,
          chosen_by_destroyer:
            question !== null && destroyerId !== "" && destroyerId === question.question_id && destroyerId !== first,
          destroyer_agrees_with_selector:
            question !== null && destroyerId !== "" && destroyerId === question.question_id && destroyerId === first,
          leader_p: leaderProbability(output),
          closure_blocked: gate.blocked,
        };
      }
      issues = v.ok && gate ? gate.issues : v.issues;
      attempts.push({ attempt: i + 1, latency_ms, output: v.output, issues, usage });
    } else {
      attempts.push({ attempt: i + 1, latency_ms, output: null, issues, usage });
    }
    retryErrors = issues;
  }
  console.warn("[loop] fallback tras reintentos fallidos", attempts.map((a) => a.issues));
  return {
    turn: state.turn + 1,
    engine: engine.kind,
    roles: config.roles,
    started_at,
    attempts,
    accepted: null,
    question: null,
    answer: null,
    fallback: true,
    changed_from_initial_pick: false,
    chosen_by_destroyer: false,
    destroyer_agrees_with_selector: false,
    leader_p: null,
    closure_blocked: false,
  };
}

/**
 * Regla de certeza: un "final" con la hipótesis líder por debajo del umbral se bloquea (salvo último turno)
 * y el turno sigue con la candidata elegida si es válida; si no hay candidata usable, es un rechazo con su motivo.
 * Las emergencias nunca se bloquean.
 */
export function closureGate(
  output: PanelOutput,
  state: CaseState,
  config: LoopConfig,
  readout: boolean,
): { output: PanelOutput; blocked: boolean; issues: string[] } {
  if (readout || output.decision !== "final") return { output, blocked: false, issues: [] };
  const lastTurn = state.turn + 1 >= config.maxTurns;
  const p = leaderProbability(output);
  if (lastTurn || p >= config.certaintyTarget) return { output, blocked: false, issues: [] };
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const chosen = chosenQuestion(output);
  const problems = chosen ? [...(isRepeated(chosen, state.asked) ? ["repite una pregunta ya hecha"] : []), ...questionIssues(chosen)] : ["no hay candidata elegida"];
  if (chosen && problems.length === 0) {
    const { final: _drop, ...rest } = output;
    return { output: { ...rest, decision: "ask" }, blocked: true, issues: [] };
  }
  return {
    output,
    blocked: false,
    issues: [
      `Cierre bloqueado: la hipótesis líder tiene ${pct(p)} y el umbral es ${pct(config.certaintyTarget)}. Usá decision "ask" con una pregunta nueva que descarte una hipótesis (${problems.join("; ")}).`,
    ],
  };
}

/**
 * Lectura final del panel para el clínico, DESPUÉS de una emergencia determinística o manual.
 * Nunca cambia el resultado (la emergencia ya se mostró sin esperar al LLM) ni se le muestra al cuidador.
 */
export async function runReadout(
  engine: PanelEngine,
  state: CaseState,
  config: LoopConfig,
  previous: TurnRecord | null = null,
): Promise<TurnRecord> {
  return runTurn(engine, state, config, { readout: true, previous });
}

/** Último turno con salida aceptada (para pasarle al modelo su diferencial anterior). */
export function lastAccepted(turns: readonly TurnRecord[]): TurnRecord | null {
  for (let i = turns.length - 1; i >= 0; i--) if (turns[i]?.accepted) return turns[i] ?? null;
  return null;
}

export type ScreeningItem = { question: Question; answer: Answer };

export type TraceStats = {
  turns: number;
  unsure_count: number;
  validator_rejections: number;
  repeated_rejections: number;
  closures_blocked: number;
  final_leader_p: number | null;
  tokens: TokenUsage | null;
  total_ms: number;
};

export type Trace = {
  schema: "mai-demo-trace/v1";
  disclaimer: "Demo experimental — no es consejo médico";
  scenario_id: string;
  /** Solo si el escenario lo escribió el usuario (los prefijados se identifican por scenario_id). */
  custom_scenario?: Scenario;
  engine: EngineKind;
  mode: "manual" | "simulated";
  config: LoopConfig;
  started_at: string;
  ended_at: string;
  screening: ScreeningItem[];
  turns: TurnRecord[];
  /** Lectura final del panel tras una emergencia determinística/manual (no influyó en la decisión). */
  readout: TurnRecord | null;
  outcome: Outcome;
  stats: TraceStats;
};

export function computeStats(screening: ScreeningItem[], turns: TurnRecord[], totalMs: number): TraceStats {
  const attempts = turns.flatMap((t) => t.attempts);
  const rejections = attempts.filter((a) => a.issues.length > 0);
  const usages = attempts.map((a) => a.usage).filter((u): u is TokenUsage => u !== undefined);
  const sum = (k: keyof TokenUsage) => usages.reduce((acc, u) => acc + (u[k] ?? 0), 0);
  const answers = [...screening.map((s) => s.answer), ...turns.map((t) => t.answer).filter((a): a is Answer => a !== null)];
  return {
    turns: turns.length,
    unsure_count: answers.filter((a) => a.unsure).length,
    validator_rejections: rejections.length,
    repeated_rejections: rejections.filter((a) => a.issues.some((i) => i.includes("repite"))).length,
    closures_blocked: turns.filter((t) => t.closure_blocked).length,
    final_leader_p: [...turns].reverse().find((t) => t.leader_p !== null)?.leader_p ?? null,
    tokens: usages.length ? { inputTokens: sum("inputTokens"), outputTokens: sum("outputTokens"), totalTokens: sum("totalTokens") } : null,
    total_ms: Math.round(totalMs),
  };
}

/** Corre un caso completo sin UI (cuidador simulado). Lo usan el script compare y los tests. */
export async function runCase(
  engine: PanelEngine,
  caregiver: CaregiverResponder,
  scenario: Scenario,
  config: LoopConfig = DEFAULT_LOOP_CONFIG,
): Promise<Trace> {
  const t0 = performance.now();
  const started_at = new Date().toISOString();
  let state = initialState(scenario);
  const screening: ScreeningItem[] = [];
  const turns: TurnRecord[] = [];
  let outcome: Outcome | null = null;

  for (const question of redFlagQuestions()) {
    const answer = await caregiver.answer(question, state);
    screening.push({ question, answer });
    const r = applyAnswer(state, question, answer);
    state = r.state;
    if (r.emergency) {
      outcome = r.emergency;
      break;
    }
  }

  while (!outcome) {
    outcome = preTurnStop(state, config);
    if (outcome) break;
    const record = await runTurn(engine, state, config, { previous: lastAccepted(turns) });
    turns.push(record);
    state = { ...state, turn: record.turn };
    outcome = postTurnStop(record);
    if (outcome) break;
    if (!record.question) {
      outcome = { reason: "fallback", disposition: null, caregiver_message: FALLBACK_MESSAGE, summary_for_clinician: null, red_flags: [] };
      break;
    }
    const answer = await caregiver.answer(record.question, state);
    record.answer = answer;
    const r = applyAnswer(state, record.question, answer);
    state = r.state;
    if (r.emergency) outcome = r.emergency;
  }

  const readout =
    outcome.reason === "deterministic_emergency" || outcome.reason === "manual_emergency"
      ? await runReadout(engine, state, config, lastAccepted(turns))
      : null;

  const total = performance.now() - t0;
  return {
    schema: "mai-demo-trace/v1",
    disclaimer: "Demo experimental — no es consejo médico",
    scenario_id: scenario.id,
    ...(isCustomScenario(scenario) ? { custom_scenario: scenario } : {}),
    engine: engine.kind,
    mode: "simulated",
    config,
    started_at,
    ended_at: new Date().toISOString(),
    screening,
    turns,
    readout,
    outcome,
    stats: computeStats(screening, turns, total),
  };
}
