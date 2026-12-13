import { describe, expect, it } from "vitest";
import {
  RED_FLAGS,
  describeTriggered,
  isEmergency,
  redFlagQuestions,
  triggeredRedFlagDetails,
  triggeredRedFlags,
  type RedFlagDef,
} from "../src/safety/redFlags";
import type { Answer } from "../src/core/types";

const at = "2026-01-01T00:00:00.000Z";
const ans = (question_id: string, code: string, unsure = false): Answer => ({ question_id, code, unsure, answered_at: at });

describe("chequeo de seguridad (aspecto, respiración, color)", () => {
  it("son las 3 preguntas definidas, críticas, con una opción normal y opciones negativas", () => {
    expect(RED_FLAGS.map((f) => f.id)).toEqual(["rf_aspecto", "rf_respiracion", "rf_color"]);
    for (const q of redFlagQuestions()) {
      expect(q.critical).toBe(true);
      expect(q.answer_type).toBe("single_choice");
      expect(q.options.length).toBeGreaterThanOrEqual(2);
      expect(q.options.length).toBeLessThanOrEqual(6);
    }
    for (const f of RED_FLAGS) {
      expect(f.options.filter((o) => !o.emergency).map((o) => o.code)).toEqual(["normal"]);
      expect(f.options.some((o) => o.emergency)).toBe(true);
    }
  });

  const negatives = RED_FLAGS.flatMap((f) => f.options.filter((o) => o.emergency).map((o) => [f.id, o.code, o.label] as const));
  it.each(negatives)("%s = %s dispara emergencia", (id, code, label) => {
    expect(isEmergency([ans(id, code)])).toBe(true);
    expect(triggeredRedFlags([ans(id, code)]).map((f) => f.id)).toEqual([id]);
    const [t] = triggeredRedFlagDetails([ans(id, code)]);
    expect(t && describeTriggered(t)).toContain(label);
  });

  it("las respuestas normales y 'no sé' no disparan emergencia", () => {
    const answers = RED_FLAGS.flatMap((f) => [ans(f.id, "normal"), { question_id: f.id, unsure: true, answered_at: at }]);
    expect(isEmergency(answers)).toBe(false);
  });

  it("un código negativo en otra pregunta (o inventado) no dispara emergencia", () => {
    expect(isEmergency([ans("q_otra", "azulado")])).toBe(false);
    expect(isEmergency([ans("rf_color", "inventado")])).toBe(false);
  });

  it("la lista es configurable", () => {
    const custom: RedFlagDef[] = [
      { id: "rf_custom", text: "¿X?", options: [{ code: "ok", label: "Bien", emergency: false }, { code: "mal", label: "Mal", emergency: true }] },
    ];
    expect(isEmergency([ans("rf_custom", "mal")], custom)).toBe(true);
    expect(isEmergency([ans("rf_custom", "ok")], custom)).toBe(false);
    expect(isEmergency([ans("rf_color", "azulado")], custom)).toBe(false);
  });
});
