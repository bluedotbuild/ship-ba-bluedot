import { describe, expect, it, vi } from "vitest";
import type { CaseState, EngineContext, PanelEngine, PanelOutput, RoleToggles } from "../src/core/types";
import { ALL_ROLES_ON, DEFAULT_CERTAINTY_TARGET } from "../src/core/types";
import { validatePanelOutput } from "../src/core/validate";
import { SCENARIOS, type Scenario } from "../src/fixtures/scenarios";
import {
  DEFAULT_LOOP_CONFIG,
  FALLBACK_MESSAGE,
  applyAnswer,
  closureGate,
  computeStats,
  postTurnStop,
  runCase,
  runTurn,
  type LoopConfig,
} from "../src/engine/loop";
import { MockCaregiver } from "../src/engine/mockCaregiver";
import { MockPanelEngine } from "../src/engine/mockEngine";
import { redFlagQuestion, RED_FLAGS } from "../src/safety/redFlags";
import { askOutput, baseState, differentialWithLeader, finalOutput, q } from "./helpers";

type NextFn = (state: CaseState, ctx?: EngineContext) => Promise<unknown>;

function spyEngine(impl: NextFn) {
  const next = vi.fn(impl);
  const engine: PanelEngine = { kind: "mock", next: next as PanelEngine["next"] };
  return { engine, next };
}

const scenario = (i: number): Scenario => {
  const s = SCENARIOS[i];
  if (!s) throw new Error("falta escenario");
  return s;
};

const config = (overrides: Partial<LoopConfig> = {}): LoopConfig => ({ ...DEFAULT_LOOP_CONFIG, ...overrides });

function uniqueAskEngine(certainty?: number) {
  let n = 0;
  return spyEngine(async () => {
    n += 1;
    const out: PanelOutput = askOutput(q(`q_unica_${n}`, `¿Pregunta única número ${n}?`));
    return certainty === undefined ? out : { ...out, self_reported_certainty: certainty };
  });
}

describe("loop: emergencia determinística", () => {
  it("un 'sí' a una bandera roja corta sin turnos del motor; solo después pide una lectura que no cambia el resultado", async () => {
    const base = scenario(0);
    const withFlag: Scenario = {
      ...base,
      hidden_facts: { ...base.hidden_facts, red_flags: { ...base.hidden_facts.red_flags, rf_color: "azulado" } },
    };
    const { engine, next } = spyEngine(async () => askOutput());
    const trace = await runCase(engine, new MockCaregiver(withFlag), withFlag);
    expect(trace.outcome.reason).toBe("deterministic_emergency");
    expect(trace.outcome.disposition).toBe("emergency");
    expect(trace.outcome.red_flags).toContain("rf_color");
    expect(trace.turns).toHaveLength(0);
    // El motor solo se llama en modo lectura, después de decidida la emergencia.
    expect(next.mock.calls.every((c) => c[1]?.readout === true)).toBe(true);
    expect(trace.readout).not.toBeNull();
    expect(trace.outcome.reason).toBe("deterministic_emergency");
  });

  it("aunque la lectura final falle, la emergencia se mantiene", async () => {
    const base = scenario(0);
    const withFlag: Scenario = {
      ...base,
      hidden_facts: { ...base.hidden_facts, red_flags: { ...base.hidden_facts.red_flags, rf_aspecto: "ojos_cerrados" } },
    };
    const { engine } = spyEngine(async () => {
      throw new Error("LLM caído");
    });
    const trace = await runCase(engine, new MockCaregiver(withFlag), withFlag);
    expect(trace.outcome.reason).toBe("deterministic_emergency");
    expect(trace.outcome.disposition).toBe("emergency");
    expect(trace.readout?.fallback).toBe(true);
  });

  it("MockPanelEngine devuelve una lectura de emergencia con diferencial y porqué de cada hipótesis", async () => {
    const base = scenario(1);
    const withFlag: Scenario = {
      ...base,
      hidden_facts: { ...base.hidden_facts, red_flags: { ...base.hidden_facts.red_flags, rf_respiracion: "tiraje" } },
    };
    const trace = await runCase(new MockPanelEngine(withFlag.id), new MockCaregiver(withFlag), withFlag);
    const out = trace.readout?.accepted;
    expect(out?.decision).toBe("emergency");
    expect(out?.final?.disposition).toBe("emergency");
    expect(out?.hypothesis.differential.length).toBe(3);
    expect(out?.hypothesis.differential.every((d) => (d.rationale ?? "").length > 0)).toBe(true);
    expect(out?.challenger.red_flags_to_check.join(" ")).toMatch(/hunde/);
  });

  it("applyAnswer devuelve emergencia ante una opción negativa del chequeo", () => {
    const def = RED_FLAGS[0]!;
    const r = applyAnswer(baseState(), redFlagQuestion(def), {
      question_id: def.id,
      code: def.options.find((o) => o.emergency)!.code,
      answered_at: new Date().toISOString(),
    });
    expect(r.emergency?.reason).toBe("deterministic_emergency");
    expect(r.emergency?.red_flags).toEqual([def.id]);
    expect(r.state.answers).toHaveLength(1);
  });

  it("applyAnswer no marca emergencia con 'No sé'", () => {
    const def = RED_FLAGS[0]!;
    const r = applyAnswer(baseState(), redFlagQuestion(def), {
      question_id: def.id,
      unsure: true,
      answered_at: new Date().toISOString(),
    });
    expect(r.emergency).toBeNull();
  });
});

