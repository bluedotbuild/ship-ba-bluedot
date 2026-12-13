import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { toUIMessageStream } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { describe, expect, it } from 'vitest'
import type { ComponentSpec } from '../../src/catalog/components'
import { buildTemplateComponents } from '../../src/pipeline/template'
import { getNode, TREE } from '../../src/tree/tree'
import { validateSpec } from '../../src/validator/validate'
import { mockReplyModel, mockTurnModel, type TurnModel } from '../llm/turnModels'
import { runDoubt } from './doubt'
import { runTurn } from './turn'

const node = getNode('q_unable_drink')!
const base = { node, locale: 'es-AR' as const, profile: 'low' as const, first: false }
const USAGE = { inputTokens: { total: 0, noCache: 0, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 0, text: 0, reasoning: undefined } }

function collect() {
  const connector: Array<[string, string]> = []
  const components: ComponentSpec[] = []
  return { connector, components, emit: { connector: (t: string, s: string) => connector.push([t, s]), component: (c: ComponentSpec) => components.push(c) } }
}

const mockModel = (faults = false): TurnModel => ({
  id: faults ? 'mock:faults' : 'mock',
  create: (ctx) => ({ model: mockTurnModel(ctx, faults, 0), nativeTools: true }),
  createPlain: (ctx) => mockReplyModel(ctx, 0),
})

/** Modelo guionado: cada paso devuelve las partes que se le pasan. */
function scripted(steps: Array<Array<LanguageModelV4StreamPart>>): TurnModel {
  let i = 0
  const lm = new MockLanguageModelV4({
    doStream: async () => {
      const parts = steps[Math.min(i++, steps.length - 1)]!
      return {
        stream: new ReadableStream({
          start(c) {
            c.enqueue({ type: 'stream-start', warnings: [] })
            parts.forEach((p) => c.enqueue(p))
            c.enqueue({ type: 'finish', finishReason: { unified: 'tool-calls', raw: undefined }, usage: USAGE })
            c.close()
          },
        }),
      }
    },
  })
  return { id: 'scripted', create: () => ({ model: lm, nativeTools: true }), createPlain: () => lm }
}
const text = (t: string): LanguageModelV4StreamPart[] => [
  { type: 'text-start', id: 'a' },
  ...t.split(' ').map((w) => ({ type: 'text-delta', id: 'a', delta: `${w} ` }) as LanguageModelV4StreamPart),
  { type: 'text-end', id: 'a' },
]
let n = 0
const show = (component: unknown): LanguageModelV4StreamPart => ({ type: 'tool-call', toolCallId: `c${n++}`, toolName: 'show_component', input: JSON.stringify({ component }) })
const finish = (): LanguageModelV4StreamPart => ({ type: 'tool-call', toolCallId: `c${n++}`, toolName: 'finish_screen', input: '{}' })

describe('turno conversacional (render en vivo)', () => {
  it('mock: conector en streaming, componentes uno por uno y pantalla válida', async () => {
    const c = collect()
    const r = await runTurn({ ...base, model: mockModel(), emit: c.emit })
    expect(r.spec.generated_by).toBe('llm')
    expect(c.connector.filter(([, s]) => s === 'streaming').length).toBeGreaterThan(1)
    expect(c.connector.at(-1)?.[1]).toBe('done')
    expect(c.components.map((x) => x.id)).toEqual(r.spec.components.map((x) => x.id))
  })

  it('mock:faults: el validador rechaza un componente en vivo y el modelo lo corrige en el mismo turno', async () => {
    // Buscamos un caso donde el mock inyecta la falla.
    for (const nd of TREE.nodes) {
      const c = collect()
      const r = await runTurn({ ...base, node: nd, model: mockModel(true), emit: c.emit })
      if (r.attempts.some((a) => a.kind === 'component' && !a.ok)) {
        expect(r.spec.generated_by).toBe('llm')
        expect(r.attempts.find((a) => !a.ok)?.errors?.map((e) => e.rule)).toContain('R2')
        return
      }
    }
    throw new Error('ningún nodo con falla inyectada')
  })

  it('un componente inválido NUNCA se emite', async () => {
    const comps = buildTemplateComponents(node, 'es-AR', 'low')
    const bad = { ...comps[1], text: 'Otro texto inventado' }
    const c = collect()
    await runTurn({ ...base, model: scripted([[...text('Gracias.'), show(bad)], []]), emit: c.emit })
    expect(c.components.some((x) => (x as { text?: string }).text === 'Otro texto inventado')).toBe(false)
  })

  it('conector con término bloqueado: se corta en vivo y se reemplaza por texto aprobado', async () => {
    const c = collect()
    const r = await runTurn({ ...base, model: scripted([[...text('Gracias. No te preocupes, no es nada grave.')], []]), emit: c.emit })
    expect(c.connector.at(-1)?.[1]).toBe('replaced')
    expect(c.connector.some(([t]) => /grave|preocup/.test(t))).toBe(false)
    expect(r.connector).toBe('Gracias. Sigamos.')
  })

  it('conector con pregunta propia: se reemplaza', async () => {
    const c = collect()
    await runTurn({ ...base, model: scripted([[...text('¿Cómo estás hoy?')], []]), emit: c.emit })
    expect(c.connector.at(-1)?.[1]).toBe('replaced')
  })

  it('sin finish_screen -> plantilla (spec válida igual)', async () => {
    const comps = buildTemplateComponents(node, 'es-AR', 'low')
    const c = collect()
    const r = await runTurn({ ...base, model: scripted([[...text('Bien.'), ...comps.map(show)], []]), emit: c.emit })
    expect(r.spec.generated_by).toBe('template')
    expect(validateSpec(r.spec, { node, locale: 'es-AR', profile: 'low' }).ok).toBe(true)
  })

  it('error del proveedor -> plantilla', async () => {
    const broken: TurnModel = {
      id: 'broken',
      create: () => ({ model: new MockLanguageModelV4({ doStream: async () => { throw new Error('red caída') } }), nativeTools: true }),
      createPlain: () => new MockLanguageModelV4(),
    }
    const r = await runTurn({ ...base, model: broken, emit: collect().emit })
    expect(r.spec.generated_by).toBe('template')
    expect(r.attempts.some((a) => a.kind === 'provider')).toBe(true)
  })

  it('presupuesto de errores agotado -> corta y va a plantilla', async () => {
    const bad = { type: 'Iframe', id: 'x' }
    const r = await runTurn({ ...base, model: scripted([[show(bad), show(bad), show(bad), show(bad), show(bad)]]), emit: collect().emit })
    expect(r.spec.generated_by).toBe('template')
  })

  it('pantalla completa con finish_screen -> llm', async () => {
    const comps = buildTemplateComponents(node, 'es-AR', 'low')
    const r = await runTurn({ ...base, model: scripted([[...text('Gracias.'), ...comps.map(show)], [finish()], []]), emit: collect().emit })
    expect(r.spec.generated_by).toBe('llm')
  })
})

