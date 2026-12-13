import type { CaseState, PanelOutput, Question } from "../src/core/types";

export function q(id: string, text: string, codes: string[] = ["si", "no"]): Question {
  return {
    question_id: id,
    text,
    answer_type: "single_choice",
    options: codes.map((c) => ({ code: c, label: c.toUpperCase() })),
    allow_unsure: true,
    critical: false,
  };
}

export function baseState(overrides: Partial<CaseState> = {}): CaseState {
  return {
    profile: { age_months: 24 },
    narrative: "Relato ficticio de prueba.",
    asked: [],
    answers: [],
    turn: 0,
    ...overrides,
  };
}

export function askOutput(question: Question = q("q_test", "¿Pregunta de prueba?")): PanelOutput {
  return {
    hypothesis: {
      differential: [
        { label: "A", p: 0.5 },
        { label: "B", p: 0.3 },
        { label: "C", p: 0.1 },
      ],
      note: "nota",
    },
    question_chooser: {
      candidates: [{ question, why_it_discriminates: "separa A de B" }],
      chosen_id: question.question_id,
    },
    hypothesis_destroyer: {
      target_hypothesis: "B",
      proposed_question_id: question.question_id,
      how_it_rules_out: "si la respuesta es no, B baja",
    },
    studies: {
      suggestions: [{ study: "Estudio de prueba", target_hypothesis: "B", expected_impact: "confirma o descarta B" }],
      caregiver_proxy: "signo observable de prueba",
    },
    challenger: { contrary_evidence: "-", red_flags_to_check: [] },
    stewardship: { est_seconds_to_answer: 5, answerable_by_caregiver: true, burden_note: "-" },
    checklist: { valid: true, issues: [] },
    decision: "ask",
  };
}

/** Diferencial con la líder en `leaderP` (el resto se reparte sin pasar de 1). */
export function differentialWithLeader(leaderP: number): PanelOutput["hypothesis"]["differential"] {
  const rest = Math.max(0, 1 - leaderP);
  return [
    { label: "A", p: leaderP },
    { label: "B", p: Math.round(rest * 50) / 100 },
    { label: "C", p: Math.round(rest * 30) / 100 },
  ];
}

/** "final" válido con la hipótesis líder por encima del umbral por defecto (0.9). */
export function finalOutput(question?: Question, leaderP = 0.92): PanelOutput {
  const base = askOutput(question);
  return {
    ...base,
    hypothesis: { ...base.hypothesis, differential: differentialWithLeader(leaderP) },
    decision: "final",
    final: {
      disposition: "see_doctor_soon",
      caregiver_message: "Mensaje calmo.",
      summary_for_clinician: "Resumen.",
    },
  };
}