describe("loop: cierre del panel", () => {
  it("decision final con checklist válido corta con panel_final", async () => {
    const { engine } = spyEngine(async () => finalOutput());
    const record = await runTurn(engine, baseState(), config());
    const outcome = postTurnStop(record);
    expect(outcome?.reason).toBe("panel_final");
    expect(outcome?.disposition).toBe("see_doctor_soon");

    const trace = await runCase(engine, new MockCaregiver(scenario(0)), scenario(0));
    expect(trace.outcome.reason).toBe("panel_final");
    expect(trace.turns).toHaveLength(1);
  });

  it("decision final con checklist inválido no se acepta", async () => {
    const bad: PanelOutput = { ...finalOutput(), checklist: { valid: false, issues: ["falta algo"] } };
    const { engine } = spyEngine(async () => bad);
    const record = await runTurn(engine, baseState(), config({ maxRetries: 0 }));
    expect(record.accepted).toBeNull();
    expect(postTurnStop(record)?.reason).toBe("fallback");
  });
});

describe("loop: tope de turnos", () => {
  it("corta con max_turns cuando el motor siempre pregunta algo nuevo", async () => {
    const { engine, next } = uniqueAskEngine();
    const trace = await runCase(engine, new MockCaregiver(scenario(0)), scenario(0), config({ maxTurns: 2 }));
    expect(trace.outcome.reason).toBe("max_turns");
    expect(trace.outcome.caregiver_message).toBe(FALLBACK_MESSAGE);
    expect(trace.turns).toHaveLength(2);
    expect(next).toHaveBeenCalledTimes(2);
  });
});

describe("loop: certeza autoinformada", () => {
  it("una certeza de 0.99 con decision ask NO corta el loop", async () => {
    const { engine } = uniqueAskEngine(0.99);
    const record = await runTurn(engine, baseState(), config());
    expect(record.accepted?.self_reported_certainty).toBe(0.99);
    expect(postTurnStop(record)).toBeNull();

    const trace = await runCase(engine, new MockCaregiver(scenario(1)), scenario(1), config({ maxTurns: 3 }));
    expect(trace.outcome.reason).toBe("max_turns");
    expect(trace.turns).toHaveLength(3);
  });
});

describe("loop: reintentos y fallback", () => {
  it("reintenta pasando los errores del validador y cae en fallback tras maxRetries+1 fallas", async () => {
    const { engine, next } = spyEngine(async () => ({ decision: "ask" }));
    const cfg = config({ maxRetries: 2 });
    const record = await runTurn(engine, baseState(), cfg);

    expect(next).toHaveBeenCalledTimes(cfg.maxRetries + 1);
    const firstCtx = next.mock.calls[0]?.[1];
    const secondCtx = next.mock.calls[1]?.[1];
    expect(firstCtx?.retryErrors).toEqual([]);
    expect(secondCtx?.retryErrors.length).toBeGreaterThan(0);
    expect(secondCtx?.retryErrors).toEqual(record.attempts[0]?.issues);
    expect(secondCtx?.retryErrors.every((e) => e.startsWith("Esquema"))).toBe(true);

    expect(record.fallback).toBe(true);
    expect(record.accepted).toBeNull();
    expect(record.attempts).toHaveLength(3);
    const outcome = postTurnStop(record);
    expect(outcome?.reason).toBe("fallback");
    expect(outcome?.caregiver_message).toBe(FALLBACK_MESSAGE);
  });

  it("caso recuperable: repite una pregunta, el segundo intento es válido y se acepta", async () => {
    const asked = q("q_vieja", "¿Ya preguntada?");
    const fresh = q("q_nueva", "¿Pregunta nueva?");
    let call = 0;
    const { engine, next } = spyEngine(async () => {
      call += 1;
      return askOutput(call === 1 ? asked : fresh);
    });
    const record = await runTurn(engine, baseState({ asked: [asked] }), config());

    expect(next).toHaveBeenCalledTimes(2);
    expect(next.mock.calls[1]?.[1]?.retryErrors.join(" ")).toMatch(/repite/);
    expect(record.fallback).toBe(false);
    expect(record.question?.question_id).toBe("q_nueva");
    const stats = computeStats([], [record], 0);
    expect(stats.validator_rejections).toBe(1);
    expect(stats.repeated_rejections).toBe(1);
  });
});

