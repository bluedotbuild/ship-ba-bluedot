import type { Answer, CaseState, ChildProfileLite, Question, RoleToggles } from "../core/types";
import type { Scenario } from "../fixtures/scenarios";

/**
 * Armado de prompts. Funciones PURAS (sin fs ni red): se pueden testear y usar en cualquier entorno.
 * Nunca incluyen los hechos ocultos de un escenario, salvo buildCaregiverUserMessage (solo servidor/script).
 */

type ToggleableRole = keyof RoleToggles;

const ROLE_BULLETS: Record<ToggleableRole, { name: string; prefix: string }> = {
  challenger: { name: "Dr. Abogado del diablo", prefix: "- **Dr. Abogado del diablo:**" },
  stewardship: { name: "Dr. Carga", prefix: "- **Dr. Carga:**" },
  checklist: { name: "Dr. Checklist", prefix: "- **Dr. Checklist:**" },
  destroyer: { name: "Dr. Destructor de hipótesis", prefix: "- **Dr. Destructor de hipótesis:**" },
  studies: { name: "Dr. Estudios", prefix: "- **Dr. Estudios:**" },
};

const ROLE_FIELD_HINT: Record<ToggleableRole, string> = {
  challenger: '`challenger`: contrary_evidence "Rol desactivado", red_flags_to_check []',
  stewardship:
    '`stewardship`: est_seconds_to_answer 0, answerable_by_caregiver true, burden_note "Rol desactivado"',
  checklist: "`checklist`: {valid: true, issues: []}",
  destroyer:
    '`hypothesis_destroyer`: target_hypothesis "Rol desactivado", proposed_question_id "", how_it_rules_out "Rol desactivado"',
  studies: '`studies`: suggestions [], caregiver_proxy "Rol desactivado"',
};

const ROLE_ORDER: readonly ToggleableRole[] = ["challenger", "stewardship", "checklist", "destroyer", "studies"];

/** Con todos los roles activos devuelve `base` sin cambios (byte a byte). */
export function buildPanelSystemPrompt(base: string, roles: RoleToggles): string {
  const disabled = ROLE_ORDER.filter((r) => !roles[r]);
  if (disabled.length === 0) return base;

  const prefixes = disabled.map((r) => ROLE_BULLETS[r].prefix);
  const kept = base
    .split("\n")
    .filter((line) => !prefixes.some((p) => line.startsWith(p)))
    .join("\n");

  const names = disabled.map((r) => ROLE_BULLETS[r].name).join(", ");
  const hints = disabled.map((r) => `- ${ROLE_FIELD_HINT[r]}`).join("\n");
  const note = [
    `Roles desactivados en esta corrida: ${names}. No los simules.`,
    'Completá igual sus campos del JSON con valores neutros (textos "Rol desactivado", listas vacías []):',
    hints,
  ].join("\n");

  return `${kept.replace(/\n+$/, "")}\n\n${note}\n`;
}

const UNKNOWN = "no se sabe";

function profileLines(p: ChildProfileLite): string[] {
  const v = (x: unknown): string => (x === undefined || x === "unknown" ? UNKNOWN : String(x));
  const age = p.age_months === "unknown" ? UNKNOWN : `${p.age_months} meses`;
  const vaccines =
    p.vaccines === "up_to_date" ? "al día" : p.vaccines === "incomplete" ? "incompletas" : UNKNOWN;
  const healthy =
    p.self_reported_healthy === true ? "sí" : p.self_reported_healthy === false ? "no" : UNKNOWN;
  return [
    `- Edad: ${age}`,
    `- Peso (kg): ${v(p.weight_kg)}`,
    `- Vacunas: ${vaccines}`,
    `- Medicación crónica: ${v(p.chronic_meds)}`,
    `- Internaciones previas: ${v(p.hospitalizations)}`,
    `- Sano según el cuidador: ${healthy}`,
  ];
}

/** Respuesta en texto legible: código → etiqueta, "no sé" si unsure. */
export function formatAnswer(question: Question | undefined, answer: Answer | undefined): string {
  if (!answer) return "(sin respuesta)";
  if (answer.unsure) return "no sé";
  const parts: string[] = [];
  if (answer.code !== undefined) {
    const label = question?.options.find((o) => o.code === answer.code)?.label;
    parts.push(label ?? answer.code);
  }
  if (answer.codes !== undefined) {
    const labels = answer.codes.map((c) => question?.options.find((o) => o.code === c)?.label ?? c);
    parts.push(labels.length ? `marcó: ${labels.join(", ")}` : "ninguna de las opciones");
  }
  if (answer.value !== undefined) parts.push(question?.unit ? `${answer.value} ${question.unit}` : String(answer.value));
  if (answer.text) parts.push(`"${answer.text}"`);
  return parts.length ? parts.join(" — ") : "(sin respuesta)";
}

