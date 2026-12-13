import { describe, expect, it } from "vitest";
import {
  JEV_IG_STOP_BITS,
  JEV_MAX_BANK_QUESTIONS,
  JEV_QUESTION_BANK,
  JEV_TABLE_HASH,
  expectedInformationGain,
  extractBankAnswersFromText,
  jevDecide,
  jevPosterior,
  type JevAnswer,
  type JevBankAnswer,
  type JevInput,
} from "../src/info-gain";

const ready = (ageMonths: number, temp: number, bankAnswers: JevBankAnswer[] = []): JevInput => ({
  ageMonths,
  status: "ready",
  triggeredRuleIds: [],
  canProceedToDiagnosis: true,
  needsManualReview: false,
  safetySlots: [],
  missingRequired: [],
  facts: [
    { slot: "age_months", value: ageMonths },
    { slot: "temperature_c", value: temp },
    { slot: "respiratory_rate", value: 36 },
    { slot: "intercostal_retractions", value: false },
  ],
  bankAnswers,
});

/** Simula el loop: Jev pregunta, el «padre» responde según un guion; devuelve la secuencia [pregunta, bits]. */
export function simulate(relato: string, truth: Record<string, JevAnswer>, ageMonths = 8, temp = 38.5) {
  const answers: JevBankAnswer[] = extractBankAnswersFromText(relato);
  const steps: { q: string; bits: number }[] = [];
  for (let i = 0; i < 12; i++) {
    const d = jevDecide(ready(ageMonths, temp, answers));
    if (d.action !== "ask") return { steps, final: d };
    steps.push({ q: d.questionId!, bits: d.candidates[0]!.bits });
    answers.push({ questionId: d.questionId!, answer: truth[d.questionId!] ?? "no", source: "pregunta" });
  }
  throw new Error("no cortó");
}