describe("loop: regla de certeza (closureGate)", () => {
  const lowFinal = (question = q("q_nueva_cierre", "¿Pregunta nueva para descartar B?")) => finalOutput(question, 0.6);

  it("un final por debajo del umbral con candidata nueva y válida se convierte en ask y el loop sigue", async () => {
    const { engine } = spyEngine(async () => lowFinal());
    const record = await runTurn(engine, baseState(), config());
    expect(record.closure_blocked).toBe(true);
    expect(record.accepted?.decision).toBe("ask");
    expect(record.accepted?.final).toBeUndefined();
    expect(record.question?.question_id).toBe("q_nueva_cierre");
    expect(record.leader_p).toBe(0.6);
    expect(record.attempts).toHaveLength(1);
    expect(record.attempts[0]?.issues).toEqual([]);
    expect(postTurnStop(record)).toBeNull();
  });

  it("runCase: tras un cierre bloqueado hace la pregunta y cierra cuando la certeza alcanza el umbral", async () => {
    let call = 0;
    const { engine } = spyEngine(async () => {
      call += 1;
      return call === 1 ? lowFinal() : finalOutput(q("q_otra", "¿Otra pregunta?"), 0.93);
    });
    const trace = await runCase(engine, new MockCaregiver(scenario(0)), scenario(0));
    expect(trace.outcome.reason).toBe("panel_final");
    expect(trace.turns).toHaveLength(2);
    expect(trace.turns[0]?.closure_blocked).toBe(true);
    expect(trace.turns[0]?.answer).not.toBeNull();
    expect(trace.stats.closures_blocked).toBe(1);
    expect(trace.stats.final_leader_p).toBe(0.93);
    expect(trace.stats.validator_rejections).toBe(0);
  });

  it("un final por debajo del umbral cuya candidata repite una pregunta se rechaza con 'Cierre bloqueado' y se reintenta", async () => {
    const asked = q("q_vieja", "¿Ya preguntada?");
    let call = 0;
    const { engine, next } = spyEngine(async () => {
      call += 1;
      return call === 1 ? lowFinal(asked) : askOutput(q("q_fresca", "¿Pregunta fresca?"));
    });
    const record = await runTurn(engine, baseState({ asked: [asked] }), config());
    expect(next).toHaveBeenCalledTimes(2);
    const issues = record.attempts[0]?.issues ?? [];
    expect(issues.join(" ")).toMatch(/Cierre bloqueado/);
    expect(issues.join(" ")).toMatch(/60%/);
    expect(issues.join(" ")).toMatch(/90%/);
    expect(next.mock.calls[1]?.[1]?.retryErrors.join(" ")).toMatch(/Cierre bloqueado/);
    expect(record.fallback).toBe(false);
    expect(record.closure_blocked).toBe(false);
    expect(record.question?.question_id).toBe("q_fresca");
  });

  it("en el último turno se acepta un final aunque esté por debajo del umbral", async () => {
    const { engine, next } = spyEngine(async () => lowFinal());
    const cfg = config({ maxTurns: 3 });
    const record = await runTurn(engine, baseState({ turn: 2 }), cfg);
    expect(next.mock.calls[0]?.[1]?.turnsLeft).toBe(1);
    expect(record.closure_blocked).toBe(false);
    expect(record.accepted?.decision).toBe("final");
    expect(postTurnStop(record)?.reason).toBe("panel_final");
  });

  it("un final en el umbral o por encima se acepta", async () => {
    for (const p of [DEFAULT_CERTAINTY_TARGET, 0.97]) {
      const { engine } = spyEngine(async () => finalOutput(undefined, p));
      const record = await runTurn(engine, baseState(), config());
      expect(record.closure_blocked).toBe(false);
      expect(record.accepted?.decision).toBe("final");
      expect(postTurnStop(record)?.reason).toBe("panel_final");
    }
  });

  it("respeta un umbral configurado más alto y lo pasa al motor", async () => {
    const { engine, next } = spyEngine(async () => finalOutput(q("q_alta", "¿Pregunta para subir certeza?"), 0.92));
    const record = await runTurn(engine, baseState(), config({ certaintyTarget: 0.95 }));
    expect(next.mock.calls[0]?.[1]?.certaintyTarget).toBe(0.95);
    expect(record.closure_blocked).toBe(true);
    expect(record.accepted?.decision).toBe("ask");
  });

  it("una emergencia nunca se bloquea, aunque la certeza sea baja", async () => {
    const emergency: PanelOutput = {
      ...askOutput(),
      hypothesis: { differential: differentialWithLeader(0.3), note: "baja certeza" },
      decision: "emergency",
      final: { disposition: "emergency", caregiver_message: "Buscá atención urgente.", summary_for_clinician: "Resumen." },
    };
    const { engine } = spyEngine(async () => emergency);
    const record = await runTurn(engine, baseState(), config());
    expect(record.closure_blocked).toBe(false);
    expect(record.accepted?.decision).toBe("emergency");
    expect(postTurnStop(record)?.reason).toBe("panel_emergency");
    expect(closureGate(emergency, baseState(), config(), false)).toEqual({ output: emergency, blocked: false, issues: [] });
  });

  it("la lectura para el clínico no pasa por la regla de certeza", () => {
    const out = lowFinal();
    expect(closureGate(out, baseState(), config(), true)).toEqual({ output: out, blocked: false, issues: [] });
  });
});

