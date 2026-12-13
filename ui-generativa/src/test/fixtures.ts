import type { QuestionNode } from '../contract/node'
import { QuestionNodeSchema } from '../contract/node'

/** Nodo mínimo de prueba; cada test pisa lo que necesita. */
export function makeNode(overrides: Partial<QuestionNode> = {}): QuestionNode {
  return QuestionNodeSchema.parse({
    node_id: 'n_test',
    protocol_ref: 'TEST.x',
    canonical_text: 'Test question?',
    i18n: {
      'es-AR': { text: '¿Pregunta de prueba?', options: { yes: 'Sí', no: 'No', maybe: 'Tal vez' } },
      en: { text: 'Test question?', options: { yes: 'Yes', no: 'No', maybe: 'Maybe' } },
    },
    answer_type: 'single_choice',
    options: [{ code: 'yes' }, { code: 'no' }],
    allow_unsure: true,
    critical: false,
    respondent: 'caregiver',
    child_age_months: 24,
    help: { rephrase_seed: 'semilla' },
    ...overrides,
  })
}
