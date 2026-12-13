/**
 * MockClient: determinístico y SIN RED. Arma la spec con la plantilla y varía la
 * presentación como lo haría un LLM (orden, layout, texto de ayuda), siempre igual
 * para la misma entrada.
 *
 * faults="demo" inyecta errores reproducibles para ver reintentos y fallback en la
 * demo y en `npm run eval` (sin red):
 *   - nodos con hash % 3 == 0: el 1er intento omite "no sé" (R2) y se corrige en el 2do.
 *   - el nodo con hash % 7 == 0: siempre usa un pictograma fuera del banco (R3) -> plantilla.
 */
import { buildTemplateComponents } from '../pipeline/template'
import { fnv1a } from './hash'
import type { LLMClient, LLMResult, SpecRequest } from './types'
import { UNSURE_CODE } from '../contract/node'

export type MockFaults = 'none' | 'demo'

export class MockClient implements LLMClient {
  readonly id: string
  constructor(
    private readonly faults: MockFaults = 'none',
    private readonly latencyMs = 0,
  ) {
    this.id = faults === 'none' ? 'mock' : 'mock:faults'
  }

  async generate(req: SpecRequest): Promise<LLMResult> {
    const { node, locale, profile, attempt } = req
    if (this.latencyMs) await new Promise((r) => setTimeout(r, this.latencyMs))
    const h = fnv1a(`${node.node_id}|${locale}|${profile}`)

    // Variación "tipo LLM" permitida: layout, orden de opciones, reformulación de ayuda.
    const seed = node.help.rephrase_seed
    const rephrase = seed && locale === 'es-AR' ? `En otras palabras: ${seed}.` : undefined
    const components = buildTemplateComponents(node, locale, profile, {
      layout: profile === 'low' ? 'list' : h % 2 ? 'grid' : 'list',
      reverseOptions: node.answer_type === 'single_choice' && h % 4 === 1,
      rephrase,
    })

    if (this.faults === 'demo') {
      const answer = components.find((c) => c.id === 'answer') as { options?: { code: string; pictogram_id: string }[] } | undefined
      if (h % 7 === 0 && answer?.options?.[0]) {
        answer.options[0].pictogram_id = 'pg.inventado'
      } else if (h % 3 === 0 && attempt === 1 && answer?.options) {
        answer.options = answer.options.filter((o) => o.code !== UNSURE_CODE)
      }
    }
    return { output: { components } }
  }
}