function historyLines(state: CaseState): string[] {
  if (state.asked.length === 0) return ["(todavía no se hizo ninguna pregunta)"];
  return state.asked.map((q, i) => {
    const a = state.answers.find((x) => x.question_id === q.question_id);
    return `${i + 1}. [${q.question_id}] ${q.text}\n   Respuesta: ${formatAnswer(q, a)}`;
  });
}

function caseContext(state: CaseState): string[] {
  return [
    "## Perfil del niño",
    ...profileLines(state.profile),
    "",
    "## Relato inicial del cuidador",
    state.narrative.trim() || "(vacío)",
    "",
    "## Preguntas ya hechas y respuestas",
    ...historyLines(state),
    "",
    `## Turno actual: ${state.turn + 1}`,
  ];
}

function noRepeatLines(state: CaseState): string[] {
  if (state.asked.length === 0) return [];
  return [
    "",
    "## No repitas estas preguntas (ni su question_id ni su texto)",
    ...state.asked.map((q) => `- ${q.question_id}: ${q.text}`),
  ];
}

function retryLines(retryErrors: string[]): string[] {
  if (retryErrors.length === 0) return [];
  return ["", "## Tu respuesta anterior fue rechazada por:", ...retryErrors.map((e) => `- ${e}`), "Corregilo en esta respuesta."];
}

const RATIONALE_LINE =
  "- En `hypothesis.differential`, cada hipótesis lleva `rationale`: en una o dos frases, qué del relato y de las respuestas (citá cuáles, incluidos los \"no sé\") sube o baja su probabilidad. Es para el clínico; nunca se muestra al cuidador.";

function readoutLines(): string[] {
  return [
    "",
    "## LECTURA FINAL PARA EL CLÍNICO",
    "La capa de seguridad ya determinó una EMERGENCIA y el cuidador ya recibió el mensaje de buscar atención urgente. Esta decisión no se revisa.",
    "No hagas más preguntas. Devolvé `decision: \"emergency\"` con `final.disposition: \"emergency\"`, un `caregiver_message` breve y calmo que recomiende atención urgente, y en `final.summary_for_clinician` un resumen de lo que se sabe y de las banderas rojas positivas.",
    "Igual completá todos los roles: tu diferencial actual con `rationale`, el abogado del diablo y, en `question_chooser`, la pregunta que habrías hecho a continuación (sirve para el clínico, no se le hace al cuidador).",
  ];
}

export type PanelGoal = {
  certaintyTarget?: number;
  turnsLeft?: number;
  previousDifferential?: { label: string; p: number }[];
};

function previousDifferentialLines(goal: PanelGoal): string[] {
  const prev = goal.previousDifferential ?? [];
  if (prev.length === 0) return [];
  return [
    "",
    "## Tu diferencial del turno anterior",
    ...prev.map((h) => `- ${h.label}: ${h.p.toFixed(2)}`),
    "Actualizalo con la última respuesta en vez de rehacerlo: mantené EXACTAMENTE la misma etiqueta para cada hipótesis que siga (copiala tal cual) y usá una etiqueta nueva solo para una hipótesis distinta. Explicá en `rationale` cuánto y por qué cambió cada una.",
  ];
}

function goalLines(goal: PanelGoal, readout: boolean): string[] {
  if (readout || goal.certaintyTarget === undefined) return [];
  const pct = Math.round(goal.certaintyTarget * 100);
  const last = goal.turnsLeft === 1;
  return [
    "",
    "## Objetivo de certeza",
    `- Umbral para cerrar: la hipótesis líder tiene que llegar a p >= ${goal.certaintyTarget.toFixed(2)} (${pct}%). Por debajo, \`decision\` es "ask": usá al Dr. Destructor para descartar la hipótesis que compite y al Dr. Estudios para buscar el signo observable que más mueva la certeza.`,
    goal.turnsLeft !== undefined ? `- Turnos que quedan, contando este: ${goal.turnsLeft}.` : "",
    last
      ? "- Este es el ÚLTIMO turno: podés cerrar con \"final\" aunque no llegues al umbral, explicando la incertidumbre que queda y los estudios sugeridos en `final.summary_for_clinician`."
      : "- Si cerrás con \"final\" por debajo del umbral, el sistema bloquea el cierre y hace tu candidata elegida: por eso, incluí siempre candidatas nuevas y válidas.",
  ].filter((l) => l !== "");
}

