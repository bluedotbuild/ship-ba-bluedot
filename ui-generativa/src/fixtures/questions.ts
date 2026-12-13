/**
 * Fixtures del renderer universal (V2): nodos que cubren los casos difíciles de layout.
 *
 * ⚠️ CONTENIDO DE DEMO, NO GUÍA CLÍNICA. Los textos solo prueban la UI.
 */
import { type Locale, type QuestionNode, QuestionNodeSchema } from '../contract/node'

export type Fixture = { id: string; title: string; locale: Locale; node: QuestionNode }

type Opt = [code: string, label: string]

function node(
  id: string,
  locale: Locale,
  text: string,
  answer_type: QuestionNode['answer_type'],
  opts: Opt[],
  extra: Partial<Omit<QuestionNode, 'i18n'>> & { unsure_label?: string } = {},
): QuestionNode {
  const { unsure_label, ...rest } = extra
  return QuestionNodeSchema.parse({
    node_id: id,
    protocol_ref: `DEMO.v2.${id}`,
    canonical_text: text,
    i18n: {
      [locale]: {
        text,
        options: Object.fromEntries(opts),
        ...(unsure_label ? { unsure_label } : {}),
      },
    },
    answer_type,
    options: opts.map(([code]) => ({ code })),
    allow_unsure: false,
    critical: false,
    respondent: 'caregiver',
    child_age_months: 24,
    help: {},
    ...rest,
  })
}

const LONG_TEXT =
  'Queremos entender bien cómo estuvo desde que empezó a sentirse mal. Pensá en las últimas horas: si estuvo más dormido de lo habitual, ' +
  'si le costó despertarse, si estuvo más irritable, si lloró de una forma distinta a la de siempre o si notaste algo que te llamó la atención ' +
  'en cómo se mueve, cómo mira o cómo responde cuando le hablás. No hace falta que estés seguro: contestá lo que te parezca más cercano a lo que viste. ' +
  '¿Cómo describirías cómo estuvo en general durante ese tiempo?'

const f = (id: string, title: string, n: QuestionNode): Fixture => ({ id, title, locale: Object.keys(n.i18n)[0] as Locale, node: n })

