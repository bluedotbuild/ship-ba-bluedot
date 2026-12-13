import { MockLanguageModelV4 } from 'ai/test'
import { describe, expect, it } from 'vitest'
import { buildTemplateComponents } from '../../src/pipeline/template'
import { generateSpec } from '../../src/pipeline/generateSpec'
import { getNode } from '../../src/tree/tree'
import { AiSdkClient } from './aiSdkClient'

const node = getNode('q_fever')!

function modelReturning(texts: string[]) {
  let i = 0
  const prompts: unknown[] = []
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      prompts.push(options)
      const text = texts[Math.min(i++, texts.length - 1)]!
      return {
        content: [{ type: 'text', text }],
        finishReason: { unified: 'stop', raw: undefined },
        usage: {
          inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 20, text: 20, reasoning: undefined },
        },
        warnings: [],
      }
    },
  })
  return { model, prompts }
}

describe('AiSdkClient (AI SDK 7 con modelo mock)', () => {
  it('pide salida JSON con el schema del catálogo y devuelve el objeto', async () => {
    const components = buildTemplateComponents(node, 'en', 'standard')
    const { model, prompts } = modelReturning([JSON.stringify({ components })])
    const r = await generateSpec({ node, locale: 'en', profile: 'standard', client: new AiSdkClient('test:model', () => model) })
    expect(r.spec.generated_by).toBe('llm')
    const call = prompts[0] as { responseFormat?: { type: string; schema?: unknown }; temperature?: number }
    expect(call.responseFormat?.type).toBe('json')
    expect(call.responseFormat?.schema).toBeTruthy()
    expect(call.temperature).toBe(0)
  })

  it('no manda temperature a los Claude actuales', async () => {
    const components = buildTemplateComponents(node, 'en', 'standard')
    const { model, prompts } = modelReturning([JSON.stringify({ components })])
    await generateSpec({ node, locale: 'en', profile: 'standard', client: new AiSdkClient('anthropic:claude-opus-5-5', () => model) })
    expect((prompts[0] as { temperature?: number }).temperature).toBeUndefined()
  })

  it('JSON roto -> reintento -> plantilla, sin romper', async () => {
    const { model } = modelReturning(['esto no es json'])
    const r = await generateSpec({ node, locale: 'en', profile: 'standard', client: new AiSdkClient('test:model', () => model) })
    expect(r.spec.generated_by).toBe('template')
    expect(r.attempts.filter((a) => a.source === 'llm')).toHaveLength(3)
  })
})
