import { describe, expect, it } from "vitest";
import { validatePanelOutput } from "../src/core/validate";
import { askOutput, baseState, finalOutput, q } from "./helpers";

describe("validatePanelOutput", () => {
  it("acepta una salida válida", () => {
    const r = validatePanelOutput(askOutput(), baseState());
    expect(r.ok).toBe(true);
  });

  it("rechaza estructura inválida (Zod)", () => {
    const r = validatePanelOutput({ decision: "ask" }, baseState());
    expect(r.ok).toBe(false);
    expect(r.issues.some((i) => i.startsWith("Esquema"))).toBe(true);
  });

  it("rechaza una pregunta repetida por id", () => {
    const question = q("q_fiebre", "¿Tiene fiebre?");
    const r = validatePanelOutput(askOutput(question), baseState({ asked: [question] }));
    expect(r.ok).toBe(false);
    expect(r.issues.join(" ")).toMatch(/repite/);
  });

  it("rechaza una pregunta repetida por texto aunque cambie el id", () => {
    const r = validatePanelOutput(
      askOutput(q("q_nuevo", "¿tiene FIEBRE")),
      baseState({ asked: [q("q_viejo", "¿Tiene fiebre?")] }),
    );
    expect(r.ok).toBe(false);
  });

  it("rechaza opciones duplicadas (código o etiqueta)", () => {
    expect(validatePanelOutput(askOutput(q("a", "¿A?", ["si", "si"])), baseState()).ok).toBe(false);
    const sameLabel = q("b", "¿B?", ["x", "y"]);
    sameLabel.options = [
      { code: "x", label: "Sí" },
      { code: "y", label: "si" },
    ];
    expect(validatePanelOutput(askOutput(sameLabel), baseState()).ok).toBe(false);
  });

  it("rechaza 'No sé' como opción cuando allow_unsure ya lo agrega", () => {
    const dup = q("a", "¿A?", ["si", "no", "ns"]);
    dup.options[2] = { code: "ns", label: "No sé" };
    expect(validatePanelOutput(askOutput(dup), baseState()).ok).toBe(false);
    dup.allow_unsure = false;
    expect(validatePanelOutput(askOutput(dup), baseState()).ok).toBe(true);
  });

  it("rechaza más de 6 opciones", () => {
    const r = validatePanelOutput(askOutput(q("a", "¿A?", ["1", "2", "3", "4", "5", "6", "7"])), baseState());
    expect(r.ok).toBe(false);
    expect(r.issues.join(" ")).toMatch(/máximo 6/);
  });

  it("rechaza p fuera de rango o que suman más de 1", () => {
    const out = askOutput();
    out.hypothesis.differential = [
      { label: "A", p: 0.7 },
      { label: "B", p: 0.5 },
    ];
    expect(validatePanelOutput(out, baseState()).ok).toBe(false);
    const neg = askOutput();
    neg.hypothesis.differential = [{ label: "A", p: -0.1 }];
    expect(validatePanelOutput(neg, baseState()).ok).toBe(false);
  });

  it("rechaza más de 2 candidatas idénticas", () => {
    const out = askOutput();
    const c = out.question_chooser.candidates[0]!;
    out.question_chooser.candidates = [
      c,
      { ...c, question: { ...c.question, question_id: "x2" } },
      { ...c, question: { ...c.question, question_id: "x3" } },
    ];
    expect(validatePanelOutput(out, baseState()).ok).toBe(false);
  });

  it("rechaza chosen_id inexistente", () => {
    const out = askOutput();
    out.question_chooser.chosen_id = "otra";
    expect(validatePanelOutput(out, baseState()).ok).toBe(false);
  });

  it("rechaza un ask cuyo Destructor propone una pregunta que no está entre las candidatas", () => {
    const out = askOutput();
    out.hypothesis_destroyer.proposed_question_id = "q_fantasma";
    const r = validatePanelOutput(out, baseState());
    expect(r.ok).toBe(false);
    expect(r.issues.join(" ")).toMatch(/q_fantasma/);
    expect(r.issues.join(" ")).toMatch(/hypothesis_destroyer/);
  });

  it("acepta el Destructor apagado (proposed_question_id vacío) y una propuesta que sí está entre las candidatas", () => {
    const off = askOutput();
    off.hypothesis_destroyer = { target_hypothesis: "Rol desactivado", proposed_question_id: "", how_it_rules_out: "Rol desactivado" };
    expect(validatePanelOutput(off, baseState()).ok).toBe(true);
    const other = q("q_destructor", "¿Pregunta del Destructor?");
    const two = askOutput();
    two.question_chooser.candidates.push({ question: other, why_it_discriminates: "descarta B" });
    two.hypothesis_destroyer.proposed_question_id = other.question_id;
    expect(validatePanelOutput(two, baseState()).ok).toBe(true);
  });

  it("rechaza más de 4 candidatas y más de 3 estudios (Zod)", () => {
    const many = askOutput();
    const c = many.question_chooser.candidates[0]!;
    many.question_chooser.candidates = [1, 2, 3, 4, 5].map((n) => ({ ...c, question: q(`c${n}`, `¿Candidata ${n}?`) }));
    many.question_chooser.chosen_id = "c1";
    many.hypothesis_destroyer.proposed_question_id = "c1";
    expect(validatePanelOutput(many, baseState()).ok).toBe(false);
    const studies = askOutput();
    const s = studies.studies.suggestions[0]!;
    studies.studies.suggestions = [s, s, s, s];
    expect(validatePanelOutput(studies, baseState()).ok).toBe(false);
  });

  it("rechaza final sin checklist válido o sin objeto final", () => {
    const bad = finalOutput();
    bad.checklist = { valid: false, issues: ["x"] };
    expect(validatePanelOutput(bad, baseState()).ok).toBe(false);
    const noFinal = finalOutput();
    delete noFinal.final;
    expect(validatePanelOutput(noFinal, baseState()).ok).toBe(false);
    expect(validatePanelOutput(finalOutput(), baseState()).ok).toBe(true);
  });
});
