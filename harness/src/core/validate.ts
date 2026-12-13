import { PanelOutputSchema } from "./schemas";
import type { CaseState, PanelOutput, Question } from "./types";

export const MAX_OPTIONS = 6;
const P_EPSILON = 1e-6;

export type ValidationResult =
  | { ok: true; output: PanelOutput; issues: [] }
  | { ok: false; output: PanelOutput | null; issues: string[] };

export function normalizeText(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[¿?¡!.,;:()"']/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function isRepeated(q: Question, asked: Question[]): boolean {
  const t = normalizeText(q.text);
  return asked.some((a) => a.question_id === q.question_id || normalizeText(a.text) === t);
}

export function questionIssues(q: Question): string[] {
  const issues: string[] = [];
  if (q.answer_type === "single_choice" || q.answer_type === "multi_choice") {
    if (q.options.length < 2) issues.push(`La pregunta "${q.question_id}" tiene menos de 2 opciones.`);
    if (q.options.length > MAX_OPTIONS)
      issues.push(`La pregunta "${q.question_id}" tiene ${q.options.length} opciones (máximo ${MAX_OPTIONS}).`);
    const codes = q.options.map((o) => o.code);
    const labels = q.options.map((o) => normalizeText(o.label));
    if (new Set(codes).size !== codes.length)
      issues.push(`La pregunta "${q.question_id}" tiene códigos de opción duplicados.`);
    if (new Set(labels).size !== labels.length)
      issues.push(`La pregunta "${q.question_id}" tiene etiquetas de opción duplicadas.`);
    if (q.allow_unsure && labels.some((l) => l === "no se"))
      issues.push(
        `La pregunta "${q.question_id}" incluye "No sé" como opción y además allow_unsure=true: quitá esa opción (la UI ya muestra "No sé").`,
      );
  } else if (q.options.length > MAX_OPTIONS) {
    issues.push(`La pregunta "${q.question_id}" tiene más de ${MAX_OPTIONS} opciones.`);
  }
  return issues;
}

export function chosenQuestion(output: PanelOutput): Question | undefined {
  return output.question_chooser.candidates.find((c) => c.question.question_id === output.question_chooser.chosen_id)
    ?.question;
}

/** Validación estructural (Zod) + reglas semánticas del loop. */
export function validatePanelOutput(raw: unknown, state: CaseState): ValidationResult {
  const parsed = PanelOutputSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      output: null,
      issues: parsed.error.issues.map((i) => `Esquema: ${i.path.join(".") || "(raíz)"}: ${i.message}`),
    };
  }
  const out = parsed.data;
  const issues: string[] = [];

  // Diferencial
  const diff = out.hypothesis.differential;
  if (diff.some((d) => !Number.isFinite(d.p) || d.p < 0 || d.p > 1))
    issues.push("Diferencial: cada p debe estar entre 0 y 1.");
  const sum = diff.reduce((acc, d) => acc + d.p, 0);
  if (sum > 1 + P_EPSILON) issues.push(`Diferencial: la suma de p es ${sum.toFixed(3)} (debe ser <= 1).`);

  // Candidatas
  const cands = out.question_chooser.candidates;
  const textCounts = new Map<string, number>();
  for (const c of cands) {
    const t = normalizeText(c.question.text);
    textCounts.set(t, (textCounts.get(t) ?? 0) + 1);
  }
  if ([...textCounts.values()].some((n) => n > 2)) issues.push("Candidatas: hay más de 2 candidatas idénticas.");

  if (out.decision === "ask") {
    const chosen = chosenQuestion(out);
    if (!chosen) {
      issues.push(`chosen_id "${out.question_chooser.chosen_id}" no coincide con ninguna candidata.`);
    } else {
      if (isRepeated(chosen, state.asked))
        issues.push(`La pregunta elegida "${chosen.question_id}" repite una pregunta ya hecha.`);
      issues.push(...questionIssues(chosen));
    }
  }

  const destroyerId = out.hypothesis_destroyer.proposed_question_id.trim();
  if (out.decision === "ask" && destroyerId && !cands.some((c) => c.question.question_id === destroyerId))
    issues.push(
      `hypothesis_destroyer.proposed_question_id "${destroyerId}" no está entre las candidatas: agregá esa pregunta a question_chooser.candidates.`,
    );

  if (out.decision === "final" || out.decision === "emergency") {
    if (!out.final) issues.push(`decision="${out.decision}" requiere el objeto "final".`);
  }
  if (out.decision === "final" && !out.checklist.valid)
    issues.push('decision="final" con checklist inválido: corregí los problemas antes de cerrar.');

  return issues.length === 0 ? { ok: true, output: out, issues: [] } : { ok: false, output: out, issues };
}
