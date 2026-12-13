/**
 * Pipeline: cache -> LLM -> validar -> (hasta 2 reintentos con los errores) -> plantilla.
 *
 * Garantía: lo que devuelve SIEMPRE pasó el validador. Si la plantilla no pasara
 * (bug nuestro, no del LLM) se lanza un error en vez de devolver algo inválido.
 * Cada intento queda registrado en `attempts` (y el server lo escribe en logs/).
 */
import type { UISpec } from '../catalog/spec'
import type { LiteracyProfile, Locale, QuestionNode } from '../contract/node'
import { shortHash } from '../llm/hash'
import type { LLMClient } from '../llm/types'
import { selectComponentFamily } from '../rules/selectComponentFamily'
import { type ValidationError, validateSpec } from '../validator/validate'
import { buildTemplateSpec } from './template'

export const MAX_RETRIES = 2

export type Attempt = {
  n: number
  source: 'cache' | 'llm' | 'template'
  ok: boolean
  latency_ms: number
  client_id?: string
  errors?: ValidationError[]
  /** Error de red/proveedor (no de validación). */
  error?: string
  usage?: { inputTokens?: number; outputTokens?: number }
}

export type GenerateResult = { key: string; spec: UISpec; attempts: Attempt[]; latency_ms: number }

export interface SpecCache {
  get(key: string): Promise<UISpec | undefined>
  set(key: string, spec: UISpec): Promise<void>
}

export class MemoryCache implements SpecCache {
  private readonly map = new Map<string, UISpec>()
  async get(key: string) {
    return this.map.get(key)
  }
  async set(key: string, spec: UISpec) {
    this.map.set(key, spec)
  }
}

/**
 * Clave de cache: nodo + locale + perfil + familia elegida + hash del contenido del nodo.
 * Si el árbol cambia un texto o un código, la clave cambia y no se reusa una spec vieja.
 */
export function specKey(node: QuestionNode, locale: Locale, profile: LiteracyProfile): string {
  const family = selectComponentFamily(node, profile)
  const content = JSON.stringify([node.i18n[locale], node.options, node.allow_unsure, node.critical, node.answer_config, node.help])
  return `${node.node_id}.${locale}.${profile}.${family.answer_component}.${shortHash(content)}`
}

export type GenerateOptions = {
  node: QuestionNode
  locale: Locale
  profile: LiteracyProfile
  client: LLMClient
  cache?: SpecCache
  maxRetries?: number
  /** Para ir mostrando el progreso (streaming al chat, logs). */
  onAttempt?: (a: Attempt) => void
  now?: () => number
}

export async function generateSpec(opts: GenerateOptions): Promise<GenerateResult> {
  const { node, locale, profile, client, cache, maxRetries = MAX_RETRIES, onAttempt } = opts
  const now = opts.now ?? (() => performance.now())
  const t0 = now()
  const ctx = { node, locale, profile }
  const key = specKey(node, locale, profile)
  const attempts: Attempt[] = []
  const record = (a: Attempt) => {
    attempts.push(a)
    onAttempt?.(a)
  }
  const done = (spec: UISpec): GenerateResult => ({ key, spec, attempts, latency_ms: Math.round(now() - t0) })

  // 1) Cache. Se revalida: una spec cacheada con un validador viejo no pasa de largo.
  if (cache) {
    const t = now()
    const cached = await cache.get(key)
    if (cached) {
      const r = validateSpec({ ...cached, generated_by: 'cache' }, ctx)
      record({ n: 0, source: 'cache', ok: r.ok, latency_ms: Math.round(now() - t), errors: r.ok ? undefined : r.errors })
      if (r.ok) return done(r.spec)
    }
  }

  // 2) LLM + validación, con hasta `maxRetries` reintentos pasando los errores.
  const family = selectComponentFamily(node, profile)
  let previous: { output: unknown; errors: ValidationError[] } | undefined
  for (let n = 1; n <= maxRetries + 1; n++) {
    const t = now()
    try {
      const { output, usage } = await client.generate({ node, locale, profile, family, attempt: n, previous })
      const candidate = {
        node_id: node.node_id,
        locale,
        literacy_profile: profile,
        components: (output as { components?: unknown })?.components,
        generated_by: 'llm',
      }
      const r = validateSpec(candidate, ctx)
      record({
        n,
        source: 'llm',
        ok: r.ok,
        latency_ms: Math.round(now() - t),
        client_id: client.id,
        usage,
        errors: r.ok ? undefined : r.errors,
      })
      if (r.ok) {
        await cache?.set(key, r.spec)
        return done(r.spec)
      }
      previous = { output, errors: r.errors }
    } catch (e) {
      // Error de red / proveedor / JSON roto: cuenta como intento fallido.
      const message = e instanceof Error ? e.message : String(e)
      record({ n, source: 'llm', ok: false, latency_ms: Math.round(now() - t), client_id: client.id, error: message })
      previous = { output: null, errors: [{ rule: 'SCHEMA', path: '', message: `La respuesta no se pudo leer: ${message.slice(0, 300)}` }] }
    }
  }

  // 3) Plantilla determinística. No se cachea: la próxima vez se vuelve a probar el LLM.
  const t = now()
  const template = buildTemplateSpec(node, locale, profile)
  const r = validateSpec(template, ctx)
  record({ n: maxRetries + 2, source: 'template', ok: r.ok, latency_ms: Math.round(now() - t), errors: r.ok ? undefined : r.errors })
  if (!r.ok) throw new Error(`BUG: la plantilla no pasa el validador para ${key}: ${JSON.stringify(r.errors)}`)
  return done(r.spec)
}
