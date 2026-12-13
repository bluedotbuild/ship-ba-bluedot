/**
 * Modelos para el modo conversacional (streamText + herramientas).
 *
 *   mock / mock:faults   MockLanguageModelV4 que "escribe" el conector y llama a las
 *                        herramientas con pausas realistas. Sin red.
 *   claude-code:<m>      Claude Code local (suscripción). Las herramientas se exponen como
 *                        MCP en proceso (createAiSdkMcpServer): el CLI las llama y el
 *                        execute corre acá, así que el render en vivo funciona igual.
 *   anthropic:<m>        @ai-sdk/anthropic, herramientas nativas del AI SDK.
 *   gateway:<p/m>        @ai-sdk/gateway, herramientas nativas del AI SDK.
 */
import type { LanguageModel, ToolSet } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import type { LiteracyProfile, Locale, QuestionNode } from '../../src/contract/node'
import { i18nFor, UNSURE_CODE } from '../../src/contract/node'
import { TOOL_FINISH, TOOL_SHOW } from '../../src/llm/conversationPrompt'
import { fnv1a } from '../../src/llm/hash'
import { buildTemplateComponents } from '../../src/pipeline/template'
import { DEFAULT_MODELS } from './factory'

export type TurnContext = { tools: ToolSet; node: QuestionNode; locale: Locale; profile: LiteracyProfile; first: boolean }

export interface TurnModel {
  readonly id: string
  /** Un modelo nuevo por turno. nativeTools=false: el proveedor ejecuta las herramientas (MCP). */
  create(ctx: TurnContext): { model: LanguageModel; nativeTools: boolean }
  /** Modelo sin herramientas, para responder dudas en texto. */
  createPlain(ctx: Omit<TurnContext, 'tools' | 'first'> & { doubt: string }): LanguageModel
}

export async function createTurnModel(id: string, env: NodeJS.ProcessEnv = process.env): Promise<TurnModel> {
  const [provider, ...rest] = id.split(':')
  const m = rest.join(':')
  switch (provider) {
    case 'mock':
      return {
        id: m === 'faults' ? 'mock:faults' : 'mock',
        create: (ctx) => ({ model: mockTurnModel(ctx, m === 'faults'), nativeTools: true }),
        createPlain: (ctx) => mockReplyModel(ctx),
      }
    case 'claude-code': {
      const { claudeCode, createAiSdkMcpServer } = await import('ai-sdk-provider-claude-code')
      const model = m || DEFAULT_MODELS['claude-code']!
      const plain = () =>
        claudeCode(model, { tools: [], strictMcpConfig: true, persistSession: false, maxTurns: 1, ...(env.LLM_EFFORT ? { effort: env.LLM_EFFORT as 'low' | 'medium' | 'high' } : {}) })
      return {
        id: `claude-code:${model}`,
        createPlain: plain,
        create: ({ tools }) => ({
          model: claudeCode(model, {
            tools: [], // sin herramientas propias de Claude Code
            mcpServers: { screen: createAiSdkMcpServer('screen', tools as never) },
            allowedTools: [`mcp__screen__${TOOL_SHOW}`, `mcp__screen__${TOOL_FINISH}`],
            strictMcpConfig: true,
            persistSession: false,
            maxTurns: 12,
            ...(env.LLM_EFFORT ? { effort: env.LLM_EFFORT as 'low' | 'medium' | 'high' } : {}),
          }),
          nativeTools: false,
        }),
      }
    }
    case 'anthropic': {
      const { createAnthropic } = await import('@ai-sdk/anthropic')
      const model = m || DEFAULT_MODELS.anthropic!
      const anthropic = createAnthropic(env.API_KEY ? { apiKey: env.API_KEY } : {})
      return { id: `anthropic:${model}`, create: () => ({ model: anthropic(model), nativeTools: true }), createPlain: () => anthropic(model) }
    }
    case 'gateway': {
      const { createGateway } = await import('@ai-sdk/gateway')
      const model = m || DEFAULT_MODELS.gateway!
      const gateway = createGateway(env.AI_GATEWAY_API_KEY ? { apiKey: env.AI_GATEWAY_API_KEY } : {})
      return { id: `gateway:${model}`, create: () => ({ model: gateway(model), nativeTools: true }), createPlain: () => gateway(model) }
    }
    default:
      throw new Error(`Proveedor desconocido "${provider}"`)
  }
}

// --- mock con streaming ------------------------------------------------------------

const MOCK_CONNECTORS: Record<Locale, { first: string; next: string[] }> = {
  'es-AR': { first: 'Hola. Vamos de a una pregunta por vez, sin apuro.', next: ['Gracias. Seguimos.', 'Bien, vamos con la próxima.', 'Perfecto. Ahora otra cosa.'] },
  en: { first: "Hi. We'll go one question at a time, no rush.", next: ['Thanks. Let us go on.', 'Good, on to the next one.', 'Great. Now something else.'] },
  ar: { first: 'مرحبا. سنمضي سؤالا واحدا في كل مرة، بلا عجلة.', next: ['شكرا. لنكمل.', 'حسنا، إلى السؤال التالي.', 'ممتاز. الآن شيء آخر.'] },
}

