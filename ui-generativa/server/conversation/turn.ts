/**
 * Motor de un TURNO conversacional con render en vivo.
 *
 *   1. El modelo escribe un conector corto (texto en streaming). Se valida palabra por
 *      palabra; si rompe una regla se corta y se reemplaza por un texto aprobado.
 *   2. El modelo arma la pantalla llamando a `show_component` una vez por componente.
 *      Cada llamada se valida en el server (validateComponent): si pasa, se emite y el
 *      cliente lo muestra al instante; si no, el error vuelve al modelo, que lo corrige
 *      en el mismo turno.
 *   3. `finish_screen` valida la spec completa (validateSpec). Recién ahí el cliente
 *      habilita el componente de respuesta.
 *   Si algo falla (presupuesto de errores, red, timeout), la pantalla final sale del
 *   cache de specs válidas o de la plantilla determinística. Ninguna spec inválida
 *   llega al render.
 */
import { stepCountIs, streamText, tool, type TextStreamPart, type ToolSet } from 'ai'
import { z } from 'zod'
import { ComponentSpecSchema, type ComponentSpec } from '../../src/catalog/components'
import type { UISpec } from '../../src/catalog/spec'
import type { LiteracyProfile, Locale, QuestionNode } from '../../src/contract/node'
import { buildTurnPrompt, TOOL_FINISH, TOOL_SHOW, TURN_SYSTEM_PROMPT } from '../../src/llm/conversationPrompt'
import { specKey, type SpecCache } from '../../src/pipeline/generateSpec'
import { buildTemplateSpec } from '../../src/pipeline/template'
import { UI_STRINGS } from '../../src/uiStrings/uiStrings'
import { validateFreeText } from '../../src/validator/connector'
import { formatErrors, validateComponent, validateSpec, type ValidationError } from '../../src/validator/validate'
import type { TurnModel } from '../llm/turnModels'
import { WordGate } from './wordGate'

/** Máximo de rechazos de herramientas por turno antes de caer a cache/plantilla. */
export const MAX_TOOL_ERRORS = 4
export const TURN_TIMEOUT_MS = 120_000

export type TurnAttempt = {
  at_ms: number
  kind: 'component' | 'finish' | 'connector' | 'provider' | 'fallback'
  ok: boolean
  detail?: string
  errors?: ValidationError[]
}

export type TurnEmit = {
  connector: (text: string, state: 'streaming' | 'done' | 'replaced') => void
  /** Opcional (tests/logs): el chat toma los componentes de las partes de herramienta. */
  component?: (c: ComponentSpec) => void
}

export type TurnResult = {
  key: string
  spec: UISpec
  connector: string
  attempts: TurnAttempt[]
  latency_ms: number
  model_id: string
}

