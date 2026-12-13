/**
 * Respuesta a una DUDA escrita por la persona sobre la pregunta en pantalla.
 * El asistente solo puede reformular (texto validado en vivo). La duda nunca se
 * convierte en una respuesta clínica ni se guarda en logs.
 */
import { streamText } from 'ai'
import type { LiteracyProfile, Locale, QuestionNode } from '../../src/contract/node'
import { i18nFor } from '../../src/contract/node'
import { buildDoubtPrompt, DOUBT_SYSTEM_PROMPT } from '../../src/llm/conversationPrompt'
import { UI_STRINGS } from '../../src/uiStrings/uiStrings'
import { validateFreeText } from '../../src/validator/connector'
import type { TurnModel } from '../llm/turnModels'
import { WordGate } from './wordGate'

export async function runDoubt(opts: {
  node: QuestionNode
  locale: Locale
  profile: LiteracyProfile
  doubt: string
  model: TurnModel
  emit: (text: string, state: 'streaming' | 'done' | 'replaced') => void
  abortSignal?: AbortSignal
}): Promise<{ text: string; replaced: boolean }> {
  const { node, locale, doubt, model, emit } = opts
  const ui = UI_STRINGS[locale]
  // Respaldo aprobado: la pregunta tal cual (texto i18n).
  const fallback = i18nFor(node, locale).text
  const gate = new WordGate((t) => validateFreeText(t, 'reply', locale, { final: false }))
  let blocked = false
  try {
    const result = streamText({
      model: model.createPlain({ node, locale, profile: opts.profile, doubt }),
      system: DOUBT_SYSTEM_PROMPT,
      prompt: buildDoubtPrompt(node, locale, doubt, ui.doubt_out_of_scope),
      abortSignal: AbortSignal.any([AbortSignal.timeout(60_000), ...(opts.abortSignal ? [opts.abortSignal] : [])]),
      maxRetries: 1,
    })
    for await (const delta of result.textStream) {
      const r = gate.push(delta)
      if (r.blocked) {
        blocked = true
        break
      }
      if (r.changed) emit(r.text, 'streaming')
    }
  } catch {
    blocked = true
  }
  const text = blocked ? '' : gate.flush()
  // El texto "fuera de alcance" es aprobado: pasa aunque tenga comillas o signos.
  const ok = !blocked && (text === ui.doubt_out_of_scope || validateFreeText(text, 'reply', locale, { final: true }).length === 0) && text.length > 0
  if (!ok) {
    emit(fallback, 'replaced')
    return { text: fallback, replaced: true }
  }
  emit(text, 'done')
  return { text, replaced: false }
}
