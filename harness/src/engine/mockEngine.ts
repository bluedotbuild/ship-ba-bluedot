import type { Answer, CaseState, EngineContext, PanelEngine, PanelOutput, Question, RoleToggles } from "../core/types";
import { ALL_ROLES_ON, DEFAULT_CERTAINTY_TARGET } from "../core/types";
import { RED_FLAGS, describeTriggered, isRedFlagId, triggeredRedFlagDetails } from "../safety/redFlags";

/**
 * Motor guionado para la demo (sin red, sin LLM). Simula al panel de siete roles con datos de ejemplo.
 * Las etiquetas del diferencial, los factores y las probabilidades son DATOS DE DEMO: no son criterios clínicos.
 */

const ROLE_OFF = "Rol desactivado";

type Idx = 0 | 1 | 2;
type Triple<T> = [T, T, T];
type Differential = PanelOutput["hypothesis"]["differential"];

type Candidate = { question: Question; why: string };

type DestroyerSpec = {
  /** Hipótesis (índice en `labels`) que el Destructor quiere descartar o confirmar en este paso. */
  target: Idx;
  /** Candidata que propone; si falta, propone la pregunta del Selector. */
  candidate?: Candidate;
  how: string;
  /** Si es true, el panel adopta la propuesta del Destructor en lugar de la primera elección del Selector. */
  wins?: boolean;
};

type ScriptStep = {
  /** Primera elección del Selector (candidates[0]). */
  selector: Candidate;
  /** Si existe, Dr. Carga la prefiere sobre la del Selector por ser más fácil de responder. */
  steward?: Candidate & { burden_note: string; est_seconds: number };
  /** Candidata extra, solo para mostrar alternativas. */
  alternate?: Candidate;
  destroyer: DestroyerSpec;
  est_seconds: number;
  burden_note: string;
  note: string;
  contrary_evidence: string;
  red_flags_to_check: string[];
  /** Si existe, el Verificador informa un problema que corrigió en este paso. */
  corrected?: string;
};

type StudySpec = { study: string; target: Idx; impact: string };

type Script = {
  labels: Triple<string>;
  base: Triple<number>;
  /**
   * Factor multiplicativo por respuesta sobre el peso de cada hipótesis. Clave "question_id:code".
   * Un "No sé" no mueve nada. > 1 sube, < 1 baja (y aparece como "Baja por" en el porqué).
   */
  factors: Record<string, Triple<number>>;
  steps: ScriptStep[];
  final_note: string;
  /** Estudios que haría un profesional (solo para el clínico; nunca se le piden al cuidador). */
  studies: StudySpec[];
  /** Signo observable por el cuidador que se acerca a lo que mostrarían los estudios de cada hipótesis. */
  proxies: Triple<string>;
};

function choice(
  question_id: string,
  text: string,
  options: Array<[string, string]>,
  allow_unsure = true,
): Question {
  return {
    question_id,
    text,
    answer_type: "single_choice",
    options: options.map(([code, label]) => ({ code, label })),
    allow_unsure,
    critical: false,
  };
}

const SI_NO: Array<[string, string]> = [
  ["si", "Sí"],
  ["no", "No"],
];

function flagText(id: string): string {
  return RED_FLAGS.find((f) => f.id === id)?.text ?? id;
}

// ---------- Fiebre en lactante ----------

const FL_CONTACTOS: Candidate = {
  question: choice("m_fl_contactos", "¿Alguien de la casa o de la guardería estuvo enfermo estos días?", SI_NO),
  why: "Un contagio cercano apoyaría un cuadro viral.",
};
const FL_PANALES = {
  question: choice("m_fl_panales", "¿Moja los pañales como siempre?", [
    ["igual", "Igual que siempre"],
    ["menos", "Menos que siempre"],
    ["casi_nada", "Casi nada"],
  ]),
  why: "Los pañales dan una idea parecida y son fáciles de recordar.",
  est_seconds: 5,
  burden_note:
    "Dr. Carga: la primera candidata pedía reconstruir cada toma desde ayer (difícil y poco confiable). 'Pañales' aporta algo parecido y se responde en segundos.",
};
const FL_OREJA: Candidate = {
  question: choice("m_fl_oreja", "¿La ves tocarse o tirarse de alguna oreja?", SI_NO),
  why: "Separa un cuadro viral general de una otitis.",
};
const FL_PIS: Candidate = {
  question: choice("m_fl_pis_cambios", "¿Notaste el pis distinto, con olor más fuerte o de otro color?", SI_NO),
  why: "Un cambio en el pis acercaría una causa urinaria.",
};
const FL_PIEL: Candidate = {
  question: choice("m_fl_piel", "¿Le viste manchas o puntitos nuevos en la piel?", SI_NO),
  why: "Completa el panorama antes de cerrar.",
};

// ---------- Tos con respiración rápida ----------

const TR_NOCHE: Candidate = {
  question: choice("m_tr_noche", "¿La tos lo despierta a la noche?", SI_NO),
  why: "La tos nocturna aparece en varios cuadros; discrimina menos.",
};
const TR_SILBIDO: Candidate = {
  question: choice("m_tr_silbido", "¿Le escuchás un silbido o 'chiflido' en el pecho cuando respira?", SI_NO),
  why: "El silbido separa un cuadro viral simple de un broncoespasmo.",
};
const TR_FRECUENCIA: Candidate = {
  question: {
    question_id: "m_tr_frecuencia",
    text: "Contá cuántas veces respira en un minuto completo mientras está tranquilo.",
    answer_type: "number",
    options: [],
    allow_unsure: true,
    critical: false,
    unit: "respiraciones por minuto",
  },
  why: "Un conteo concreto ayudaría a precisar qué tan rápido respira.",
};
const TR_JUEGO: Candidate = {
  question: choice("m_tr_juego", "¿Cómo lo ves para jugar?", [
    ["normal", "Juega como siempre"],
    ["a_ratos", "Juega a ratos y se cansa"],
    ["no_juega", "No quiere jugar"],
  ]),
  why: "Cómo está para jugar ayuda a ver cuánto lo afecta el cuadro.",
};

