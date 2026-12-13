/**
 * API local mínima dentro del dev server de Vite (sin backend aparte):
 *   POST /api/chat  -> server/chatHandler.ts (streaming de UI messages, AI SDK)
 *   GET  /api/info  -> qué cliente LLM está activo
 * Se carga con ssrLoadModule para tener recarga en caliente y no meter código de
 * Node (Claude Code, fs) en el bundle del navegador.
 */
import { pipeUIMessageStreamToResponse } from 'ai'
import type { IncomingMessage } from 'node:http'
import { loadEnv, type Plugin } from 'vite'

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const c of req) chunks.push(c as Buffer)
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
}

export function specApiPlugin(): Plugin {
  return {
    name: 'spec-api',
    configureServer(server) {
      // Variables del archivo de entorno -> process.env, solo del lado server
      // (sin prefijo VITE_: nunca llegan al navegador). Las del shell tienen prioridad.
      Object.assign(process.env, { ...loadEnv(server.config.mode, process.cwd(), ''), ...process.env })

      server.middlewares.use('/api/info', async (_req, res) => {
        const { clientIdFromEnv } = (await server.ssrLoadModule('/server/llm/factory.ts')) as typeof import('./llm/factory')
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ client_id: clientIdFromEnv() }))
      })

      server.middlewares.use('/api/chat', async (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405
          return res.end()
        }
        try {
          const body = await readJson(req)
          const { chatStream } = (await server.ssrLoadModule('/server/chatHandler.ts')) as typeof import('./chatHandler')
          // Si el cliente se va (recarga, cierra), se corta la generación.
          const ctl = new AbortController()
          res.on('close', () => ctl.abort())
          pipeUIMessageStreamToResponse({ response: res, stream: chatStream(body as never, ctl.signal) })
        } catch (e) {
          res.statusCode = 400
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }))
        }
      })
    },
  }
}