export async function runTurn(opts: {
  node: QuestionNode
  locale: Locale
  profile: LiteracyProfile
  first: boolean
  model: TurnModel
  emit: TurnEmit
  fallbackCache?: SpecCache
  abortSignal?: AbortSignal
  /** Consume el stream filtrado (en el chat: toUIMessageStream -> writer). Si falta, se drena. */
  forward?: (stream: ReadableStream<TextStreamPart<ToolSet>>) => Promise<void>
}): Promise<TurnResult> {
  const { node, locale, profile, model, emit } = opts
  const t0 = performance.now()
  const ms = () => Math.round(performance.now() - t0)
  const ctx = { node, locale, profile }
  const key = specKey(node, locale, profile)
  const attempts: TurnAttempt[] = []
  const accepted: ComponentSpec[] = []
  let finished: UISpec | undefined
  let toolErrors = 0
  const ui = UI_STRINGS[locale]

  // --- conector (texto libre, validado palabra por palabra) ----------------------
  const fallbackConnector = opts.first ? ui.connector_first : ui.connector_next
  const gate = new WordGate((text) => validateFreeText(text, 'connector', locale, { final: false }))
  let connectorClosed = false
  let connectorReplaced = false
  const closeConnector = () => {
    if (connectorClosed) return
    connectorClosed = true
    const finalText = gate.flush()
    const errs = connectorReplaced ? [] : validateFreeText(finalText, 'connector', locale, { final: true })
    if (connectorReplaced || errs.length) {
      connectorReplaced = true
      attempts.push({ at_ms: ms(), kind: 'connector', ok: false, detail: `reemplazado: "${finalText.slice(0, 120)}"`, errors: errs })
      emit.connector(fallbackConnector, 'replaced')
    } else {
      attempts.push({ at_ms: ms(), kind: 'connector', ok: true })
      emit.connector(finalText, 'done')
    }
  }
  const onText = (delta: string) => {
    if (connectorClosed || connectorReplaced) return
    const r = gate.push(delta)
    if (r.blocked) {
      connectorReplaced = true
      attempts.push({ at_ms: ms(), kind: 'connector', ok: false, detail: `cortado en vivo tras: "${gate.text.slice(0, 120)}"`, errors: r.errors })
      return
    }
    if (r.changed) emit.connector(r.text, 'streaming')
  }

  // --- herramientas ----------------------------------------------------------
  const tools = {
    [TOOL_SHOW]: tool({
      description: 'Muestra UN componente del catálogo en la pantalla. Devuelve ok o los errores del validador.',
      inputSchema: z.object({ component: ComponentSpecSchema }),
      execute: async ({ component }) => {
        closeConnector()
        if (finished) return { ok: true, note: 'La pantalla ya está cerrada.' }
        const r = validateComponent(component, ctx, accepted)
        if (r.ok) {
          accepted.push(r.component)
          attempts.push({ at_ms: ms(), kind: 'component', ok: true, detail: `${r.component.type}#${r.component.id}` })
          emit.component?.(r.component)
          // El output de la herramienta ES el componente validado: el cliente lo renderiza desde acá.
          return { ok: true as const, component: r.component }
        }
        toolErrors++
        attempts.push({ at_ms: ms(), kind: 'component', ok: false, detail: (component as { type?: string })?.type, errors: r.errors })
        return { ok: false as const, errores: formatErrors(r.errors), ...(toolErrors >= MAX_TOOL_ERRORS ? { stop: true } : {}) }
      },
    }),
    [TOOL_FINISH]: tool({
      description: 'Cierra la pantalla cuando ya mostraste todos los componentes. Devuelve ok o qué falta.',
      inputSchema: z.object({}),
      execute: async () => {
        closeConnector()
        const candidate = { node_id: node.node_id, locale, literacy_profile: profile, components: accepted, generated_by: 'llm' }
        const r = validateSpec(candidate, ctx)
        if (r.ok) {
          finished = r.spec
          attempts.push({ at_ms: ms(), kind: 'finish', ok: true })
          return { ok: true }
        }
        toolErrors++
        attempts.push({ at_ms: ms(), kind: 'finish', ok: false, errors: r.errors })
        return { ok: false, errores: formatErrors(r.errors), ...(toolErrors >= MAX_TOOL_ERRORS ? { stop: true } : {}) }
      },
    }),
  } satisfies ToolSet

  // --- streaming (patrón "Generative UI" del AI SDK) ------------------------------
  // El stream de streamText pasa por un filtro y sigue a toUIMessageStream (ver chatHandler):
  //  - el texto NO pasa crudo: alimenta al conector validado (parte data-connector);
  //  - las herramientas de Claude Code (MCP "mcp__screen__x") se renombran a "x", así el
  //    cliente recibe siempre partes canónicas `tool-show_component` / `tool-finish_screen`;
  //  - no se reenvía el input parcial (tool-input-*): al cliente no llega nada a medio escribir.
  const budget = new AbortController()
  const abort = AbortSignal.any([AbortSignal.timeout(TURN_TIMEOUT_MS), budget.signal, ...(opts.abortSignal ? [opts.abortSignal] : [])])
  try {
    const { model: lm, nativeTools } = model.create({ tools, node, locale, profile, first: opts.first })
    const result = streamText({
      model: lm,
      system: TURN_SYSTEM_PROMPT,
      prompt: buildTurnPrompt(node, locale, profile, { first: opts.first }),
      ...(nativeTools ? { tools, stopWhen: [stepCountIs(10), () => !!finished || toolErrors >= MAX_TOOL_ERRORS] } : {}),
      abortSignal: abort,
      maxRetries: 1,
    })
    let providerError: unknown
    const filtered = (result.stream as ReadableStream<TextStreamPart<ToolSet>>).pipeThrough(
      new TransformStream<TextStreamPart<ToolSet>, TextStreamPart<ToolSet>>({
        transform(part, ctl) {
          switch (part.type) {
            case 'text-delta':
              onText(part.text)
              return
            case 'text-start':
            case 'text-end':
            case 'reasoning-start':
            case 'reasoning-delta':
            case 'reasoning-end':
            case 'tool-input-start':
            case 'tool-input-delta':
            case 'tool-input-end':
              return
            case 'tool-error':
              // Input que ni siquiera cumple el schema de la herramienta (lo rechaza el AI SDK).
              toolErrors++
              attempts.push({ at_ms: ms(), kind: 'component', ok: false, detail: 'input inválido', errors: [{ rule: 'SCHEMA', path: '', message: String(part.error).slice(0, 300) }] })
              ctl.enqueue(canonicalTool(part))
              break
            case 'error':
              providerError = part.error
              ctl.terminate()
              return
            default:
              ctl.enqueue(canonicalTool(part))
          }
          // Presupuesto de errores agotado: se corta el turno y va a fallback.
          if (toolErrors >= MAX_TOOL_ERRORS && !finished) {
            budget.abort()
            ctl.terminate()
          }
        },
      }),
    )
    if (opts.forward) await opts.forward(filtered)
    else for await (const _ of filtered as unknown as AsyncIterable<unknown>) void _
    if (providerError) throw providerError
  } catch (e) {
    if (!budget.signal.aborted)
      attempts.push({ at_ms: ms(), kind: 'provider', ok: false, detail: e instanceof Error ? e.message.slice(0, 300) : String(e) })
  }
  closeConnector()

  if (finished) return done(finished)

  // --- fallback: cache de specs válidas -> plantilla ----------------------------
  const cached = await opts.fallbackCache?.get(key)
  if (cached) {
    const r = validateSpec({ ...cached, generated_by: 'cache' }, ctx)
    if (r.ok) {
      attempts.push({ at_ms: ms(), kind: 'fallback', ok: true, detail: 'cache' })
      return done(r.spec)
    }
  }
  const template = buildTemplateSpec(node, locale, profile)
  const r = validateSpec(template, ctx)
  if (!r.ok) throw new Error(`BUG: plantilla inválida para ${key}`)
  attempts.push({ at_ms: ms(), kind: 'fallback', ok: true, detail: 'plantilla' })
  return done(r.spec)

  function done(spec: UISpec): TurnResult {
    return { key, spec, connector: connectorReplaced ? fallbackConnector : gate.text, attempts, latency_ms: ms(), model_id: model.id }
  }
}

/** Claude Code expone las herramientas como MCP ("mcp__screen__show_component"): se renombran. */
const MCP_PREFIX = 'mcp__screen__'
function canonicalTool(part: TextStreamPart<ToolSet>): TextStreamPart<ToolSet> {
  if ('toolName' in part && typeof part.toolName === 'string' && part.toolName.startsWith(MCP_PREFIX))
    return { ...part, toolName: part.toolName.slice(MCP_PREFIX.length), dynamic: false } as TextStreamPart<ToolSet>
  return part
}
