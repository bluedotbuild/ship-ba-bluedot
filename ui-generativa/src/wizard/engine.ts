/**
 * Motor del wizard (V2): qué pregunta va, avanzar, volver y corregir.
 * Funciones puras sobre un estado inmutable. Las respuestas son `Answer` del contrato.
 *
 * Corrección: si una respuesta cambia, se descartan las respuestas de los nodos que
 * dependen de ella (transitivamente, según `show_if`).
 */
import { type Answer, UNSURE_CODE } from '../contract/node'
import type { OnboardingNode } from './onboarding'
import { evaluateShowIf, parseShowIf, type ShowIfExpr } from './showIf'

export type WizardAnswers = Readonly<Record<string, Answer>>
export type WizardStep = { type: 'welcome' } | { type: 'node'; nodeId: string } | { type: 'summary' }
export type WizardState = { stack: WizardStep[]; answers: WizardAnswers }

export type CompiledWizard = {
  items: readonly OnboardingNode[]
  conditions: ReadonlyMap<string, ShowIfExpr>
  /** id -> nodos cuyo show_if lo referencia directamente. */
  dependents: ReadonlyMap<string, readonly string[]>
}

export function compileWizard(items: readonly OnboardingNode[]): CompiledWizard {
  const ids = new Set(items.map((i) => i.node.node_id))
  const conditions = new Map<string, ShowIfExpr>()
  const dependents = new Map<string, string[]>()
  for (const { node, show_if } of items) {
    if (!show_if) continue
    const expr = parseShowIf(show_if)
    if (!ids.has(expr.id)) throw new Error(`show_if de ${node.node_id} referencia un nodo inexistente: ${expr.id}`)
    conditions.set(node.node_id, expr)
    dependents.set(expr.id, [...(dependents.get(expr.id) ?? []), node.node_id])
  }
  return { items, conditions, dependents }
}

/** Código que ve show_if: el de la opción, "unsure", o "answered" para number/free_text. */
export function answerCode(wizard: CompiledWizard, nodeId: string, a: Answer | undefined): string | undefined {
  if (!a) return undefined
  if (a.code === UNSURE_CODE) return UNSURE_CODE
  const node = wizard.items.find((i) => i.node.node_id === nodeId)?.node
  return node?.answer_type === 'single_choice' ? a.code : 'answered'
}

export function isVisible(wizard: CompiledWizard, nodeId: string, answers: WizardAnswers): boolean {
  const expr = wizard.conditions.get(nodeId)
  return !expr || evaluateShowIf(expr, (id) => answerCode(wizard, id, answers[id]))
}

export const visibleNodes = (wizard: CompiledWizard, answers: WizardAnswers) => wizard.items.filter((i) => isVisible(wizard, i.node.node_id, answers))

function nextStepAfter(wizard: CompiledWizard, nodeId: string | null, answers: WizardAnswers): WizardStep {
  const from = nodeId === null ? 0 : wizard.items.findIndex((i) => i.node.node_id === nodeId) + 1
  for (const item of wizard.items.slice(from)) if (isVisible(wizard, item.node.node_id, answers)) return { type: 'node', nodeId: item.node.node_id }
  return { type: 'summary' }
}

export function transitiveDependents(wizard: CompiledWizard, nodeId: string): string[] {
  const out: string[] = []
  const queue = [...(wizard.dependents.get(nodeId) ?? [])]
  while (queue.length) {
    const id = queue.shift()!
    if (out.includes(id)) continue
    out.push(id)
    queue.push(...(wizard.dependents.get(id) ?? []))
  }
  return out
}

/** Misma respuesta = mismo código, texto y unidad (la hora no cuenta). */
const sameAnswer = (a: Answer | undefined, b: Answer) => !!a && a.code === b.code && a.text === b.text && a.value_unit === b.value_unit

export const initialState = (): WizardState => ({ stack: [{ type: 'welcome' }], answers: {} })
export const currentStep = (s: WizardState): WizardStep => s.stack.at(-1) ?? { type: 'welcome' }
export const start = (wizard: CompiledWizard, s: WizardState): WizardState => ({ ...s, stack: [...s.stack, nextStepAfter(wizard, null, s.answers)] })

export function answer(wizard: CompiledWizard, s: WizardState, nodeId: string, value: Answer): WizardState {
  const previous = s.answers[nodeId]
  const answers: Record<string, Answer> = { ...s.answers, [nodeId]: value }
  if (previous && !sameAnswer(previous, value)) for (const dep of transitiveDependents(wizard, nodeId)) delete answers[dep]
  // Ninguna respuesta de un nodo que quedó oculto.
  for (const id of Object.keys(answers)) if (!isVisible(wizard, id, answers)) delete answers[id]
  return { stack: [...s.stack, nextStepAfter(wizard, nodeId, answers)], answers }
}

/** Vuelve un paso; la respuesta anterior queda guardada para corregirla. */
export const back = (s: WizardState): WizardState => (s.stack.length <= 1 ? s : { ...s, stack: s.stack.slice(0, -1) })