// ---------- Vómitos y diarrea ----------

const VD_COMIDA: Candidate = {
  question: choice("m_vd_comida", "¿Comió algo distinto o fuera de lo habitual ayer o hoy?", SI_NO),
  why: "Separa gastroenteritis viral de una intoxicación alimentaria.",
};
const VD_DOLOR: Candidate = {
  question: choice("m_vd_dolor", "¿Dónde le duele la panza?", [
    ["general", "En toda la panza o no sabe decir"],
    ["fijo", "En un lugar fijo"],
    ["no_duele", "No le duele"],
  ]),
  why: "Un dolor en un lugar fijo separaría la gastroenteritis de otros cuadros.",
};
const VD_SANGRE: Candidate = {
  question: choice("m_vd_sangre", "¿Viste sangre en la caca o en el vómito?", SI_NO),
  why: "La sangre cambiaría el orden de las hipótesis.",
};

const SCRIPTS: Record<string, Script> = {
  fiebre_lactante: {
    labels: ["Cuadro viral autolimitado", "Otitis", "Infección urinaria"],
    base: [0.5, 0.2, 0.15],
    factors: {
      "m_fl_duracion:menos_1_dia": [1.2, 0.9, 0.9],
      "m_fl_duracion:mas_2_dias": [0.8, 1.2, 1.3],
      "m_fl_tomas_detalle:como_siempre": [1.1, 1, 0.8],
      "m_fl_tomas_detalle:menos": [0.9, 1.1, 1.2],
      "m_fl_tomas_detalle:mucho_menos": [0.8, 1, 1.4],
      "m_fl_panales:igual": [1.1, 1, 0.45],
      "m_fl_panales:menos": [0.9, 1, 1.6],
      "m_fl_panales:casi_nada": [0.8, 1, 1.8],
      "m_fl_contactos:si": [1.6, 0.8, 0.8],
      "m_fl_contactos:no": [0.8, 1.1, 1.1],
      "m_fl_oreja:si": [0.25, 5, 0.5],
      "m_fl_oreja:no": [1.3, 0.25, 1.2],
      "m_fl_pis_cambios:si": [0.8, 0.8, 2.5],
      "m_fl_pis_cambios:no": [1.1, 1.1, 0.6],
      "m_fl_piel:si": [1.3, 0.9, 0.9],
      "m_fl_piel:no": [0.5, 1, 1],
    },
    steps: [
      {
        selector: {
          question: choice("m_fl_duracion", "¿Desde cuándo la notás caliente o más molesta?", [
            ["menos_1_dia", "Desde hoy"],
            ["1_2_dias", "Desde ayer o anteayer"],
            ["mas_2_dias", "Desde hace más días"],
          ]),
          why: "El tiempo de evolución ayuda a ordenar las hipótesis del panel.",
        },
        alternate: FL_CONTACTOS,
        destroyer: {
          target: 1,
          candidate: FL_CONTACTOS,
          how: "Un contagio en casa o en la guardería sostendría el cuadro viral y le restaría lugar a la otitis.",
        },
        est_seconds: 5,
        burden_note: "Pregunta simple de recuerdo; se responde en segundos.",
        note: "Con el relato inicial el panel arranca con un cuadro viral como hipótesis principal.",
        contrary_evidence: "Que esté irritable y duerma mal también podría deberse a dolor de oído.",
        red_flags_to_check: ["Que deje de tomar líquidos o de comer", "rf_aspecto"],
      },
      {
        selector: {
          question: choice("m_fl_temperatura", "¿Pudiste medirle la temperatura?", [
            ["medida", "Sí, la medí con termómetro"],
            ["al_tacto", "No, solo la toqué y la sentí caliente"],
            ["sin_termometro", "No tengo termómetro"],
          ]),
          why: "Saber si hay una medición o solo una impresión cambia cuánto pesa el dato.",
        },
        destroyer: {
          target: 2,
          candidate: FL_PIS,
          how: "Si el pis no cambió, la infección urinaria pierde algo de peso; si cambió, sube. No la descarta del todo: eso lo hace un análisis de orina.",
        },
        est_seconds: 5,
        burden_note: "No exige medir nada: acepta 'No tengo termómetro' o 'No sé'.",
        note: "El panel registra la duración y busca entender cómo se notó la fiebre.",
        contrary_evidence: "Sin medición, 'la siento caliente' es un dato poco preciso.",
        red_flags_to_check: ["rf_aspecto"],
        corrected: "Corregido: se agregó la opción 'No tengo termómetro' porque la familia contó que no tiene uno.",
      },
      {
        selector: {
          question: choice("m_fl_tomas_detalle", "Contame cuántas veces tomó el pecho desde ayer y cuánto duró cada toma.", [
            ["como_siempre", "Lo mismo de siempre"],
            ["menos", "Menos que de costumbre"],
            ["mucho_menos", "Mucho menos"],
          ]),
          why: "La cantidad que toma orienta sobre cómo viene tolerando el cuadro.",
        },
        steward: FL_PANALES,
        destroyer: {
          target: 2,
          candidate: FL_PANALES,
          how: "Que moje los pañales como siempre no descarta una causa urinaria, pero le resta peso; si moja menos, sube.",
        },
        est_seconds: 60,
        burden_note: "Reconstruir cada toma lleva mucho tiempo.",
        note: "El panel quiere saber cómo viene tolerando el cuadro.",
        contrary_evidence: "Si tomara mucho menos, el cuadro podría no ser tan leve como parece.",
        red_flags_to_check: ["Que deje de tomar líquidos o de comer"],
      },
      {
        selector: FL_CONTACTOS,
        destroyer: {
          target: 1,
          candidate: FL_OREJA,
          wins: true,
          how: "La otitis es la que compite con el cuadro viral. El Selector elegía una pregunta de contexto; el Destructor prefiere la que separa a las dos líderes: si no se toca las orejas, la otitis baja mucho; si se las toca, sube.",
        },
        est_seconds: 5,
        burden_note: "Es algo que se ve a simple vista.",
        note: "Con pañales normales baja la sospecha urinaria; el panel mira el oído.",
        contrary_evidence: "Muchos bebés se tocan las orejas sin que haya un problema de oído.",
        red_flags_to_check: ["rf_aspecto"],
      },
      {
        selector: FL_PIEL,
        destroyer: {
          target: 0,
          how: "Con la otitis adelante, el que compite es el cuadro viral: sin manchas nuevas en la piel pierde peso un cuadro viral con erupción; con manchas, sube.",
        },
        est_seconds: 10,
        burden_note: "Se responde mirándola un momento.",
        note: "El dato de la oreja movió el diferencial; queda revisar la piel.",
        contrary_evidence: "Que se toque la oreja no descarta otras causas de fiebre.",
        red_flags_to_check: ["rf_aspecto", "Convulsiones"],
      },
    ],
    final_note: "El panel no tiene más preguntas que cambien la orientación.",
    studies: [
      { study: "Otoscopía", target: 1, impact: "Ver el tímpano confirma o descarta la otitis de forma directa." },
      {
        study: "Examen físico pediátrico completo",
        target: 0,
        impact: "Si no aparece un foco claro y está activa entre picos, sostiene un cuadro viral.",
      },
      {
        study: "Análisis de orina (sedimento y urocultivo)",
        target: 2,
        impact: "Es lo que confirma o descarta una infección urinaria; pesa más si no aparece otro foco.",
      },
    ],
    proxies: [
      "Que esté activa y se calme a upa entre los momentos de malestar se acerca a lo que buscaría el examen físico.",
      "Que se toque o tire de una oreja, o llore más al acostarla, es lo más parecido a lo que mostraría la otoscopía.",
      "Cambios en el pis (olor, color, cuánto moja los pañales) son lo más cercano que se puede observar en casa al análisis de orina.",
    ],
  },

  tos_respiracion_2a: {
    labels: ["Cuadro viral respiratorio", "Broncoespasmo / bronquiolitis", "Neumonía"],
    base: [0.45, 0.3, 0.15],
    factors: {
      "m_tr_silbido:si": [0.3, 4, 0.7],
      "m_tr_silbido:no": [1.4, 0.25, 1.1],
      "m_tr_fiebre:si": [0.9, 1, 1.5],
      "m_tr_fiebre:no": [1.1, 1.05, 0.5],
      "m_tr_juego:normal": [1.2, 1, 0.4],
      "m_tr_juego:a_ratos": [0.7, 1, 0.35],
      "m_tr_juego:no_juega": [0.6, 0.9, 2],
      "m_tr_antecedentes:si": [0.7, 1.6, 0.8],
      "m_tr_antecedentes:no": [1.1, 0.8, 1],
      "m_tr_vacunas:si": [1, 1, 0.8],
      "m_tr_vacunas:no": [1, 1, 1.3],
    },
    steps: [
      {
        selector: TR_SILBIDO,
        alternate: TR_NOCHE,
        destroyer: {
          target: 1,
          how: "El broncoespasmo es el que compite con el cuadro viral: sin silbido baja mucho; con silbido pasa adelante.",
        },
        est_seconds: 5,
        burden_note: "Se responde escuchándolo respirar un momento.",
        note: "Tos de tres días y respiración más rápida: el panel abre con cuadro viral y broncoespasmo.",
        contrary_evidence: "La respiración rápida también puede deberse a fiebre, no solo al pulmón.",
        red_flags_to_check: ["rf_respiracion"],
        corrected: "Corregido: se reemplazó 'sibilancias' por 'silbido' para que se entienda sin vocabulario médico.",
      },
      {
        selector: TR_FRECUENCIA,
        steward: {
          question: choice("m_tr_fiebre", "¿Lo notaste caliente o con fiebre estos días?", SI_NO),
          why: "La fiebre ayuda a separar las hipótesis y se responde al instante.",
          est_seconds: 5,
          burden_note:
            "Dr. Carga: contar respiraciones un minuto entero con un nene de 2 años es difícil y quien lo cuida puede no estar segura. 'Fiebre' aporta información útil y se responde en segundos.",
        },
        destroyer: {
          target: 2,
          candidate: TR_FRECUENCIA,
          how: "Saber qué tan rápido respira separaría la neumonía de las otras dos; el Dr. Carga puede preferir una pregunta más fácil.",
        },
        est_seconds: 90,
        burden_note: "Contar un minuto completo es difícil en casa.",
        note: "El silbido sube la sospecha de broncoespasmo.",
        contrary_evidence: "El silbido también aparece en cuadros virales comunes de esta edad.",
        red_flags_to_check: ["rf_respiracion", "rf_aspecto"],
      },
      {
        selector: TR_JUEGO,
        alternate: TR_NOCHE,
        destroyer: {
          target: 2,
          how: "Un nene que juega, aunque sea a ratos, hace menos probable un cuadro pulmonar que lo deje sin ganas de nada; si no quiere jugar, la neumonía sube.",
        },
        est_seconds: 5,
        burden_note: "Es algo que quien lo cuida ve todo el día.",
        note: "Con fiebre, el panel no descarta un cuadro pulmonar.",
        contrary_evidence: "Un nene que juega a ratos puede estar simplemente cansado por dormir mal.",
        red_flags_to_check: ["rf_aspecto"],
      },
      {
        selector: {
          question: choice("m_tr_antecedentes", "¿Alguna vez, de más chico, tuvo un episodio parecido con silbido en el pecho?", SI_NO),
          why: "Un episodio previo apoyaría broncoespasmo.",
        },
        destroyer: {
          target: 0,
          how: "Un episodio previo con silbido le resta lugar al cuadro viral simple; si nunca pasó, no lo descarta.",
        },
        est_seconds: 10,
        burden_note: "Pregunta de memoria; si no lo sabe, puede elegir 'No sé'.",
        note: "El panel busca antecedentes para separar broncoespasmo de otras causas.",
        contrary_evidence: "No tener antecedentes no descarta un primer episodio.",
        red_flags_to_check: ["rf_respiracion"],
      },
      {
        selector: {
          question: choice("m_tr_vacunas", "¿Tiene las vacunas al día según la libreta?", SI_NO),
          why: "Completa el contexto antes de cerrar.",
        },
        destroyer: {
          target: 2,
          how: "Con las vacunas al día pierden peso algunas causas de neumonía; si faltan, suben.",
        },
        est_seconds: 10,
        burden_note: "Si la libreta no está a mano, puede responder 'No sé'.",
        note: "Con los antecedentes inciertos, el panel completa el contexto.",
        contrary_evidence: "Las vacunas no cambian que hoy respire más rápido de lo habitual.",
        red_flags_to_check: ["rf_respiracion", "Que deje de tomar líquidos o de comer"],
      },
    ],
    final_note: "El panel no tiene más preguntas que cambien la orientación.",
    studies: [
      {
        study: "Auscultación pulmonar en consulta",
        target: 1,
        impact: "Escuchar sibilancias confirma el broncoespasmo; un pecho sin ruidos agregados lo baja.",
      },
      {
        study: "Oximetría de pulso",
        target: 1,
        impact: "Muestra cómo está oxigenando y ayuda al profesional a decidir qué tan urgente es la evaluación.",
      },
      {
        study: "Radiografía de tórax",
        target: 2,
        impact: "Confirma o descarta un foco de neumonía cuando la evaluación clínica lo sugiere.",
      },
      {
        study: "Evaluación clínica de vías aéreas superiores",
        target: 0,
        impact: "Mocos, garganta irritada y pecho limpio sostienen un cuadro viral de vías altas.",
      },
    ],
    proxies: [
      "Mocos, tos que no le impide jugar y buen ánimo entre accesos se acercan a un pecho limpio en la consulta.",
      "Un silbido o 'chiflido' al respirar es lo más parecido a lo que escucharía el profesional al auscultarlo.",
      "Que esté sin ganas de jugar o comer, con fiebre que sigue, es lo más cercano en casa a lo que buscaría una radiografía.",
    ],
  },

  vomitos_diarrea_4a: {
    labels: ["Gastroenteritis viral", "Intoxicación alimentaria", "Dolor abdominal a evaluar"],
    base: [0.55, 0.2, 0.1],
    factors: {
      "m_vd_retiene:si_sorbos": [1.3, 0.85, 0.7],
      "m_vd_retiene:a_veces": [0.9, 1.1, 1.2],
      "m_vd_cantidad:pocas": [1.1, 1, 1],
      "m_vd_cantidad:muchas": [0.9, 1.2, 1],
      "m_vd_sangre:si": [0.5, 2, 1.5],
      "m_vd_sangre:no": [1.2, 0.4, 0.9],
      "m_vd_pis:hace_poco": [1.1, 1, 1],
      "m_vd_pis:hace_mucho": [0.8, 1, 1.1],
      "m_vd_dolor:general": [1.2, 1, 0.25],
      "m_vd_dolor:fijo": [0.5, 0.8, 4],
      "m_vd_dolor:no_duele": [1.3, 1, 0.2],
      "m_vd_comida:si": [0.6, 3, 1],
      "m_vd_comida:no": [1.3, 0.4, 1],
    },
    steps: [
      {
        selector: {
          question: choice("m_vd_retiene", "Desde el último vómito, ¿puede tomar líquido de a sorbos sin vomitarlo?", [
            ["si_sorbos", "Sí, de a sorbos lo retiene"],
            ["a_veces", "A veces sí, a veces no"],
            ["no_probo", "Todavía no probó"],
          ]),
          why: "Si retiene líquidos, el cuadro se ordena distinto.",
        },
        alternate: {
          question: choice("m_vd_cantidad", "¿Cuántas veces hizo caca líquida desde que empezó?", [
            ["pocas", "Pocas veces"],
            ["muchas", "Muchas veces"],
          ]),
          why: "La cantidad de deposiciones discrimina menos que la tolerancia a líquidos.",
        },
        destroyer: {
          target: 1,
          candidate: VD_COMIDA,
          how: "Haber comido algo distinto sostendría la intoxicación alimentaria; si no, pierde peso frente al brote del jardín.",
        },
        est_seconds: 5,
        burden_note: "Se responde con lo que vio esta mañana.",
        note: "Brote en el jardín: el panel arranca con gastroenteritis viral como hipótesis principal.",
        contrary_evidence: "Que otros chicos tengan lo mismo no descarta que haya comido algo en mal estado.",
        red_flags_to_check: ["Que vomite todo lo que toma", "Que deje de tomar líquidos o de comer"],
      },
      {
        selector: VD_SANGRE,
        destroyer: {
          target: 1,
          how: "Sangre en la caca acercaría una causa bacteriana o alimentaria; sin sangre a la vista, la intoxicación pierde peso.",
        },
        est_seconds: 5,
        burden_note: "Pregunta directa sobre algo visible.",
        note: "Retiene líquidos de a sorbos: el panel mantiene la gastroenteritis arriba.",
        contrary_evidence: "Retener sorbos ahora no garantiza que no vuelva a vomitar.",
        red_flags_to_check: ["rf_aspecto"],
      },
      {
        selector: {
          question: choice("m_vd_pis_registro", "¿Podés anotar cada vez que haga pis durante las próximas horas y contarme?", [
            ["si", "Sí, lo anoto"],
            ["no", "No puedo"],
          ]),
          why: "Un registro de pis daría un dato preciso.",
        },
        steward: {
          question: choice("m_vd_pis", "¿Sabés más o menos cuándo hizo pis por última vez?", [
            ["hace_poco", "Hace poco"],
            ["hace_mucho", "Hace bastante"],
          ]),
          why: "Da una idea parecida y se responde ahora mismo.",
          est_seconds: 10,
          burden_note:
            "Dr. Carga: la primera candidata pedía un registro de varias horas y no sirve para orientar ahora. Preguntar por el último pis se responde en el momento, y acepta 'No sé'.",
        },
        destroyer: {
          target: 2,
          candidate: VD_DOLOR,
          how: "Un dolor en un lugar fijo es lo que más separaría un dolor abdominal a evaluar de la gastroenteritis; un dolor general lo baja mucho.",
        },
        est_seconds: 600,
        burden_note: "Un registro de varias horas no se puede responder ahora.",
        note: "Sin sangre a la vista, el panel quiere una idea de cómo viene haciendo pis.",
        contrary_evidence: "Si fue sola al baño, quien la cuida puede no saberlo con certeza.",
        red_flags_to_check: ["Que deje de tomar líquidos o de comer", "rf_aspecto"],
      },
      {
        selector: VD_DOLOR,
        destroyer: {
          target: 2,
          how: "Un dolor general o ausente baja mucho la necesidad de pensar en un dolor abdominal a evaluar; uno fijo la sube.",
        },
        est_seconds: 10,
        burden_note: "Se le puede preguntar a la nena o mirar dónde se toca.",
        note: "El dato del pis es incierto; el panel mira el dolor de panza.",
        contrary_evidence: "Un dolor general al principio puede cambiar de lugar después.",
        red_flags_to_check: ["rf_aspecto"],
        corrected: "Corregido: se agregó la opción 'No le duele' para que las opciones cubran todos los casos.",
      },
      {
        selector: VD_COMIDA,
        destroyer: {
          target: 1,
          how: "La intoxicación alimentaria es la última que compite: si no comió nada distinto, baja; si comió algo fuera de lo habitual, sube.",
        },
        est_seconds: 10,
        burden_note: "Pregunta de memoria; acepta 'No sé'.",
        note: "Dolor general: el panel mantiene la gastroenteritis arriba y revisa la comida.",
        contrary_evidence: "El brote en el jardín apoya un virus aunque haya comido algo distinto.",
        red_flags_to_check: ["Que vomite todo lo que toma"],
      },
    ],
    final_note: "El panel no tiene más preguntas que cambien la orientación.",
    studies: [
      {
        study: "Evaluación clínica del grado de hidratación",
        target: 0,
        impact: "No cambia el diagnóstico, pero define si alcanza con hidratar en casa o hace falta otra conducta.",
      },
      {
        study: "Coprocultivo (si aparece sangre en la caca)",
        target: 1,
        impact: "Identificaría una causa bacteriana; sin sangre visible, suele no hacer falta.",
      },
      {
        study: "Examen abdominal en consulta (y ecografía si el profesional lo indica)",
        target: 2,
        impact: "Una panza blanda y sin dolor localizado baja mucho esta hipótesis.",
      },
    ],
    proxies: [
      "Que retenga líquidos de a sorbos, haga pis y esté conectada se acerca a lo que evaluaría el profesional sobre la hidratación.",
      "Sangre visible en la caca o haber comido algo distinto se acerca a lo que buscaría un coprocultivo.",
      "Que el dolor se quede en un lugar fijo o empeore al moverse es lo más parecido a lo que buscaría el examen abdominal.",
    ],
  },
};

