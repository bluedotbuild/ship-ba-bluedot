/**
 * TreeClient (V2): el servicio externo que decide la próxima pregunta. NO lo construimos:
 * acá está la interfaz, el mock con fixtures y un stub HTTP documentado.
 */
import type { Answer, QuestionNode } from '../contract/node'
import type { ChildProfile } from '../contract/profile'
import { FIXTURES } from '../fixtures/questions'

export type TreeStep = { status: 'ask'; node: QuestionNode } | { status: 'final' }

export interface TreeClient {
  next(history: Answer[], profile: ChildProfile): Promise<TreeStep>
}

/**
 * Entrega los fixtures en secuencia y termina con `final`.
 * Como el árbol de demo de base, propaga la edad conocida a `child_age_months`.
 */
export class MockTreeClient implements TreeClient {
  constructor(
    private readonly nodes: readonly QuestionNode[] = FIXTURES.map((f) => f.node),
    private readonly latencyMs = 120,
  ) {}

  async next(history: Answer[], profile: ChildProfile): Promise<TreeStep> {
    if (this.latencyMs) await new Promise((r) => setTimeout(r, this.latencyMs))
    const node = this.nodes[history.length]
    if (!node) return { status: 'final' }
    return profile.age_months.status === 'known' ? { status: 'ask', node: { ...node, child_age_months: profile.age_months.value } } : { status: 'ask', node }
  }
}

/**
 * STUB del cliente real (fuera de alcance).
 *   POST {baseUrl}/next  body: { history: Answer[], profile: ChildProfile }
 *   200: { status: "ask", node: QuestionNode } | { status: "final" }
 * La respuesta se valida con QuestionNodeSchema antes de renderizar.
 */
export class HttpTreeClient implements TreeClient {
  constructor(readonly baseUrl: string) {}
  async next(): Promise<TreeStep> {
    throw new Error('HttpTreeClient no está implementado en este prototipo: usar MockTreeClient.')
  }
}