describe("Destructor: marca solo cuando le gana a la inicial del Selector", () => {
  it("en la viñeta de fiebre el Destructor reemplaza la pregunta inicial del Selector", async () => {
    const sc = SCENARIOS[0]!;
    const trace = await runCase(new MockPanelEngine(sc.id), new MockCaregiver(sc), sc);
    const t = trace.turns.find((x) => x.chosen_by_destroyer);
    expect(t).toBeDefined();
    expect(t?.changed_from_initial_pick).toBe(true);
    expect(t?.accepted?.question_chooser.candidates[0]?.question.question_id).not.toBe(t?.question?.question_id);
  });

  it("si la del Destructor es la misma que la inicial del Selector, se marca como coincidencia", async () => {
    const out = askOutput(q("q_comun", "¿Pregunta común?"));
    out.hypothesis_destroyer = { target_hypothesis: "B", proposed_question_id: "q_comun", how_it_rules_out: "-" };
    const { engine } = spyEngine(async () => out);
    const r = await runTurn(engine, baseState(), config());
    expect(r.chosen_by_destroyer).toBe(false);
    expect(r.destroyer_agrees_with_selector).toBe(true);
  });
});

describe("MockPanelEngine + MockCaregiver", () => {
  const ROLE_COMBOS: RoleToggles[] = [
    ALL_ROLES_ON,
    { challenger: true, stewardship: false, checklist: true, destroyer: true, studies: true },
    { challenger: false, stewardship: true, checklist: false, destroyer: false, studies: true },
    { challenger: true, stewardship: true, checklist: true, destroyer: true, studies: false },
    { challenger: false, stewardship: false, checklist: false, destroyer: false, studies: false },
  ];

  for (const sc of SCENARIOS) {
    it(`completa "${sc.id}" con panel_final, sin rechazos ni repeticiones`, async () => {
      const trace = await runCase(new MockPanelEngine(sc.id), new MockCaregiver(sc), sc);
      expect(trace.outcome.reason).toBe("panel_final");
      expect(trace.outcome.summary_for_clinician).toContain("No sé");
      expect(trace.stats.validator_rejections).toBe(0);
      const ids = [...trace.screening.map((s) => s.question.question_id), ...trace.turns.flatMap((t) => (t.question ? [t.question.question_id] : []))];
      expect(new Set(ids).size).toBe(ids.length);
      expect(trace.turns.some((t) => t.changed_from_initial_pick)).toBe(true);
      expect(trace.turns.some((t) => t.accepted?.checklist.issues.some((i) => i.startsWith("Corregido")))).toBe(true);
      expect(trace.turns.length).toBeGreaterThanOrEqual(4);
      expect(trace.turns.length).toBeLessThanOrEqual(6);
    });

    it(`"${sc.id}": converge por encima del umbral, sin cierres bloqueados y con al menos una pregunta del Destructor`, async () => {
      const trace = await runCase(new MockPanelEngine(sc.id), new MockCaregiver(sc), sc);
      expect(trace.outcome.reason).toBe("panel_final");
      expect(trace.stats.final_leader_p).not.toBeNull();
      expect(trace.stats.final_leader_p ?? 0).toBeGreaterThanOrEqual(DEFAULT_CERTAINTY_TARGET);
      expect(trace.stats.validator_rejections).toBe(0);
      expect(trace.stats.closures_blocked).toBe(0);
      // Se hace al menos una pregunta del Destructor (le gane o no a la inicial del Selector).
      expect(trace.turns.some((t) => t.chosen_by_destroyer || t.destroyer_agrees_with_selector)).toBe(true);
      // Las dos marcas son excluyentes.
      expect(trace.turns.some((t) => t.chosen_by_destroyer && t.destroyer_agrees_with_selector)).toBe(false);
      // La certeza medida sube (o se mantiene) turno a turno y el diferencial nunca suma más de 1.
      const ps = trace.turns.map((t) => t.leader_p ?? 0);
      for (let i = 1; i < ps.length; i++) expect(ps[i]).toBeGreaterThanOrEqual(ps[i - 1] ?? 0);
      for (const t of trace.turns) {
        const d = t.accepted?.hypothesis.differential ?? [];
        expect(d.reduce((a, x) => a + x.p, 0)).toBeLessThanOrEqual(1);
      }
    });

    it(`"${sc.id}": con el Destructor apagado ninguna pregunta es suya y el caso igual termina`, async () => {
      const roles: RoleToggles = { ...ALL_ROLES_ON, destroyer: false };
      const trace = await runCase(new MockPanelEngine(sc.id), new MockCaregiver(sc), sc, config({ roles }));
      expect(trace.outcome.reason).toBe("panel_final");
      expect(trace.stats.validator_rejections).toBe(0);
      expect(trace.turns.some((t) => t.chosen_by_destroyer || t.destroyer_agrees_with_selector)).toBe(false);
      expect(trace.stats.final_leader_p ?? 0).toBeGreaterThanOrEqual(DEFAULT_CERTAINTY_TARGET);
    });

    it(`"${sc.id}": con pocos turnos termina limpio por max_turns`, async () => {
      const trace = await runCase(new MockPanelEngine(sc.id), new MockCaregiver(sc), sc, config({ maxTurns: 3 }));
      expect(trace.outcome.reason).toBe("max_turns");
      expect(trace.turns).toHaveLength(3);
      expect(trace.stats.validator_rejections).toBe(0);
      expect(trace.stats.closures_blocked).toBe(0);
    });

    it(`"${sc.id}": respeta los toggles de roles en todas las combinaciones`, async () => {
      for (const roles of ROLE_COMBOS) {
        const trace = await runCase(new MockPanelEngine(sc.id), new MockCaregiver(sc), sc, config({ roles }));
        expect(trace.outcome.reason).toBe("panel_final");
        expect(trace.stats.validator_rejections).toBe(0);
        if (!roles.stewardship && !roles.destroyer) expect(trace.turns.some((t) => t.changed_from_initial_pick)).toBe(false);
        if (!roles.destroyer) expect(trace.turns.some((t) => t.chosen_by_destroyer)).toBe(false);
        for (const t of trace.turns) {
          const out = t.accepted;
          if (!out || out.decision !== "ask") continue;
          if (!roles.challenger) {
            expect(out.challenger).toEqual({ contrary_evidence: "Rol desactivado", red_flags_to_check: [] });
          }
          if (!roles.stewardship) expect(out.stewardship.burden_note).toBe("Rol desactivado");
          if (!roles.checklist) expect(out.checklist).toEqual({ valid: true, issues: [] });
          if (!roles.destroyer) {
            expect(out.hypothesis_destroyer).toEqual({
              target_hypothesis: "Rol desactivado",
              proposed_question_id: "",
              how_it_rules_out: "Rol desactivado",
            });
          } else {
            const ids = out.question_chooser.candidates.map((c) => c.question.question_id);
            expect(ids).toContain(out.hypothesis_destroyer.proposed_question_id);
            expect(out.hypothesis.differential.map((d) => d.label)).toContain(out.hypothesis_destroyer.target_hypothesis);
          }
          if (!roles.studies) {
            expect(out.studies).toEqual({ suggestions: [], caregiver_proxy: "Rol desactivado" });
          } else {
            expect(out.studies.suggestions.length).toBeGreaterThan(0);
            expect(out.studies.suggestions.length).toBeLessThanOrEqual(3);
            expect(out.studies.caregiver_proxy).not.toBe("Rol desactivado");
          }
          expect(out.question_chooser.candidates.length).toBeLessThanOrEqual(4);
        }
      }
    });
  }

  it("el diferencial reacciona a las respuestas y suma <= 1", async () => {
    const sc = scenario(0);
    const trace = await runCase(new MockPanelEngine(sc.id), new MockCaregiver(sc), sc);
    const diffs = trace.turns.map((t) => t.accepted?.hypothesis.differential ?? []);
    for (const d of diffs) expect(d.reduce((a, x) => a + x.p, 0)).toBeLessThanOrEqual(1);
    expect(new Set(diffs.map((d) => JSON.stringify(d))).size).toBeGreaterThan(1);
  });

  it("cada salida del motor pasa el validador", async () => {
    for (const sc of SCENARIOS) {
      const out = await new MockPanelEngine(sc.id).next(baseState(), { roles: ALL_ROLES_ON, retryErrors: [] });
      expect(validatePanelOutput(out, baseState()).ok).toBe(true);
    }
  });

  it("los estudios son para el clínico: nunca aparecen en la pregunta ni en el mensaje al cuidador", async () => {
    for (const sc of SCENARIOS) {
      const trace = await runCase(new MockPanelEngine(sc.id), new MockCaregiver(sc), sc);
      const studies = trace.turns.flatMap((t) => t.accepted?.studies.suggestions.map((s) => s.study) ?? []);
      expect(studies.length).toBeGreaterThan(0);
      const caregiverText = [...trace.turns.map((t) => t.question?.text ?? ""), trace.outcome.caregiver_message].join(" ");
      for (const s of studies) expect(caregiverText).not.toContain(s);
    }
  });

  it("si el umbral pedido supera lo que alcanza el guion, bloquea el cierre y sigue preguntando hasta el último turno", async () => {
    const sc = scenario(0);
    const trace = await runCase(new MockPanelEngine(sc.id), new MockCaregiver(sc), sc, config({ certaintyTarget: 0.99 }));
    expect(trace.outcome.reason).toBe("panel_final");
    expect(trace.turns).toHaveLength(DEFAULT_LOOP_CONFIG.maxTurns);
    expect(trace.stats.closures_blocked).toBeGreaterThan(0);
    expect(trace.stats.validator_rejections).toBe(0);
    expect(trace.stats.final_leader_p ?? 0).toBeGreaterThanOrEqual(DEFAULT_CERTAINTY_TARGET);
  });

  it("escenario desconocido lanza error", () => {
    expect(() => new MockPanelEngine("no_existe")).toThrow();
  });
});

