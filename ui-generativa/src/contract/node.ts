/**
 * Contrato de ENTRADA: el nodo de pregunta que entrega el árbol clínico (otro equipo).
 *
 * No cambiar sin acordarlo. Extensiones acordadas (todas opcionales, compatibles):
 *  - `answer_config`: parámetros clínicos de number/count_timer (rangos, duración),
 *    unidad y decimales de una medición, y códigos excluyentes de multi_choice.
 *  - answer_type `multi_choice` ("marcá todo lo que pase") y `body_location` (dónde).
 *  - answer_type `observation_scale`: escala observacional de varios ítems (p. ej. FLACC).
 *    Los ítems van en `answer_config.items`; el título de cada ítem va en i18n.options
 *    con la clave `item_id`. La UI devuelve un código por ítem y NO suma ni interpreta.
 *  - Respuesta con `codes` para multi_choice.
 * La UI nunca inventa estos parámetros: si faltan, usa los defaults de forma de abajo.
 */
import { z } from 'zod'

export const LOCALES = ['es-AR', 'en'] as const
export const LocaleSchema = z.enum(LOCALES)
export type Locale = z.infer<typeof LocaleSchema>

export const LiteracyProfileSchema = z.enum(['low', 'standard'])
export type LiteracyProfile = z.infer<typeof LiteracyProfileSchema>

export const AnswerTypeSchema = z.enum([
  'single_choice',
  'number',
  'scale',
  'count_timer',
  'multi_choice',
  'body_location',
  'observation_scale',
])
export type AnswerType = z.infer<typeof AnswerTypeSchema>

export const RespondentSchema = z.enum(['caregiver', 'child', 'health_worker'])
export type Respondent = z.infer<typeof RespondentSchema>

/** Código reservado que agrega la UI cuando allow_unsure=true. No es un código clínico del nodo. */
export const UNSURE_CODE = 'unsure' as const

const I18nEntrySchema = z.object({
  text: z.string().min(1),
  options: z.record(z.string(), z.string()),
})

export const AnswerConfigSchema = z.object({
  /** count_timer: duración fija del conteo en segundos. */
  duration_s: z.number().int().positive().optional(),
  /** number: rango y paso permitidos. */
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().positive().optional(),
  /** number: unidad de la medición. Define la presentación (celsius -> termómetro). */
  unit: z.enum(['celsius', 'days', 'times', 'kg', 'months']).optional(),
  /** number: decimales permitidos (temperatura: 1). */
  decimals: z.union([z.literal(0), z.literal(1)]).optional(),
  /** multi_choice: códigos que no se combinan con otros (p. ej. "none" = nada de esto). */
  exclusive_codes: z.array(z.string()).optional(),
  /** observation_scale: ítems en orden, cada uno con sus códigos (uno se elige por ítem). */
  items: z.array(z.object({ item_id: z.string().min(1), codes: z.array(z.string().min(1)).min(2) })).optional(),
})
export type MeasureUnit = NonNullable<z.infer<typeof AnswerConfigSchema>['unit']>
/** Defaults de FORMA (no clínicos) para number cuando el árbol no manda rango. */
export const NUMBER_DEFAULTS = { min: 0, max: 999, step: 1 } as const
export type AnswerConfig = z.infer<typeof AnswerConfigSchema>

export const QuestionNodeSchema = z
  .object({
    node_id: z.string().min(1),
    protocol_ref: z.string(),
    canonical_text: z.string(),
    i18n: z.record(LocaleSchema, I18nEntrySchema),
    answer_type: AnswerTypeSchema,
    options: z.array(z.object({ code: z.string().min(1) })),
    allow_unsure: z.boolean().default(true),
    critical: z.boolean(),
    respondent: RespondentSchema,
    child_age_months: z.number().int().nonnegative(),
    help: z.object({ rephrase_seed: z.string().optional() }),
    answer_config: AnswerConfigSchema.optional(),
  })
  .superRefine((node, ctx) => {
    if (node.answer_type === 'count_timer' && !node.answer_config?.duration_s) {
      ctx.addIssue({ code: 'custom', message: 'count_timer requiere answer_config.duration_s (lo define el árbol, no la UI)' })
    }
    if (node.answer_type === 'observation_scale') {
      const items = node.answer_config?.items ?? []
      if (items.length === 0) ctx.addIssue({ code: 'custom', message: 'observation_scale requiere answer_config.items' })
      const all = items.flatMap((i) => i.codes)
      const opts = node.options.map((o) => o.code)
      if (all.length !== new Set(all).size || all.length !== opts.length || all.some((c) => !opts.includes(c)))
        ctx.addIssue({ code: 'custom', message: 'observation_scale: cada código de options va en exactamente un ítem' })
      for (const [locale, entry] of Object.entries(node.i18n))
        for (const { item_id } of items)
          if (!entry?.options[item_id]) ctx.addIssue({ code: 'custom', message: `i18n.${locale} no tiene título para el ítem "${item_id}"` })
    }
    const choiceTypes = ['single_choice', 'scale', 'multi_choice', 'body_location', 'observation_scale']
    if (choiceTypes.includes(node.answer_type) && node.options.length < 2) {
      ctx.addIssue({ code: 'custom', message: `${node.answer_type} requiere al menos 2 opciones` })
    }
    if (node.options.some((o) => o.code === UNSURE_CODE)) {
      ctx.addIssue({ code: 'custom', message: `"${UNSURE_CODE}" es un código reservado de la UI` })
    }
    for (const [locale, entry] of Object.entries(node.i18n)) {
      for (const { code } of node.options) {
        if (!entry?.options[code]) {
          ctx.addIssue({ code: 'custom', message: `i18n.${locale} no tiene etiqueta para "${code}"` })
        }
      }
    }
  })
export type QuestionNode = z.infer<typeof QuestionNodeSchema>

/** Respuesta que la app devuelve al árbol. */
export const AnswerSchema = z.object({
  node_id: z.string(),
  /** Código clínico del nodo, "unsure", o el número como string para number/count_timer.
   *  En multi_choice: los códigos elegidos unidos por coma (compatibilidad); ver `codes`. */
  code: z.string(),
  /** Solo multi_choice: los códigos elegidos. */
  codes: z.array(z.string()).optional(),
  input_modality: z.enum(['tap', 'voice', 'timer']),
  answered_at: z.string(),
})
export type Answer = z.infer<typeof AnswerSchema>
