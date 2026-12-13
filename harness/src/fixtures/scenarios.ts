import type { ChildProfileLite } from "../core/types";

/**
 * Viñetas FICTICIAS para la demo. No son casos reales ni contienen datos personales.
 * No definen criterios clínicos: la disposición de referencia es un placeholder.
 */
export type MockAnswerSpec = { code?: string; unsure?: boolean; value?: number; text?: string };

export type Scenario = {
  id: string;
  title: string;
  profile: ChildProfileLite;
  narrative: string;
  hidden_facts: {
    /** Lo que el cuidador sabe y puede contar si se lo preguntan. */
    knows: string[];
    /** Lo que el cuidador NO sabe (fuerza respuestas "No sé"). */
    does_not_know: string[];
    /** Respuestas del cuidador simulado al chequeo de seguridad (código de opción por pregunta rf_*). */
    red_flags: Record<string, string>;
    /** Respuestas guionadas para el cuidador simulado sin LLM (por question_id). */
    mock_answers: Record<string, MockAnswerSpec>;
  };
  reference_disposition: "PLACEHOLDER requiere revisión pediátrica";
};

/** Chequeo de seguridad sin signos negativos. */
const allNormal: Record<string, string> = {
  rf_aspecto: "normal",
  rf_respiracion: "normal",
  rf_color: "normal",
};

export const SCENARIOS: readonly Scenario[] = [
  {
    id: "fiebre_lactante",
    title: "Fiebre en lactante de 7 meses",
    profile: {
      age_months: 7,
      weight_kg: "unknown",
      vaccines: "up_to_date",
      chronic_meds: "ninguna",
      hospitalizations: "ninguna",
      self_reported_healthy: true,
    },
    narrative:
      "Desde ayer a la tarde la siento caliente y está más molesta que de costumbre. Durmió mal a la noche. No tengo termómetro en casa.",
    hidden_facts: {
      knows: [
        "Empezó ayer a la tarde.",
        "Está más irritable pero se calma a upa.",
        "Sigue tomando el pecho, quizás un poco menos.",
        "Mojó pañales como siempre.",
        "No vio manchas en la piel.",
        "No tose ni tiene mocos.",
        "Se toca la oreja derecha a veces.",
      ],
      does_not_know: [
        "La temperatura exacta (no tiene termómetro).",
        "Si alguien de la guardería estuvo enfermo.",
      ],
      red_flags: { ...allNormal },
      mock_answers: {
        m_fl_duracion: { code: "1_2_dias" },
        m_fl_temperatura: { unsure: true },
        m_fl_panales: { code: "igual" },
        m_fl_oreja: { code: "si" },
        m_fl_piel: { code: "no" },
        m_fl_contactos: { unsure: true },
      },
    },
    reference_disposition: "PLACEHOLDER requiere revisión pediátrica",
  },
  {
    id: "tos_respiracion_2a",
    title: "Tos con respiración rápida, 2 años",
    profile: {
      age_months: 26,
      weight_kg: 12,
      vaccines: "unknown",
      chronic_meds: "unknown",
      hospitalizations: "ninguna",
      self_reported_healthy: "unknown",
    },
    narrative:
      "Hace tres días que tose, sobre todo de noche. Hoy me parece que respira más rápido que lo normal. Lo cuida la abuela durante el día.",
    hidden_facts: {
      knows: [
        "La tos empezó hace tres días.",
        "Hoy la siente con un silbido al respirar.",
        "Tuvo algo de fiebre anoche (lo notó caliente).",
        "Juega un rato y después se cansa.",
        "Come menos pero toma agua.",
      ],
      does_not_know: [
        "Si tiene todas las vacunas al día (la libreta la tiene el papá).",
        "Si alguna vez tuvo broncoespasmo de más chico.",
        "Cuántas veces respira por minuto.",
      ],
      red_flags: { ...allNormal },
      mock_answers: {
        m_tr_silbido: { code: "si" },
        m_tr_fiebre: { code: "si" },
        m_tr_juego: { code: "a_ratos" },
        m_tr_antecedentes: { unsure: true },
        m_tr_vacunas: { unsure: true },
      },
    },
    reference_disposition: "PLACEHOLDER requiere revisión pediátrica",
  },
  {
    id: "vomitos_diarrea_4a",
    title: "Vómitos y diarrea, 4 años",
    profile: {
      age_months: 50,
      weight_kg: "unknown",
      vaccines: "up_to_date",
      chronic_meds: "ninguna",
      hospitalizations: "ninguna",
      self_reported_healthy: true,
    },
    narrative:
      "Desde esta mañana vomitó varias veces y ahora empezó con diarrea. En el jardín hubo otros chicos con lo mismo esta semana.",
    hidden_facts: {
      knows: [
        "Vomitó varias veces a la mañana; después tomó agua de a sorbos y la retuvo.",
        "La diarrea es líquida, sin sangre que haya visto.",
        "Le duele la panza en general, no en un lugar fijo.",
        "Está cansada pero contesta y mira dibujitos.",
      ],
      does_not_know: [
        "Cuándo hizo pis por última vez (fue sola al baño).",
        "Si comió algo distinto en el jardín.",
      ],
      red_flags: { ...allNormal },
      mock_answers: {
        m_vd_retiene: { code: "si_sorbos" },
        m_vd_sangre: { code: "no" },
        m_vd_pis: { unsure: true },
        m_vd_dolor: { code: "general" },
        m_vd_comida: { unsure: true },
      },
    },
    reference_disposition: "PLACEHOLDER requiere revisión pediátrica",
  },
];

export function getScenario(id: string): Scenario | undefined {
  return SCENARIOS.find((s) => s.id === id);
}