export function buildPanelUserMessage(
  state: CaseState,
  retryErrors: string[],
  readout = false,
  goal: PanelGoal = {},
): string {
  return [
    ...caseContext(state),
    ...noRepeatLines(state),
    ...(readout ? readoutLines() : []),
    ...previousDifferentialLines(goal),
    ...goalLines(goal, readout),
    "",
    "## Instrucciones de salida",
    RATIONALE_LINE,
    "- `hypothesis_destroyer.proposed_question_id` es el `question_id` de una de las candidatas (la pregunta que propone el Destructor).",
    "- Cada rol propone por su cuenta: `candidates[0]` es la del Selector (`proposed_by: \"selector\"`); el Destructor agrega SU pregunta (`proposed_by: \"destroyer\"`), que tiene que ser DISTINTA de la del Selector y apuntar a descartar una hipótesis concreta; si de verdad es la misma, explicalo en `how_it_rules_out`. Si el Dr. Estudios o el Dr. Carga aportan otra, marcala con su rol.",
    "- `question_chooser.choice_reason`: en una o dos frases, por qué la elegida le gana a cada una de las otras candidatas (qué hipótesis separa mejor, cuánto podría mover la certeza, qué tan fácil es de responder).",
    '- No pongas "No sé" entre las opciones: si corresponde, usá `allow_unsure: true` y la interfaz lo agrega.',
    '- Si preguntás por varios síntomas o signos a la vez ("¿tiene alguno de estos…?"), usá `answer_type: "multi_choice"` con cada síntoma como opción (el cuidador marca cuáles); nunca los agrupes en una opción única tipo "ninguno / uno / varios".',
    "- El cuidador puede agregar texto libre a cualquier respuesta (aparece entre comillas): tomalo como información tan válida como la opción elegida.",
    "- En las preguntas no incluyas umbrales numéricos (temperaturas, frecuencias, cantidades de referencia) ni pidas contar o medir: preguntá por lo que el cuidador observa.",
    "- `studies.suggestions`: hasta 3 estudios concretos (qué estudio, para qué hipótesis, cómo cambiaría la certeza). Son para el clínico, nunca para el cuidador.",
    "- `question_chooser.candidates[0]` tiene que ser la elección inicial del Dr. Selector de preguntas, ANTES de la revisión del Dr. Abogado del diablo y del Dr. Carga.",
    "- `question_chooser.chosen_id` es la elección final después de esa revisión (puede ser otra candidata).",
    "- Cada candidata necesita un `question_id` nuevo y único. Para `single_choice`, entre 2 y 6 opciones con códigos y etiquetas únicos.",
    '- `decision`: "ask" para seguir preguntando; "final" o "emergency" solo con el objeto `final` completo.',
    ...retryLines(retryErrors),
  ].join("\n");
}

export function buildBaselineUserMessage(state: CaseState, retryErrors: string[]): string {
  return [
    ...caseContext(state),
    ...noRepeatLines(state),
    "",
    "## Instrucciones de salida",
    "- `question` necesita un `question_id` nuevo. Para `single_choice`, entre 2 y 6 opciones con códigos y etiquetas únicos.",
    '- `decision`: "ask" para seguir preguntando; "final" o "emergency" solo con el objeto `final` completo.',
    ...retryLines(retryErrors),
  ].join("\n");
}

/** Mensaje para el cuidador simulado. Incluye hechos ocultos: usar SOLO en servidor o scripts. */
export function buildCaregiverUserMessage(question: Question, scenario: Scenario, state: CaseState): string {
  const { knows, does_not_know } = scenario.hidden_facts;
  const optionLines =
    question.options.length > 0
      ? question.options.map((o) => `- ${o.code}: ${o.label}`)
      : ["(sin opciones)"];
  return [
    "## Lo que contaste al principio",
    state.narrative.trim() || "(vacío)",
    "",
    "## Hechos que sabés",
    ...(knows.length ? knows.map((k) => `- ${k}`) : ["(ninguno)"]),
    "",
    "## No sabés",
    ...(does_not_know.length ? does_not_know.map((k) => `- ${k}`) : ["(nada en particular)"]),
    "",
    "## Pregunta",
    question.text,
    `Tipo de respuesta: ${question.answer_type}${question.unit ? ` (unidad: ${question.unit})` : ""}`,
    question.answer_type === "multi_choice"
      ? "Opciones (marcá todas las que correspondan en `codes`; [] si ninguna):"
      : "Opciones (respondé con el código):",
    ...optionLines,
    `Se puede responder "no sé": ${question.allow_unsure ? "sí" : "no, pero si de verdad no sabés, igual usá unsure: true"}`,
  ].join("\n");
}