// ---------- Modelo de probabilidades (demo) ----------

/** Cada respuesta informativa concentra un poco más la masa en la hipótesis que va adelante. */
const SHARPEN_PER_ANSWER = 0.1;
/** Masa total del top 3 (el resto queda para "otras causas"): crece con la información reunida. */
const COVERAGE_START = 0.84;
const COVERAGE_PER_ANSWER = 0.04;
const COVERAGE_MAX = 0.97;

function answerKey(a: Answer): string {
  return `${a.question_id}:${a.code ?? ""}`;
}

function answerLabel(q: Question | undefined, a: Answer): string {
  if (a.unsure) return "No sé";
  if (a.code !== undefined) return q?.options.find((o) => o.code === a.code)?.label ?? a.code;
  if (a.value !== undefined) return `${a.value}${q?.unit ? ` ${q.unit}` : ""}`;
  return a.text ?? "(sin respuesta)";
}

/** Arma el "por qué" de cada hipótesis a partir de las respuestas que la movieron (datos de demo). */
function rationaleFor(i: number, pro: string[], contra: string[]): string {
  const parts = [i === 0 ? "Punto de partida: es la orientación principal del relato inicial." : "Punto de partida: posible según el relato inicial."];
  if (pro.length) parts.push(`Sube por: ${pro.join("; ")}.`);
  if (contra.length) parts.push(`Baja por: ${contra.join("; ")}.`);
  if (!pro.length && !contra.length) parts.push("Todavía ninguna respuesta la movió.");
  return parts.join(" ");
}

