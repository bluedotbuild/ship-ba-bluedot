/**
 * Carga onboarding.json y arma un QuestionNode por pregunta, para renderizarlas con el
 * mismo catálogo, plantilla y validador que el resto. El JSON se valida al cargar.
 */
import { z } from 'zod'
import { type QuestionNode, QuestionNodeSchema } from '../contract/node'
import raw from './onboarding.json'

const EntrySchema = z.object({
  id: z.string(),
  type: z.enum(['single_choice', 'number', 'free_text']),
  text: z.string().min(1),
  /** Etiqueta de "no sé" (activa allow_unsure). */
  unsure: z.string().optional(),
  options: z.array(z.tuple([z.string(), z.string()])).optional(),
  show_if: z.string().optional(),
  answer_config: z.record(z.string(), z.unknown()).optional(),
})

const OnboardingSchema = z.object({ locale: z.literal('es-AR'), welcome: z.string(), nodes: z.array(EntrySchema).min(1) })

export type OnboardingNode = { node: QuestionNode; show_if?: string }

const parsed = OnboardingSchema.parse(raw)

export const ONBOARDING_LOCALE = parsed.locale
export const WELCOME_TEXT = parsed.welcome

export const ONBOARDING: readonly OnboardingNode[] = parsed.nodes.map((e) => ({
  ...(e.show_if ? { show_if: e.show_if } : {}),
  node: QuestionNodeSchema.parse({
    node_id: e.id,
    protocol_ref: `ONBOARDING.${e.id}`,
    canonical_text: e.text,
    i18n: {
      'es-AR': {
        text: e.text,
        options: Object.fromEntries(e.options ?? []),
        ...(e.unsure ? { unsure_label: e.unsure } : {}),
      },
    },
    answer_type: e.type,
    options: (e.options ?? []).map(([code]) => ({ code })),
    allow_unsure: e.unsure !== undefined,
    critical: false,
    respondent: 'caregiver',
    child_age_months: 0,
    help: {},
    ...(e.answer_config ? { answer_config: e.answer_config } : {}),
  }),
}))
