import type { BaselineOutput, PanelOutput } from "../core/types";

const NO_ROLE = "(baseline: sin rol)";

/** Mapea la salida del baseline (un solo prompt, sin roles) al formato PanelOutput. */
export function baselineToPanel(b: BaselineOutput): PanelOutput {
  const out: PanelOutput = {
    hypothesis: { differential: [], note: NO_ROLE },
    question_chooser: {
      candidates: [{ question: b.question, why_it_discriminates: NO_ROLE }],
      chosen_id: b.question.question_id,
    },
    challenger: { contrary_evidence: NO_ROLE, red_flags_to_check: [] },
    stewardship: { est_seconds_to_answer: 0, answerable_by_caregiver: true, burden_note: NO_ROLE },
    checklist: { valid: true, issues: [] },
    hypothesis_destroyer: { target_hypothesis: NO_ROLE, proposed_question_id: "", how_it_rules_out: NO_ROLE },
    studies: { suggestions: [], caregiver_proxy: NO_ROLE },
    decision: b.decision,
  };
  if (b.final) out.final = b.final;
  return out;
}