describe("Jev · política de decisión", () => {
  it("es determinística y reproducible (mismo input → mismo jevHash)", () => {
    const a = jevDecide(ready(8, 38.5));
    const b = jevDecide(structuredClone(ready(8, 38.5)));
    expect(a.jevHash).toBe(b.jevHash);
    expect(a.jevHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JEV_TABLE_HASH).toMatch(/^[0-9a-f]{64}$/);
  });

  it("una regla roja del motor siempre es urgent (Jev no la puede anular ni bajar)", () => {
    const d = jevDecide({ ...ready(1, 38.3), status: "tripped", triggeredRuleIds: ["FEVER_NEONATAL"], canProceedToDiagnosis: false, safetySlots: ["intercostal_retractions"] });
    expect(d.action).toBe("urgent");
    expect(d.stopReason).toBe("tripped");
    expect(d.reason).toContain("FEVER_NEONATAL");
  });

  it("stop está prohibido con un slot de seguridad abierto: fuerza la pregunta de seguridad", () => {
    // Aunque la posterior esté re-confiada (otitis casi segura), el dato decisivo va primero.
    const answers: JevBankAnswer[] = [{ questionId: "q-oido", answer: "yes", source: "relato" }];
    const d = jevDecide({ ...ready(8, 38.5, answers), status: "collecting", canProceedToDiagnosis: false, safetySlots: ["intercostal_retractions"], facts: [{ slot: "age_months", value: 8 }, { slot: "temperature_c", value: 38.5 }] });
    expect(d.action).toBe("ask");
    expect(d.forced).toBe("safety");
    expect(d.coreSlot).toBe("intercostal_retractions");
  });

  it("stop está prohibido con un obligatorio abierto", () => {
    // Tope de preguntas diagnósticas alcanzado: Jev querría cortar, pero la temperatura (obligatoria) falta.
    const capped = JEV_QUESTION_BANK.filter((q) => !q.coreSlot).slice(0, JEV_MAX_BANK_QUESTIONS).map((q) => ({ questionId: q.id, answer: "no" as const, source: "pregunta" as const }));
    const base = ready(30, 38.5, capped);
    const d = jevDecide({ ...base, canProceedToDiagnosis: false, status: "collecting", missingRequired: ["temperature_c"], facts: base.facts.filter((f) => f.slot !== "temperature_c") });
    expect(d.action).toBe("ask");
    expect(d.coreSlot).toBe("temperature_c");
    expect(d.forced).toBe("required");
  });

  it("elige la pregunta de mayor IG con desempate estable por id", () => {
    const d = jevDecide(ready(8, 38.5));
    const p = jevPosterior(8, ready(8, 38.5).facts, []);
    const open = JEV_QUESTION_BANK.filter((q) => !q.coreSlot);
    const gains = open.map((q) => ({ id: q.id, ig: expectedInformationGain(p, q) })).sort((a, b) => b.ig - a.ig || (a.id < b.id ? -1 : 1));
    expect(d.questionId).toBe(gains[0]!.id);
    expect(d.candidates.map((c) => c.questionId)).toEqual(gains.slice(0, 3).map((g) => g.id));
  });

  it("la secuencia de preguntas varía según el relato", () => {
    const lucas = simulate("Tiene fiebre y tos desde ayer", { "q-mocos": "yes", "q-contactos": "yes", "q-silbido": "no" });
    const oreja = simulate("Tiene fiebre y le tironea la oreja", { "q-mocos": "yes", "q-tos": "no" });
    expect(lucas.steps.map((s) => s.q)).not.toEqual(oreja.steps.map((s) => s.q));
    expect(oreja.final.posterior[0]!.id).toBe("dx-otitis-media");
    // Para el reporte: secuencias con bits.
    console.log("LUCAS", JSON.stringify(lucas.steps), lucas.final.stopReason, lucas.final.posterior.slice(0, 3).map((p) => p.id + ":" + p.probability));
    console.log("OREJA", JSON.stringify(oreja.steps), oreja.final.stopReason, oreja.final.posterior.slice(0, 3).map((p) => p.id + ":" + p.probability));
  });

  it("corta por umbral (IG < 0,1 bits, top ≥ 70 % o tope de preguntas) y lo explica", () => {
    for (const relato of ["Tiene fiebre y tos", "le tironea la oreja", "silbido en el pecho y mocos", "el pis tiene olor fuerte"]) {
      const { steps, final } = simulate(relato, {});
      expect(final.action).toBe("stop");
      expect(steps.length).toBeLessThanOrEqual(JEV_MAX_BANK_QUESTIONS);
      expect(["low_information", "confident", "question_cap", "no_questions"]).toContain(final.stopReason);
      expect(final.reason).toMatch(/Deja de preguntar/);
      if (final.stopReason === "low_information") expect(final.candidates[0]!.bits).toBeLessThan(JEV_IG_STOP_BITS);
    }
  });

  it("respeta la negación y no mezcla síntomas de los contactos", () => {
    const get = (t: string, id: string) => extractBankAnswersFromText(t).find((a) => a.questionId === id)?.answer;
    expect(get("no le duele el oído", "q-oido")).toBe("no");
    expect(get("no tiene silbidos", "q-silbido")).toBe("no");
    expect(get("no le arde al orinar", "q-pis")).toBe("no");
    expect(get("el hermano está resfriado y tiene tos", "q-tos")).toBeUndefined();
    expect(get("el hermano está resfriado", "q-contactos")).toBe("yes");
    expect(get("tiene tos hace 3 días", "q-dias-fiebre")).toBeUndefined();
    expect(get("tiene fiebre hace 4 días y tos desde ayer", "q-dias-fiebre")).toBe("yes");
  });

  it("la posterior solo reparte probabilidad entre diagnósticos aplicables al paciente", () => {
    const d = jevDecide(ready(30, 37, [{ questionId: "q-oido", answer: "yes", source: "relato" }]));
    const by = (id: string) => d.posterior.find((p) => p.id === id)!;
    expect(by("dx-otitis-media").probability).toBe(0);
    expect(by("dx-bronquiolitis-leve").probability).toBe(0);
    expect(by("dx-itu").probability).toBe(0);
    expect(d.posterior.reduce((s, p) => s + p.probability, 0)).toBeCloseTo(1, 5);
  });

  it("el extractor del relato detecta oído y silbido en rioplatense", () => {
    expect(extractBankAnswersFromText("se tironea la oreja todo el día").map((a) => a.questionId)).toContain("q-oido");
    expect(extractBankAnswersFromText("le escucho un silbido en el pecho").map((a) => a.questionId)).toContain("q-silbido");
    expect(extractBankAnswersFromText("no tiene tos").find((a) => a.questionId === "q-tos")?.answer).toBe("no");
  });
});

describe("extractor de relato · regresiones Astra #14", () => {
  const get = (t: string) => Object.fromEntries(extractBankAnswersFromText(t).map((a) => [a.questionId, a.answer]));
  it("la negación de otra cosa no niega el síntoma", () => {
    expect(get("No puede dormir por la tos")["q-tos"]).toBe("yes");
    expect(get("No para de tocarse la oreja")["q-oido"]).toBe("yes");
    expect(get("No tiene tos")["q-tos"]).toBe("no");
    expect(get("sin mocos")["q-mocos"]).toBe("no");
  });
  it("el jardín como lugar o «primera vez» no convierten al paciente en contacto", () => {
    expect(get("Mi hijo tiene tos desde que empezó el jardín")["q-tos"]).toBe("yes");
    expect(get("Por primera vez tiene tos")["q-tos"]).toBe("yes");
    const c = get("El hermano está resfriado, el bebé tiene tos");
    expect(c["q-contactos"]).toBe("yes");
    expect(c["q-tos"]).toBe("yes");
    expect(get("En el jardín hay muchos resfriados")["q-contactos"]).toBe("yes");
  });
  it("decimales y el infinitivo de toser", () => {
    expect(get("tiene 38,5 desde ayer y tose mucho")["q-dias-fiebre"]).toBe("no");
    expect(get("tiene 38.5 desde ayer")["q-dias-fiebre"]).toBe("no");
    expect(get("Empezó a toser anoche")["q-tos"]).toBe("yes");
  });
});
