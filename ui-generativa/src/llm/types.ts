/**
 * Interfaz de proveedor de LLM. El pipeline solo conoce esto.
 * Implementaciones: MockClient (sin red, src/llm/mockClient.ts) y AiSdkClient
 * (AI SDK 7: Claude Code local, Anthropic API o AI Gateway; server/llm/).
 */
import type { LiteracyProfile, Locale, QuestionNode } from '../contract/node'
import type { ComponentFamily } from '../rules/selectComponentFamily'
import type { ValidationError } from '../validator/validate'

export type SpecRequest = {
  node: QuestionNode
  locale: Locale
  profile: LiteracyProfile
  family: ComponentFamily
  /** 1 = primer intento; 2..3 = reintentos con los errores del validador. */
  attempt: number
  previous?: { output: unknown; errors: ValidationError[] }
}

export type LLMResult = {
  /** Lo que devolvió el modelo, sin validar. Se espera `{ components: [...] }`. */
  output: unknown
  usage?: { inputTokens?: number; outputTokens?: number }
}

export interface LLMClient {
  /** "provider:model", p. ej. "mock", "claude-code:opus", "gateway:anthropic/claude-sonnet-5-5". */
  readonly id: string
  generate(req: SpecRequest): Promise<LLMResult>
}