type Posterior = {
  /** Ordenado de mayor a menor p. */
  differential: Differential;
  /** Índices (en `labels`) en el mismo orden que `differential`. */
  order: Idx[];
};

const IDX: readonly Idx[] = [0, 1, 2];

function posterior(script: Script, state: CaseState): Posterior {
  const w: Triple<number> = [...script.base];
  const pro: Triple<string[]> = [[], [], []];
  const contra: Triple<string[]> = [[], [], []];
  let informative = 0;
  for (const a of state.answers) {
    if (a.unsure) continue;
    const f = script.factors[answerKey(a)];
    if (!f) continue;
    informative += 1;
    const q = state.asked.find((x) => x.question_id === a.question_id);
    const cite = `«${q?.text ?? a.question_id}» → ${answerLabel(q, a)}`;
    for (const i of IDX) {
      w[i] *= f[i];
      if (f[i] > 1) pro[i].push(cite);
      if (f[i] < 1) contra[i].push(cite);
    }
  }
  const gamma = 1 + SHARPEN_PER_ANSWER * informative;
  const powed = w.map((x) => x ** gamma);
  const total = powed.reduce((acc, x) => acc + x, 0);
  const coverage = Math.min(COVERAGE_MAX, COVERAGE_START + COVERAGE_PER_ANSWER * informative);
  const rows = IDX.map((i) => ({
    i,
    entry: {
      label: script.labels[i],
      // Piso de 0.01: ninguna hipótesis del top 3 queda en 0 (la suma sigue <= coverage + 0.02 < 1).
      p: Math.max(0.01, Math.floor(((powed[i] ?? 0) / total) * coverage * 100) / 100),
      rationale: rationaleFor(i, pro[i], contra[i]),
    },
  })).sort((a, b) => b.entry.p - a.entry.p);
  return { differential: rows.map((r) => r.entry), order: rows.map((r) => r.i) };
}

