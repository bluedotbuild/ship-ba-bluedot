import { describe, expect, it } from "vitest";
import { validatePanelOutput } from "../src/core/validate";
import { formatAnswer } from "../src/engine/prompt";
import { replyToAnswer } from "../server/llm";
import { isEmergency } from "../src/safety/redFlags";
import type { Question } from "../src/core/types";
import { askOutput, baseState } from "./helpers";

const multi: Question = {
  question_id: "q_sintomas",
  text: "¿Tiene alguno de estos?",
  answer_type: "multi_choice",
  options: [
    { code: "ojos", label: "Ojos rojos" },
    { code: "estornudos", label: "Estornudos" },
    { code: "ronquera", label: "Ronquera" },
  ],
  allow_unsure: true,
  critical: false,
};
const at = "2026-01-01T00:00:00.000Z";

describe("respuestas: opción múltiple y texto libre", () => {
  it("el validador acepta multi_choice y le aplica las reglas de opciones", () => {
    expect(validatePanelOutput(askOutput(multi), baseState()).ok).toBe(true);
    const dup = { ...multi, options: [...multi.options, { code: "ojos", label: "Otra" }] };
    expect(validatePanelOutput(askOutput(dup), baseState()).ok).toBe(false);
  });

  it("formatAnswer muestra las opciones marcadas, 'ninguna' y el texto libre", () => {
    expect(formatAnswer(multi, { question_id: multi.question_id, codes: ["estornudos"], answered_at: at })).toBe("marcó: Estornudos");
    expect(formatAnswer(multi, { question_id: multi.question_id, codes: [], answered_at: at })).toBe("ninguna de las opciones");
    expect(
      formatAnswer(multi, { question_id: multi.question_id, codes: ["ojos"], text: "solo el izquierdo", answered_at: at }),
    ).toBe('marcó: Ojos rojos — "solo el izquierdo"');
  });

  it("el cuidador simulado puede marcar varias; se descartan códigos inválidos", () => {
    const a = replyToAnswer(multi, { codes: ["ojos", "inventado", "ojos", "ronquera"], unsure: false });
    expect(a.codes).toEqual(["ojos", "ronquera"]);
    const single = replyToAnswer({ ...multi, answer_type: "single_choice" }, { code: "ojos", text: "un poco", unsure: false });
    expect(single).toMatchObject({ code: "ojos", text: "un poco" });
  });

  it("en banderas rojas solo cuenta la opción: un texto sin 'Sí' no dispara ni oculta la emergencia", () => {
    expect(isEmergency([{ question_id: "rf_color", text: "lo veo azulado", answered_at: at }])).toBe(false);
    expect(isEmergency([{ question_id: "rf_color", code: "azulado", text: "los labios", answered_at: at }])).toBe(true);
  });
});
