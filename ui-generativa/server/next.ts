/**
 * Handlers para montar la API en Next (apps/web: /api/ui/chat y /api/ui/info).
 * Mismo motor que el server de Vite (server/chatHandler.ts), con Request/Response web.
 *
 * En Vercel no corre Claude Code (necesita el CLI y una suscripción): ahí se usa
 * LLM_PROVIDER=gateway con AI_GATEWAY_API_KEY, o mock si no hay variables.
 */
import { createUIMessageStreamResponse } from 'ai'
import type { ChatRequestBody } from '../src/app/messages'
import { chatStream } from './chatHandler'
import { clientIdFromEnv } from './llm/factory'

export async function handleChat(req: Request): Promise<Response> {
  let body: ChatRequestBody
  try {
    body = (await req.json()) as ChatRequestBody
  } catch {
    return Response.json({ error: 'JSON inválido' }, { status: 400 })
  }
  try {
    return createUIMessageStreamResponse({ stream: chatStream(body, req.signal) })
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 })
  }
}

export function handleInfo(): Response {
  return Response.json({ client_id: clientIdFromEnv() })
}