const USAGE = {
  inputTokens: { total: 0, noCache: 0, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 0, text: 0, reasoning: undefined },
}

function timed(parts: { delay: number; part: LanguageModelV4StreamPart }[]): ReadableStream<LanguageModelV4StreamPart> {
  return new ReadableStream({
    async start(ctrl) {
      for (const { delay, part } of parts) {
        if (delay) await new Promise((r) => setTimeout(r, delay))
        ctrl.enqueue(part)
      }
      ctrl.close()
    },
  })
}

export function mockTurnModel(ctx: Omit<TurnContext, 'tools'>, faults: boolean, speed = Number(process.env.MOCK_SPEED ?? 1)) {
  const { node, locale, profile, first } = ctx
  const h = fnv1a(`${node.node_id}|${locale}|${profile}`)
  const seed = node.help.rephrase_seed
  const components = buildTemplateComponents(node, locale, profile, {
    layout: profile === 'low' ? 'list' : h % 2 ? 'grid' : 'list',
    reverseOptions: node.answer_type === 'single_choice' && h % 4 === 1,
    rephrase: seed && locale === 'es-AR' ? `En otras palabras: ${seed}.` : undefined,
  })
  const answerIdx = components.findIndex((c) => c.id === 'answer')
  const faulty = faults && h % 3 === 0 && answerIdx >= 0
  const d = (ms: number) => Math.round(ms * speed)
  let call = 0
  const toolCall = (toolName: string, input: unknown, delay: number) => ({
    delay,
    part: { type: 'tool-call', toolCallId: `call_${call++}`, toolName, input: JSON.stringify(input) } as LanguageModelV4StreamPart,
  })
  const finish = (reason: 'tool-calls' | 'stop') => ({
    delay: d(60),
    part: { type: 'finish', finishReason: { unified: reason, raw: undefined }, usage: USAGE } as LanguageModelV4StreamPart,
  })

  return new MockLanguageModelV4({
    doStream: async (options) => {
      const step = options.prompt.filter((m) => m.role === 'tool').length
      const parts: { delay: number; part: LanguageModelV4StreamPart }[] = [{ delay: 0, part: { type: 'stream-start', warnings: [] } }]
      if (step === 0) {
        const pool = MOCK_CONNECTORS[locale]
        const text = first ? pool.first : pool.next[h % pool.next.length]!
        parts.push({ delay: d(500), part: { type: 'text-start', id: 't' } })
        for (const w of text.split(' ')) parts.push({ delay: d(90), part: { type: 'text-delta', id: 't', delta: `${w} ` } })
        parts.push({ delay: 0, part: { type: 'text-end', id: 't' } })
        components.forEach((c, i) => {
          let input: unknown = c
          if (faulty && i === answerIdx) {
            // Falla inyectada: la respuesta sin "no sé" (R2). El validador la rechaza en vivo.
            const opts = (c as { options?: { code: string }[] }).options
            input = opts ? { ...c, options: opts.filter((o) => o.code !== UNSURE_CODE) } : { ...c, unsure_option: undefined }
          }
          parts.push(toolCall(TOOL_SHOW, { component: input }, d(i === 0 ? 300 : 420)))
        })
        parts.push(finish('tool-calls'))
      } else if (step === 1) {
        if (faulty) parts.push(toolCall(TOOL_SHOW, { component: components[answerIdx] }, d(700)))
        parts.push(toolCall(TOOL_FINISH, {}, d(250)))
        parts.push(finish('tool-calls'))
      } else {
        parts.push(finish('stop'))
      }
      return { stream: timed(parts) }
    },
  })
}

/** Mock de respuesta a dudas: reformula con la semilla de ayuda (o repite la pregunta). */
export function mockReplyModel(ctx: { node: QuestionNode; locale: Locale; doubt: string }, speed = Number(process.env.MOCK_SPEED ?? 1)) {
  const { node, locale } = ctx
  const seed = node.help.rephrase_seed
  const text = seed && locale === 'es-AR' ? `Te lo digo de otra forma: ${seed}.` : i18nFor(node, locale).text
  return new MockLanguageModelV4({
    doStream: async () => {
      const parts: { delay: number; part: LanguageModelV4StreamPart }[] = [
        { delay: 0, part: { type: 'stream-start', warnings: [] } },
        { delay: Math.round(400 * speed), part: { type: 'text-start', id: 'r' } },
        ...text.split(' ').map((w) => ({ delay: Math.round(80 * speed), part: { type: 'text-delta', id: 'r', delta: `${w} ` } as LanguageModelV4StreamPart })),
        { delay: 0, part: { type: 'text-end', id: 'r' } },
        { delay: 0, part: { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage: USAGE } as LanguageModelV4StreamPart },
      ]
      return { stream: timed(parts) }
    },
  })
}