describe('dudas', () => {
  it('mock: reformula con la semilla', async () => {
    const out: string[] = []
    const r = await runDoubt({ node, locale: 'es-AR', profile: 'low', doubt: 'no entiendo', model: mockModel(), emit: (t) => out.push(t) })
    expect(r.replaced).toBe(false)
    expect(r.text).toContain('tomar agua')
  })
  it('respuesta con consejo clínico -> se reemplaza por la pregunta', async () => {
    const m = scripted([[...text('Dale paracetamol y andá a la guardia.')]])
    const r = await runDoubt({ node, locale: 'es-AR', profile: 'low', doubt: '¿qué hago?', model: m, emit: () => {} })
    expect(r.replaced).toBe(true)
    expect(r.text).toBe(node.i18n['es-AR']?.text)
  })
})

describe('patrón Generative UI (toUIMessageStream)', () => {
  async function uiChunks(model: TurnModel) {
    const chunks: Array<{ type: string; toolName?: string }> = []
    await runTurn({
      ...base,
      model,
      emit: collect().emit,
      forward: async (stream) => {
        const ui = toUIMessageStream({ stream, sendStart: false, sendFinish: false })
        for await (const c of ui as unknown as AsyncIterable<{ type: string; toolName?: string }>) chunks.push(c)
      },
    })
    return chunks
  }

  it('mock: partes de herramienta canónicas, sin texto crudo ni input parcial', async () => {
    const chunks = await uiChunks(mockModel())
    const types = new Set(chunks.map((c) => c.type))
    expect(types.has('tool-output-available')).toBe(true)
    expect(chunks.filter((c) => c.type === 'tool-input-available').every((c) => c.toolName === 'show_component' || c.toolName === 'finish_screen')).toBe(true)
    expect(types.has('text-delta')).toBe(false)
    expect(types.has('tool-input-delta')).toBe(false)
  })

  it('Claude Code (MCP): renombra mcp__screen__show_component a show_component', async () => {
    const comps = buildTemplateComponents(node, 'es-AR', 'low')
    const mcp = (name: string, input: unknown, output: unknown): LanguageModelV4StreamPart[] => {
      const id = `m${n++}`
      return [
        { type: 'tool-call', toolCallId: id, toolName: `mcp__screen__${name}`, input: JSON.stringify(input), providerExecuted: true, dynamic: true },
        { type: 'tool-result', toolCallId: id, toolName: `mcp__screen__${name}`, result: output, providerExecuted: true, dynamic: true } as unknown as LanguageModelV4StreamPart,
      ]
    }
    const model = scripted([[...mcp('show_component', { component: comps[1] }, { ok: true, component: comps[1] })]])
    const chunks = await uiChunks({ ...model, create: (ctx) => ({ ...model.create(ctx), nativeTools: false }) })
    const names = chunks.filter((c) => c.toolName).map((c) => c.toolName)
    expect(names.length).toBeGreaterThan(0)
    expect(names.every((x) => x === 'show_component')).toBe(true)
  })
})