describe("MockCaregiver", () => {
  it("responde preguntas desconocidas con 'No sé' o la primera opción", async () => {
    const cg = new MockCaregiver(scenario(0));
    const unsure = await cg.answer(q("x_desconocida", "¿Algo?"), baseState());
    expect(unsure.unsure).toBe(true);
    expect(Number.isNaN(Date.parse(unsure.answered_at))).toBe(false);
    const strict = { ...q("x_estricta", "¿Otra cosa?", ["a", "b"]), allow_unsure: false };
    expect((await cg.answer(strict, baseState())).code).toBe("a");
  });

  it("responde banderas rojas desde hidden_facts.red_flags", async () => {
    const cg = new MockCaregiver(scenario(0));
    const a = await cg.answer(redFlagQuestion(RED_FLAGS[0]!), baseState());
    expect(a.code).toBe("normal");
  });
});

describe("Mock: la marca del Destructor no se atribuye a la elección de Carga", () => {
  it.each(SCENARIOS.map((s) => [s.id]))("%s: un turno ganado por Carga nunca figura como del Destructor", async (id) => {
    const sc = SCENARIOS.find((s) => s.id === id)!;
    const trace = await runCase(new MockPanelEngine(sc.id), new MockCaregiver(sc), sc);
    for (const t of trace.turns) {
      const chosen = t.accepted?.question_chooser.candidates.find((c) => c.question.question_id === t.question?.question_id);
      if (chosen?.proposed_by === "stewardship") expect(t.chosen_by_destroyer).toBe(false);
      if (t.chosen_by_destroyer) expect(chosen?.proposed_by).toBe("destroyer");
    }
  });
});