function summarize(state: CaseState): string {
  const age = state.profile.age_months === "unknown" ? "edad desconocida" : `${state.profile.age_months} meses`;
  const lines = state.answers.map((a) => {
    const q = state.asked.find((x) => x.question_id === a.question_id);
    return `- ${q?.text ?? a.question_id} → ${answerLabel(q, a)}`;
  });
  const flagAnswers = state.answers.filter((a) => isRedFlagId(a.question_id));
  const flagsLine =
    flagAnswers.length > 0 && flagAnswers.every((a) => a.code === "normal" && !a.unsure)
      ? "Chequeo de seguridad (aspecto, respiración, color): todo normal."
      : "Chequeo de seguridad: ver respuestas abajo.";
  const unsure = state.answers.filter((a) => a.unsure).length;
  return [
    `Demo (datos ficticios). Niño/a de ${age}.`,
    `Relato del cuidador: ${state.narrative}`,
    flagsLine,
    `Respuestas (${state.answers.length}, de ellas ${unsure} 'No sé'):`,
    ...lines,
  ].join("\n");
}

const CAREGIVER_MESSAGE =
  "Gracias por tomarte el tiempo de responder. Con lo que contaste, te sugerimos coordinar una consulta con su pediatra. Mientras tanto, si aparece alguna de las señales del chequeo inicial o notás que empeora, buscá atención médica sin esperar. (Demo experimental: no reemplaza una consulta.)";

