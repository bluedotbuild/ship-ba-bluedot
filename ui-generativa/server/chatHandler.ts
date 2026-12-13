/**
 * POST /api/chat (useChat). Por turno:
 *  - si el último mensaje es una DUDA: responde reformulando la pregunta actual (data-reply);
 *  - si no: pide el próximo nodo al árbol (mock) y lo presenta en vivo (runTurn):
 *    data-connector (streaming) -> data-component (uno por uno) -> data-screen (validada).
 * Las partes se reconcilian por id, así el cliente ve el mismo mensaje crecer.
 */
import { createUIMessageStream, toUIMessageStream } from 'ai'
import type { ChatMessage, ChatRequestBody } from '../src/app/messages'
import { type Answer, AnswerSchema, LiteracyProfileSchema, LocaleSchema } from '../src/contract/node'
import { nextNode, plannedCount } from '../src/tree/tree'
import { runDoubt } from './conversation/doubt'
import { runTurn, type TurnResult } from './conversation/turn'
import { clientIdFromEnv } from './llm/factory'
import { createTurnModel, type TurnModel } from './llm/turnModels'
import { FileSpecCache, specsDirFor } from './specStore'
import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

let modelPromise: Promise<TurnModel> | undefined
export const getTurnModel = () => (modelPromise ??= createTurnModel(clientIdFromEnv()))

export function extractAnswers(messages: ChatMessage[]): Answer[] {
  return messages
    .filter((m) => m.role === 'user' && m.metadata?.kind === 'answer')
    .map((m) => AnswerSchema.parse((m.metadata as { answer: unknown }).answer))
}

export function chatStream(body: ChatRequestBody, abortSignal?: AbortSignal) {
  const locale = LocaleSchema.parse(body.locale)
  const profile = LiteracyProfileSchema.parse(body.profile)
  const messages = body.messages ?? []
  const answers = extractAnswers(messages)
  const last = messages.at(-1)

  return createUIMessageStream<ChatMessage>({
    execute: async ({ writer }) => {
      writer.write({ type: 'start' })
      const node = nextNode(answers)
      if (!node) {
        writer.write({ type: 'data-finished', data: { answers } })
        return
      }
      const model = await getTurnModel()

      // --- duda escrita por la persona ---
      if (last?.role === 'user' && last.metadata?.kind === 'doubt') {
        const doubt = last.parts.find((p) => p.type === 'text')?.text ?? ''
        const id = `reply-${messages.length}`
        await runDoubt({
          node,
          locale,
          profile,
          doubt,
          model,
          abortSignal,
          emit: (text, state) => writer.write({ type: 'data-reply', id, data: { text, state } }),
        })
        return
      }

      // --- turno: presentar el próximo nodo en vivo ---
      const turn_id = `${node.node_id}-${answers.length}-${Date.now().toString(36)}`
      const result = await runTurn({
        node,
        locale,
        profile,
        first: answers.length === 0,
        model,
        abortSignal,
        fallbackCache: new FileSpecCache(specsDirFor(model.id)),
        emit: {
          connector: (text, state) => writer.write({ type: 'data-connector', id: `connector-${turn_id}`, data: { turn_id, text, state } }),
        },
        // Guía "Generative UI": las llamadas a herramientas viajan como partes canónicas.
        forward: async (stream) => {
          const ui = toUIMessageStream<never, ChatMessage>({ stream: stream as never, sendStart: false, sendFinish: false })
          for await (const chunk of ui as unknown as AsyncIterable<Parameters<typeof writer.write>[0]>) writer.write(chunk)
        },
      })
      writer.write({
        type: 'data-screen',
        id: `screen-${turn_id}`,
        data: {
          turn_id,
          key: result.key,
          spec: result.spec,
          attempts: result.attempts,
          latency_ms: result.latency_ms,
          model_id: result.model_id,
          progress: { current: answers.length + 1, total: plannedCount(answers) },
        },
      })
      await logTurn(result)
    },
    onError: (e) => (e instanceof Error ? e.message : String(e)),
  })
}

/** Log sin datos personales: ids, reglas, latencias. Las dudas escritas NO se registran. */
async function logTurn(r: TurnResult) {
  // En Vercel el disco es de solo lectura: no hay log en archivo (los logs de la función alcanzan).
  if (process.env.VERCEL) return console.log(JSON.stringify({ mode: 'turn', key: r.key, generated_by: r.spec.generated_by, latency_ms: r.latency_ms }))
  const line = {
    at: new Date().toISOString(),
    mode: 'turn',
    key: r.key,
    model_id: r.model_id,
    generated_by: r.spec.generated_by,
    latency_ms: r.latency_ms,
    attempts: r.attempts.map((a) => ({ kind: a.kind, ok: a.ok, at_ms: a.at_ms, detail: a.detail, rules: a.errors?.map((e) => e.rule), msg: a.errors?.[0]?.message })),
  }
  await mkdir(join(process.cwd(), 'logs'), { recursive: true })
  await appendFile(join(process.cwd(), 'logs', 'pipeline.jsonl'), JSON.stringify(line) + '\n')
}
