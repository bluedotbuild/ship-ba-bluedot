/**
 * Contrato de SALIDA de la capa de UI (UISpec) y el schema que se le pide al LLM.
 *
 * El LLM solo emite `{ components }`. node_id, locale, literacy_profile y generated_by
 * los completa el pipeline: no hay razón para que el modelo pueda equivocarse en eso.
 */
import { z } from 'zod'
import { LiteracyProfileSchema, LocaleSchema } from '../contract/node'
import { ComponentSpecSchema } from './components'

export const UISpecSchema = z
  .object({
    node_id: z.string(),
    locale: LocaleSchema,
    literacy_profile: LiteracyProfileSchema,
    components: z.array(ComponentSpecSchema),
    generated_by: z.enum(['llm', 'template', 'cache']),
  })
  .strict()
export type UISpec = z.infer<typeof UISpecSchema>
export type GeneratedBy = UISpec['generated_by']

export const LLMOutputSchema = z
  .object({
    components: z
      .array(ComponentSpecSchema)
      .describe('Componentes de la pantalla, en el orden en que se muestran.'),
  })
  .strict()
export type LLMOutput = z.infer<typeof LLMOutputSchema>

/**
 * JSON schema derivado del catálogo, para salida estructurada.
 * Se normaliza al subconjunto que aceptan los proveedores (oneOf -> anyOf, sin
 * keywords de rango/longitud). Las restricciones quitadas las aplica el validador.
 */
export function llmJsonSchema(): Record<string, unknown> {
  const raw = z.toJSONSchema(LLMOutputSchema, { target: 'draft-2020-12' }) as Record<string, unknown>
  return normalize(raw) as Record<string, unknown>
}

const DROP_KEYS = new Set([
  '$schema',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minLength',
  'maxLength',
  'pattern',
  'format',
  'multipleOf',
])

function normalize(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(normalize)
  if (node === null || typeof node !== 'object') return node
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(node)) {
    if (DROP_KEYS.has(key)) continue
    out[key === 'oneOf' ? 'anyOf' : key] = normalize(value)
  }
  return out
}
