/**
 * Tipos de mensajes del chat (AI SDK UIMessage), compartidos por cliente y server.
 *
 * Usuario -> server (metadata):  start | answer (respuesta al árbol) | doubt (texto libre)
 * Server -> cliente (patrón "Generative UI" del AI SDK):
 *   tool-show_component  parte de herramienta canónica. Con state "output-available" y
 *                        output.ok, `output.component` es un componente YA validado.
 *   tool-finish_screen   cierre de la pantalla (output.ok cuando la spec completa pasó).
 *   data-connector  texto del asistente mientras se escribe (validado palabra por palabra)
 *   data-screen     la spec final validada (o el fallback): la fuente de verdad para responder
 *   data-reply      respuesta a una duda (solo reformulación)
 *   data-finished   fin del árbol
 */
import type { UIMessage } from 'ai'
import type { ComponentSpec } from '../catalog/components'
import type { UISpec } from '../catalog/spec'
import type { Answer, LiteracyProfile, Locale } from '../contract/node'
import type { ValidationError } from '../validator/validate'

export type ChatMetadata = { kind: 'start' } | { kind: 'answer'; answer: Answer } | { kind: 'doubt' }

export type TextState = 'streaming' | 'done' | 'replaced'

export type TurnAttemptView = {
  at_ms: number
  kind: 'component' | 'finish' | 'connector' | 'provider' | 'fallback'
  ok: boolean
  detail?: string
  errors?: ValidationError[]
}

export type ScreenData = {
  turn_id: string
  key: string
  spec: UISpec
  attempts: TurnAttemptView[]
  latency_ms: number
  model_id: string
  progress: { current: number; total: number }
}

/** Herramientas del turno (tipos compartidos cliente/server, como en la guía con InferUITools). */
export type ChatTools = {
  show_component: {
    input: { component: ComponentSpec }
    output: { ok: true; component: ComponentSpec } | { ok: false; errores: string; stop?: boolean }
  }
  finish_screen: {
    input: Record<string, never>
    output: { ok: boolean; errores?: string; stop?: boolean }
  }
}

export type ChatDataParts = {
  connector: { turn_id: string; text: string; state: TextState }
  screen: ScreenData
  reply: { text: string; state: TextState }
  finished: { answers: Answer[] }
}

export type ChatMessage = UIMessage<ChatMetadata, ChatDataParts, ChatTools>

export type ChatRequestBody = { messages: ChatMessage[]; locale: Locale; profile: LiteracyProfile }