export const FIXTURES: readonly Fixture[] = [
  f('fx01_yesno', 'Sí / No', node('fx01_yesno', 'es-AR', '¿Tuvo fiebre desde ayer?', 'single_choice', [['yes', 'Sí'], ['no', 'No']])),
  f(
    'fx02_three_unsure',
    '3 opciones + No sé',
    node('fx02_three_unsure', 'es-AR', '¿Vomitó hoy?', 'single_choice', [['once', 'Sí, una vez'], ['many', 'Sí, varias veces'], ['no', 'No']], {
      allow_unsure: true,
      help: { rephrase_seed: 'si devolvió la comida o la leche hoy' },
    }),
  ),
  f(
    'fx03_eight',
    '8 opciones',
    node('fx03_eight', 'es-AR', '¿Qué es lo que más te preocupa ahora?', 'single_choice', [
      ['fever', 'Fiebre'],
      ['vomit', 'Vómitos'],
      ['cough', 'Tos'],
      ['breathing', 'Le cuesta respirar'],
      ['diarrhea', 'Diarrea'],
      ['pain', 'Dolor'],
      ['rash', 'Manchas en la piel'],
      ['bump', 'Se dio un golpe'],
    ]),
  ),
  f(
    'fx04_twelve_long',
    '12 opciones con etiquetas largas',
    node(
      'fx04_twelve_long',
      'es-AR',
      '¿Dónde parece que le duele?',
      'single_choice',
      [
        ['head', 'En la cabeza, en la frente o atrás, cerca de la nuca'],
        ['ear', 'En uno o en los dos oídos, o se toca mucho las orejas'],
        ['throat', 'En la garganta, o le molesta tragar la comida o la saliva'],
        ['chest', 'En el pecho, adelante, cuando respira o cuando tose'],
        ['belly_up', 'En la panza, arriba del ombligo, cerca de las costillas'],
        ['belly_low', 'En la panza, alrededor del ombligo o más abajo'],
        ['back', 'En la espalda o en la cintura, de un lado o de los dos'],
        ['pee', 'Cuando hace pis, o llora o se queja al hacer pis'],
        ['arm', 'En un brazo, una mano, un hombro o un codo, después de usarlo'],
        ['leg', 'En una pierna, una rodilla, un tobillo o un pie, al caminar o pararse'],
        ['skin', 'En la piel, en una zona colorada, hinchada o caliente al tocarla'],
        ['everywhere', 'En todo el cuerpo, o no sabe decir dónde le duele exactamente'],
      ],
      { allow_unsure: true },
    ),
  ),
  f(
    'fx05_long_text',
    'Texto de 400+ caracteres',
    node('fx05_long_text', 'es-AR', LONG_TEXT, 'single_choice', [['usual', 'Como siempre'], ['somewhat', 'Un poco distinto'], ['very', 'Muy distinto']], {
      allow_unsure: true,
    }),
  ),
  f(
    'fx06_number_unit',
    'Numérica con unidad',
    node('fx06_number_unit', 'es-AR', '¿Cuánta temperatura le marcó el termómetro?', 'number', [], {
      allow_unsure: true,
      answer_config: { unit: 'celsius', decimals: 1, min: 30, max: 45, step: 0.1 },
    }),
  ),
  f('fx07_number_nounit', 'Numérica sin unidad', node('fx07_number_nounit', 'es-AR', '¿Cuántas veces hizo caca hoy?', 'number', [], { allow_unsure: true, answer_config: { min: 0, max: 50, step: 1 } })),
  f(
    'fx08_scale',
    'Escala 0 a 10',
    node(
      'fx08_scale',
      'es-AR',
      'Del 0 al 10, ¿cuánto te duele?',
      'scale',
      Array.from({ length: 11 }, (_, i): Opt => [`s${i}`, String(i)]),
      { allow_unsure: true, respondent: 'child', child_age_months: 84 },
    ),
  ),
  f(
    'fx09_count_timer',
    'Conteo con tiempo',
    node('fx09_count_timer', 'es-AR', 'Tocá «Empezar a contar» y después tocá el botón cada vez que el pecho sube.', 'count_timer', [], {
      critical: true,
      allow_unsure: true,
      answer_config: { duration_s: 30 },
    }),
  ),
  f(
    'fx10_free_text',
    'Texto libre',
    node('fx10_free_text', 'es-AR', 'Contame con tus palabras qué pasó.', 'free_text', [], { allow_unsure: true, unsure_label: 'No sé / saltear' }),
  ),
  f('fx11_english', 'En inglés', node('fx11_english', 'en', 'Has your child had diarrhea today?', 'single_choice', [['yes', 'Yes'], ['no', 'No']], { allow_unsure: true })),
  f(
    'fx12_arabic',
    'En árabe (RTL)',
    node('fx12_arabic', 'ar', 'هل يشرب الطفل السوائل بشكل طبيعي؟', 'single_choice', [['drink', 'نعم'], ['less', 'أقل من المعتاد'], ['no', 'لا']], {
      allow_unsure: true,
    }),
  ),
  f(
    'fx13_age',
    'Edad (AgeInput)',
    node('fx13_age', 'es-AR', '¿Qué edad tiene? Si tiene menos de 1 mes, poné los días.', 'number', [], {
      allow_unsure: true,
      answer_config: { age_mode: 'years_months_or_days' },
    }),
  ),
  f(
    'fx14_critical',
    'Crítica',
    node('fx14_critical', 'es-AR', '¿Le cuesta respirar en este momento?', 'single_choice', [['yes', 'Sí'], ['no', 'No']], {
      allow_unsure: true,
      critical: true,
    }),
  ),
]

export const getFixture = (id: string) => FIXTURES.find((x) => x.id === id)
