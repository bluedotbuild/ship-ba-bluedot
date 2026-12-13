import type { Answer, Question } from "../core/types";

/**
 * Capa de seguridad determinística. NO depende del LLM.
 *
 * Chequeo inicial de 3 preguntas (aspecto general, trabajo respiratorio, color), definido por el equipo.
 * Cada pregunta tiene una opción "normal" y opciones negativas: cualquier opción negativa ⇒ emergencia,
 * sin consultar al modelo.
 *
 * ⚠️ DEMO: las preguntas y opciones deben validarse con pediatría antes de cualquier uso real.
 * Es configurable: agregar o quitar entradas (u opciones) acá cambia el chequeo y la regla de emergencia.
 */
export type RedFlagOption = { code: string; label: string; emergency: boolean };
export type RedFlagDef = { id: string; text: string; options: readonly RedFlagOption[] };

export const RED_FLAG_NORMAL = "normal";

export const RED_FLAGS: readonly RedFlagDef[] = [
  {
    id: "rf_aspecto",
    text: "Aspecto general: ¿cómo lo ves ahora?",
    options: [
      {
        code: RED_FLAG_NORMAL,
        label: "Está despierto, abre los ojos solo, dice palabras coherentes y mueve brazos y piernas",
        emergency: false,
      },
      { code: "ojos_cerrados", label: "Tiene los ojos cerrados", emergency: true },
      { code: "incoherente", label: "Dice palabras incoherentes", emergency: true },
      { code: "no_habla", label: "No habla", emergency: true },
    ],
  },
  {
    id: "rf_respiracion",
    text: "Respiración: ¿cómo lo ves respirar?",
    options: [
      { code: RED_FLAG_NORMAL, label: "Respira normal, sin esfuerzo", emergency: false },
      {
        code: "tiraje",
        label: "Se le hunde la piel entre las costillas, arriba del esternón o por encima de la clavícula",
        emergency: true,
      },
      { code: "dificultad", label: "Tiene dificultad para respirar", emergency: true },
      { code: "muy_rapido", label: "Respira muy rápido", emergency: true },
    ],
  },
  {
    id: "rf_color",
    text: "Color: ¿cómo lo ves de color?",
    options: [
      { code: RED_FLAG_NORMAL, label: "Normal, rosado", emergency: false },
      { code: "palido", label: "Pálido", emergency: true },
      { code: "azulado", label: "Azulado", emergency: true },
      { code: "gris", label: "Gris", emergency: true },
    ],
  },
];

export function redFlagQuestion(def: RedFlagDef): Question {
  return {
    question_id: def.id,
    text: def.text,
    answer_type: "single_choice",
    options: def.options.map(({ code, label }) => ({ code, label })),
    allow_unsure: true,
    critical: true,
  };
}

export function redFlagQuestions(flags: readonly RedFlagDef[] = RED_FLAGS): Question[] {
  return flags.map(redFlagQuestion);
}

export function isRedFlagId(id: string, flags: readonly RedFlagDef[] = RED_FLAGS): boolean {
  return flags.some((f) => f.id === id);
}

export function getRedFlag(id: string, flags: readonly RedFlagDef[] = RED_FLAGS): RedFlagDef | undefined {
  return flags.find((f) => f.id === id);
}

/** true si `code` es una opción negativa (de emergencia) de esa pregunta. */
export function isEmergencyOption(def: RedFlagDef, code: string | undefined): boolean {
  return code !== undefined && def.options.some((o) => o.code === code && o.emergency);
}

export type TriggeredFlag = { def: RedFlagDef; option: RedFlagOption };

/** Preguntas del chequeo respondidas con una opción negativa, con la opción elegida. */
export function triggeredRedFlagDetails(
  answers: readonly Answer[],
  flags: readonly RedFlagDef[] = RED_FLAGS,
): TriggeredFlag[] {
  const out: TriggeredFlag[] = [];
  for (const def of flags) {
    const a = answers.find((x) => x.question_id === def.id && !x.unsure && isEmergencyOption(def, x.code));
    const option = a ? def.options.find((o) => o.code === a.code) : undefined;
    if (option) out.push({ def, option });
  }
  return out;
}

/** Devuelve las banderas rojas disparadas. Cualquier resultado no vacío ⇒ emergencia. */
export function triggeredRedFlags(answers: readonly Answer[], flags: readonly RedFlagDef[] = RED_FLAGS): RedFlagDef[] {
  return triggeredRedFlagDetails(answers, flags).map((t) => t.def);
}

export function isEmergency(answers: readonly Answer[], flags: readonly RedFlagDef[] = RED_FLAGS): boolean {
  return triggeredRedFlags(answers, flags).length > 0;
}

/** Texto legible "Pregunta: opción" de una bandera disparada (para el resumen del clínico y la UI). */
export function describeTriggered(t: TriggeredFlag): string {
  return `${t.def.text.split(":")[0]}: ${t.option.label}`;
}
