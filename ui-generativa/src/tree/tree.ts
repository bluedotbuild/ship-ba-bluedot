/**
 * Árbol de DEMO (14 nodos) y `nextNode`.
 *
 * ⚠️ CONTENIDO DE DEMO, NO GUÍA CLÍNICA. Textos, orden, saltos y parámetros (p. ej. el
 * conteo de 60 s) son ilustrativos. Lo reemplaza el árbol real del equipo clínico, que
 * es quien decide qué pregunta sigue. Esta capa de UI no interpreta respuestas.
 */
import raw from './tree.json'
import { type Answer, type QuestionNode, QuestionNodeSchema, UNSURE_CODE } from '../contract/node'

type DemoTree = {
  start: string
  order: string[]
  skip_when: Record<string, { node_id: string; codes: string[] }>
  age_from_node: string
  nodes: QuestionNode[]
}

export const TREE: DemoTree = {
  ...(raw as Omit<DemoTree, 'nodes'>),
  nodes: raw.nodes.map((n) => QuestionNodeSchema.parse(n)),
}

export const getNode = (nodeId: string): QuestionNode | undefined => TREE.nodes.find((n) => n.node_id === nodeId)

/** Edad informada en el nodo de edad, si ya se respondió con un número. */
export function answeredAgeMonths(answers: Answer[]): number | undefined {
  const a = answers.find((x) => x.node_id === TREE.age_from_node)
  if (!a || a.code === UNSURE_CODE) return undefined
  const n = Number(a.code)
  return Number.isFinite(n) ? n : undefined
}

/**
 * Mock del árbol: devuelve el próximo nodo sin responder (o null si terminó).
 * La edad respondida se propaga a `child_age_months` de los nodos siguientes.
 */
export function nextNode(answers: Answer[]): QuestionNode | null {
  const answered = new Set(answers.map((a) => a.node_id))
  const age = answeredAgeMonths(answers)
  for (const id of TREE.order) {
    if (answered.has(id)) continue
    const skip = TREE.skip_when[id]
    if (skip && answers.some((a) => a.node_id === skip.node_id && skip.codes.includes(a.code))) continue
    const node = getNode(id)
    if (!node) throw new Error(`tree.json: nodo inexistente ${id}`)
    return age === undefined ? node : { ...node, child_age_months: age }
  }
  return null
}

/** Cantidad de preguntas que se van a mostrar, dadas las respuestas actuales (para ProgressDots). */
export function plannedCount(answers: Answer[]): number {
  return TREE.order.filter((id) => {
    const skip = TREE.skip_when[id]
    return !(skip && answers.some((a) => a.node_id === skip.node_id && skip.codes.includes(a.code)))
  }).length
}