const NO_QUESTION: Question = choice("m_sin_pregunta", "Sin preguntas pendientes", SI_NO);

/** Preguntas genéricas de reserva, por si el cierre se bloquea y el guion ya no tiene preguntas sin hacer. */
const RESERVE: readonly Candidate[] = [
  {
    question: choice("m_extra_evolucion", "Desde que empezó, ¿notás que en general está mejor, igual o peor?", [
      ["mejor", "Mejor"],
      ["igual", "Igual"],
      ["peor", "Peor"],
    ]),
    why: "La evolución general ayuda a ordenar la certeza que queda.",
  },
  {
    question: {
      question_id: "m_extra_algo_mas",
      text: "¿Hay algo más que te llame la atención y que no te hayamos preguntado?",
      answer_type: "free_text",
      options: [],
      allow_unsure: true,
      critical: false,
    },
    why: "Abre lugar a un dato que el guion no previó.",
  },
];

const pct = (x: number): string => `${Math.round(x * 100)}%`;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class MockPanelEngine implements PanelEngine {
  readonly kind = "mock";
  private readonly script: Script;

  constructor(
    readonly scenarioId: string,
    private readonly delayMs = 0,
  ) {
    const script = SCRIPTS[scenarioId];
    if (!script) throw new Error(`MockPanelEngine: no hay guion para el escenario "${scenarioId}"`);
    this.script = script;
  }

  async next(state: CaseState, ctx?: EngineContext): Promise<PanelOutput> {
    if (this.delayMs > 0) await sleep(this.delayMs);
    const roles = ctx?.roles ?? ALL_ROLES_ON;
    const askedIds = new Set(state.asked.map((q) => q.question_id));
    const stepAsked = (s: ScriptStep) =>
      [s.selector, s.steward, s.destroyer.wins ? s.destroyer.candidate : undefined].some(
        (c) => c !== undefined && askedIds.has(c.question.question_id),
      );
    const step = this.script.steps.find((s) => !stepAsked(s));
    const answeredSteps = this.script.steps.filter(stepAsked).length;
    const certainty = Math.min(0.95, 0.35 + 0.12 * answeredSteps);
    const post = posterior(this.script, state);

    if (ctx?.readout) return this.readoutOutput(state, post, step, certainty, roles);
    if (!step) return this.finalOutput(state, post, certainty, roles, askedIds, ctx?.certaintyTarget ?? DEFAULT_CERTAINTY_TARGET);

    const destroyerCand = step.destroyer.candidate ?? step.selector;
    const useDestroyer = roles.destroyer && step.destroyer.wins === true && !askedIds.has(destroyerCand.question.question_id);
    const useSteward = !useDestroyer && roles.stewardship && step.steward !== undefined;
    const chosen: Candidate = useDestroyer ? destroyerCand : useSteward && step.steward ? step.steward : step.selector;

    const pool: Candidate[] = [step.selector];
    if (step.steward) pool.push(step.steward);
    if (roles.destroyer) pool.push(destroyerCand);
    if (step.alternate) pool.push(step.alternate);
    const candidates: Candidate[] = [];
    for (const c of pool) {
      const id = c.question.question_id;
      if (candidates.some((x) => x.question.question_id === id)) continue;
      // Las candidatas que no se eligen no pueden repetir preguntas ya hechas (la primera del Selector siempre va).
      if (c !== step.selector && c !== chosen && askedIds.has(id)) continue;
      candidates.push(c);
    }
    // Si la candidata del Destructor no entró (p.ej. ya se preguntó), coincide con la inicial del Selector:
    // nunca se le atribuye la elección de otro rol (p.ej. la del Dr. Carga).
    // Si el Destructor no gana y su pregunta es la misma que la del Dr. Carga, no tiene una propuesta propia:
    // la elección queda atribuida solo a Carga.
    const destroyerOwn = useDestroyer || destroyerCand !== step.steward;
    const proposedId =
      destroyerOwn && candidates.some((c) => c.question.question_id === destroyerCand.question.question_id)
        ? destroyerCand.question.question_id
        : step.selector.question.question_id;

    return {
      hypothesis: { differential: post.differential, note: step.note },
      question_chooser: {
        candidates: candidates.slice(0, 4).map((c) => ({
          question: c.question,
          why_it_discriminates: c.why,
          proposed_by:
            c === step.selector
              ? "selector"
              : c === destroyerCand && useDestroyer
                ? "destroyer"
                : c === step.steward
                  ? "stewardship"
                  : c === destroyerCand
                    ? "destroyer"
                    : "selector",
        })),
        chosen_id: chosen.question.question_id,
        choice_reason: useDestroyer
          ? "Gana la del Destructor: separa la hipótesis que compite con la líder y puede mover más la certeza que la inicial del Selector."
          : useSteward
            ? "Gana la del Dr. Carga: aporta lo mismo que la inicial del Selector y es más fácil de responder para el cuidador."
            : "Gana la inicial del Selector: es la que mejor separa las hipótesis líderes y el cuidador la puede responder sin esfuerzo.",
      },
      hypothesis_destroyer: roles.destroyer
        ? {
            target_hypothesis: this.script.labels[step.destroyer.target],
            proposed_question_id: proposedId,
            how_it_rules_out: step.destroyer.how,
          }
        : destroyerOff(),
      studies: this.studies(roles, post, step.destroyer.target),
      challenger: roles.challenger
        ? { contrary_evidence: step.contrary_evidence, red_flags_to_check: step.red_flags_to_check.map(flagText) }
        : { contrary_evidence: ROLE_OFF, red_flags_to_check: [] },
      stewardship: roles.stewardship
        ? useSteward && step.steward
          ? { est_seconds_to_answer: step.steward.est_seconds, answerable_by_caregiver: true, burden_note: step.steward.burden_note }
          : { est_seconds_to_answer: step.est_seconds, answerable_by_caregiver: true, burden_note: step.burden_note }
        : { est_seconds_to_answer: 0, answerable_by_caregiver: true, burden_note: ROLE_OFF },
      checklist: roles.checklist && step.corrected ? { valid: true, issues: [step.corrected] } : { valid: true, issues: [] },
      decision: "ask",
      self_reported_certainty: certainty,
    };
  }

  /** Estudios para el clínico: los de las hipótesis en orden de probabilidad (máx. 3) y el signo observable que orienta la próxima pregunta. */
  private studies(roles: RoleToggles, post: Posterior, proxyFor: Idx): PanelOutput["studies"] {
    if (!roles.studies) return { suggestions: [], caregiver_proxy: ROLE_OFF };
    const suggestions = post.order
      .flatMap((i) => this.script.studies.filter((s) => s.target === i))
      .slice(0, 3)
      .map((s) => ({ study: s.study, target_hypothesis: this.script.labels[s.target], expected_impact: s.impact }));
    return { suggestions, caregiver_proxy: this.script.proxies[proxyFor] };
  }

  /**
   * Pregunta pendiente para el cierre: si la certeza no alcanza el umbral, el loop bloquea el "final" y hace esta.
   * Prefiere preguntas del guion que todavía no se hicieron y que mueven el diferencial; después, las de reserva.
   */
  private pendingQuestion(askedIds: Set<string>): Candidate | undefined {
    const fromScript = this.script.steps.flatMap((s) =>
      [s.destroyer.candidate, s.steward, s.selector, s.alternate].filter((c): c is Candidate => c !== undefined),
    );
    const unasked = (list: readonly Candidate[]) => list.filter((c) => !askedIds.has(c.question.question_id));
    const moves = (c: Candidate) => Object.keys(this.script.factors).some((k) => k.startsWith(`${c.question.question_id}:`));
    const pending = unasked(fromScript);
    return pending.find(moves) ?? pending[0] ?? unasked(RESERVE)[0];
  }

  /** Lectura para el clínico tras una emergencia determinística/manual: no pregunta, no cambia la decisión. */
  private readoutOutput(
    state: CaseState,
    post: Posterior,
    step: ScriptStep | undefined,
    certainty: number,
    roles: RoleToggles,
  ): PanelOutput {
    const positive = state.answers
      .filter((a) => isRedFlagId(a.question_id) && !a.unsure)
      .flatMap((a) => triggeredRedFlagDetails([a]))
      .map(describeTriggered);
    const next = step?.selector ?? { question: NO_QUESTION, why: "Sin preguntas pendientes." };
    const competitor = post.order[1] ?? 1;
    return {
      hypothesis: {
        differential: post.differential,
        note: "Lectura posterior a la emergencia: el diferencial es orientativo y no cambia la derivación.",
      },
      question_chooser: {
        candidates: [{ question: next.question, why_it_discriminates: `Habría sido la próxima pregunta: ${next.why}` }],
        chosen_id: next.question.question_id,
      },
      hypothesis_destroyer: roles.destroyer
        ? {
            target_hypothesis: this.script.labels[competitor],
            proposed_question_id: next.question.question_id,
            how_it_rules_out: "Con banderas rojas positivas no se sigue descartando en casa: lo resuelve la evaluación urgente.",
          }
        : destroyerOff(),
      studies: this.studies(roles, post, competitor),
      challenger: {
        contrary_evidence: "Con banderas rojas positivas no corresponde anclarse en la hipótesis líder: prima la evaluación urgente.",
        red_flags_to_check: positive,
      },
      stewardship: { est_seconds_to_answer: 0, answerable_by_caregiver: true, burden_note: "No se le hacen más preguntas al cuidador." },
      checklist: { valid: true, issues: [] },
      decision: "emergency",
      final: {
        disposition: "emergency",
        caregiver_message: "Por lo que contás, conviene buscar atención médica urgente ahora.",
        summary_for_clinician: `${positive.length ? `Banderas rojas positivas: ${positive.join("; ")}. ` : "Emergencia declarada por el cuidador. "}${summarize(state)}`,
      },
      self_reported_certainty: certainty,
    };
  }

  private finalOutput(
    state: CaseState,
    post: Posterior,
    certainty: number,
    roles: RoleToggles,
    askedIds: Set<string>,
    target: number,
  ): PanelOutput {
    const leader = post.differential[0];
    const leaderP = leader?.p ?? 0;
    const competitor = post.order[1] ?? 1;
    const pending = this.pendingQuestion(askedIds);
    const last = this.script.steps.at(-1)?.selector ?? { question: NO_QUESTION, why: "Sin preguntas pendientes." };
    const candidate = pending ?? last;
    const reached = leaderP >= target;
    const note = [
      this.script.final_note,
      leader ? `Hipótesis líder: ${leader.label} (${pct(leaderP)}; umbral ${pct(target)}).` : "",
      reached ? "" : "No llega al umbral: si el sistema bloquea el cierre, queda una pregunta pendiente.",
    ]
      .filter((s) => s !== "")
      .join(" ");
    return {
      hypothesis: { differential: post.differential, note },
      question_chooser: {
        candidates: [
          {
            question: candidate.question,
            why_it_discriminates: pending
              ? `Pregunta pendiente por si el cierre no alcanza el umbral de certeza: ${pending.why}`
              : "Sin preguntas pendientes que cambien la orientación.",
          },
        ],
        chosen_id: candidate.question.question_id,
      },
      hypothesis_destroyer: roles.destroyer
        ? {
            target_hypothesis: this.script.labels[competitor],
            proposed_question_id: candidate.question.question_id,
            how_it_rules_out: pending
              ? `Si hiciera falta seguir, esta pregunta pendiente puede bajar «${this.script.labels[competitor]}».`
              : `No quedan preguntas que puedan bajar «${this.script.labels[competitor]}» desde casa.`,
          }
        : destroyerOff(),
      studies: this.studies(roles, post, competitor),
      // Si el loop bloquea el cierre, esta salida pasa a ser un "ask": los roles apagados tienen que seguir apagados.
      challenger: roles.challenger
        ? { contrary_evidence: "Sin objeciones nuevas al cierre.", red_flags_to_check: [] }
        : { contrary_evidence: ROLE_OFF, red_flags_to_check: [] },
      stewardship: roles.stewardship
        ? { est_seconds_to_answer: 0, answerable_by_caregiver: true, burden_note: "No hay más preguntas." }
        : { est_seconds_to_answer: 0, answerable_by_caregiver: true, burden_note: ROLE_OFF },
      checklist: { valid: true, issues: [] },
      decision: "final",
      final: {
        // PLACEHOLDER de demo: la disposición real requiere revisión pediátrica.
        disposition: "see_doctor_soon",
        caregiver_message: CAREGIVER_MESSAGE,
        summary_for_clinician: summarize(state),
      },
      self_reported_certainty: certainty,
    };
  }
}

function destroyerOff(): PanelOutput["hypothesis_destroyer"] {
  return { target_hypothesis: ROLE_OFF, proposed_question_id: "", how_it_rules_out: ROLE_OFF };
}
