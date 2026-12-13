import type { Answer, CaseState, Question } from "../core/types";
import type { MockAnswerSpec, Scenario } from "../fixtures/scenarios";
import { isRedFlagId } from "../safety/redFlags";
import type { CaregiverResponder } from "./types";

/** Cuidador simulado sin LLM: responde con los hechos ocultos guionados del escenario. */
export class MockCaregiver implements CaregiverResponder {
  constructor(private readonly scenario: Scenario) {}

  async answer(question: Question, _state: CaseState): Promise<Answer> {
    const answered_at = new Date().toISOString();
    const base = { question_id: question.question_id, answered_at };
    const spec = this.lookup(question);

    if (spec && !spec.unsure) {
      const codeOk = spec.code === undefined || question.options.some((o) => o.code === spec.code);
      if (codeOk) {
        return {
          ...base,
          ...(spec.code !== undefined && { code: spec.code }),
          ...(spec.value !== undefined && { value: spec.value }),
          ...(spec.text !== undefined && { text: spec.text }),
        };
      }
    }
    if (spec?.unsure || question.allow_unsure) return { ...base, unsure: true };
    const first = question.options[0];
    return first ? { ...base, code: first.code } : { ...base, unsure: true };
  }

  private lookup(question: Question): MockAnswerSpec | undefined {
    const facts = this.scenario.hidden_facts;
    if (isRedFlagId(question.question_id)) {
      const flag = facts.red_flags[question.question_id];
      return flag ? { code: flag } : undefined;
    }
    return facts.mock_answers[question.question_id];
  }
}
