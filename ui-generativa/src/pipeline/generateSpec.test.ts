import { describe, expect, it, vi } from 'vitest'
import type { LLMClient, LLMResult, SpecRequest } from '../llm/types'
import { MockClient } from '../llm/mockClient'
import { getNode, TREE } from '../tree/tree'
import { generateSpec, MemoryCache, specKey } from './generateSpec'
import { buildTemplateComponents } from './template'

const node = getNode('q_unable_drink')!

/** Cliente guionado: cada llamada devuelve la siguiente respuesta (o lanza). */
function scripted(responses: Array<'valid' | 'invalid' | 'throw'>): LLMClient & { calls: SpecRequest[] } {
  const calls: SpecRequest[] = []
  return {
    id: 'scripted',
    calls,
    async generate(req): Promise<LLMResult> {
      calls.push(req)
      const r = responses[Math.min(calls.length - 1, responses.length - 1)]
      if (r === 'throw') throw new Error('red caída')
      const components = buildTemplateComponents(req.node, req.locale, req.profile)
      if (r === 'invalid') (components.find((c) => c.id === 'answer') as { options: { code: string }[] }).options.pop()
      return { output: { components } }
    },
  }
}

const base = { node, locale: 'es-AR' as const, profile: 'low' as const }

describe('pipeline de generación', () => {
  it('válida al primer intento -> generated_by=llm, 1 intento', async () => {
    const client = scripted(['valid'])
    const r = await generateSpec({ ...base, client })
    expect(r.spec.generated_by).toBe('llm')
    expect(r.attempts.map((a) => [a.source, a.ok])).toEqual([['llm', true]])
  })

  it('inválida y después válida -> reintenta pasando los errores del validador', async () => {
    const client = scripted(['invalid', 'valid'])
    const r = await generateSpec({ ...base, client })
    expect(r.spec.generated_by).toBe('llm')
    expect(r.attempts).toHaveLength(2)
    expect(client.calls[1]!.attempt).toBe(2)
    expect(client.calls[1]!.previous?.errors.map((e) => e.rule)).toContain('R2')
  })

  it('siempre inválida -> 1 + 2 reintentos y fallback a plantilla', async () => {
    const client = scripted(['invalid'])
    const r = await generateSpec({ ...base, client })
    expect(client.calls).toHaveLength(3)
    expect(r.spec.generated_by).toBe('template')
    expect(r.attempts.map((a) => a.source)).toEqual(['llm', 'llm', 'llm', 'template'])
  })

  it('error de red -> cuenta como intento y termina en plantilla', async () => {
    const client = scripted(['throw'])
    const r = await generateSpec({ ...base, client })
    expect(r.spec.generated_by).toBe('template')
    expect(r.attempts[0]!.error).toBe('red caída')
  })

  it('respeta maxRetries', async () => {
    const client = scripted(['invalid'])
    await generateSpec({ ...base, client, maxRetries: 0 })
    expect(client.calls).toHaveLength(1)
  })

  it('cache: la segunda vez no llama al LLM y marca generated_by=cache', async () => {
    const cache = new MemoryCache()
    const client = scripted(['valid'])
    await generateSpec({ ...base, client, cache })
    const r2 = await generateSpec({ ...base, client, cache })
    expect(client.calls).toHaveLength(1)
    expect(r2.spec.generated_by).toBe('cache')
  })

  it('cache: una spec cacheada inválida se descarta y se regenera', async () => {
    const cache = new MemoryCache()
    const bad = { ...(await generateSpec({ ...base, client: scripted(['valid']) })).spec, components: [] }
    await cache.set(specKey(node, 'es-AR', 'low'), bad)
    const client = scripted(['valid'])
    const r = await generateSpec({ ...base, client, cache })
    expect(r.attempts[0]).toMatchObject({ source: 'cache', ok: false })
    expect(r.spec.generated_by).toBe('llm')
  })

  it('la plantilla no se cachea', async () => {
    const cache = new MemoryCache()
    await generateSpec({ ...base, client: scripted(['invalid']), cache })
    expect(await cache.get(specKey(node, 'es-AR', 'low'))).toBeUndefined()
  })

  it('onAttempt se llama por cada intento', async () => {
    const onAttempt = vi.fn()
    await generateSpec({ ...base, client: scripted(['invalid', 'valid']), onAttempt })
    expect(onAttempt).toHaveBeenCalledTimes(2)
  })

  it('la clave de cache cambia si cambia el texto del nodo', () => {
    const edited = { ...node, i18n: { ...node.i18n, 'es-AR': { options: {}, ...node.i18n['es-AR'], text: 'Otro texto' } } }
    expect(specKey(edited, 'es-AR', 'low')).not.toBe(specKey(node, 'es-AR', 'low'))
  })
})

describe('MockClient', () => {
  it('sin fallas: todas las specs son válidas al primer intento', async () => {
    for (const n of TREE.nodes)
      for (const profile of ['low', 'standard'] as const) {
        const r = await generateSpec({ node: n, locale: 'es-AR', profile, client: new MockClient() })
        expect(r.attempts).toHaveLength(1)
        expect(r.spec.generated_by).toBe('llm')
      }
  })
  it('es determinístico', async () => {
    const a = await new MockClient().generate({ ...base, family: {} as never, attempt: 1 })
    const b = await new MockClient().generate({ ...base, family: {} as never, attempt: 1 })
    expect(a).toEqual(b)
  })
  it('faults=demo produce al menos un reintento y un fallback en el árbol de demo', async () => {
    const results = []
    for (const n of TREE.nodes)
      for (const profile of ['low', 'standard'] as const)
        results.push(await generateSpec({ node: n, locale: 'es-AR', profile, client: new MockClient('demo') }))
    expect(results.some((r) => r.spec.generated_by === 'llm' && r.attempts.length > 1)).toBe(true)
    expect(results.some((r) => r.spec.generated_by === 'template')).toBe(true)
  })
})
