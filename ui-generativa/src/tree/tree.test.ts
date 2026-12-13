import { describe, expect, it } from 'vitest'
import type { Answer } from '../contract/node'
import { TREE, nextNode } from './tree'

const ans = (node_id: string, code: string): Answer => ({ node_id, code, input_modality: 'tap', answered_at: '2026-01-01T00:00:00Z' })

describe('árbol de demo', () => {
  it('carga y valida todos los nodos contra el contrato', () => {
    expect(TREE.nodes.length).toBeGreaterThanOrEqual(8)
  })
  it('empieza por la edad y la propaga a los nodos siguientes', () => {
    expect(nextNode([])?.node_id).toBe('q_age')
    const n = nextNode([ans('q_age', '72')])
    expect(n?.node_id).toBe('q_fever')
    expect(n?.child_age_months).toBe(72)
  })
  it('salta el conteo de respiraciones si no hay tos (regla de DEMO)', () => {
    const answers = ['q_age:24', 'q_fever:no', 'q_cough:no'].map((s) => ans(...(s.split(':') as [string, string])))
    expect(nextNode(answers)?.node_id).toBe('q_unable_drink')
  })
  it('devuelve null al terminar', () => {
    expect(nextNode(TREE.order.map((id) => ans(id, 'no')))).toBeNull()
  })
})
