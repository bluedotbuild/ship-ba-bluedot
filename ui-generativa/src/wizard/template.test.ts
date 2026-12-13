import { describe, expect, it } from 'vitest'
import { nodeLocales } from '../contract/node'
import { FIXTURES } from '../fixtures/questions'
import { buildTemplateSpec } from '../pipeline/template'
import { validateSpec } from '../validator/validate'
import { ONBOARDING } from './onboarding'

const nodes = [...ONBOARDING.map((i) => i.node), ...FIXTURES.map((f) => f.node)]

describe('V2: la plantilla es válida para el onboarding y los fixtures', () => {
  for (const node of nodes)
    for (const locale of nodeLocales(node))
      for (const profile of ['low', 'standard'] as const)
        it(`${node.node_id} ${locale} ${profile}`, () => {
          const r = validateSpec(buildTemplateSpec(node, locale, profile), { node, locale, profile })
          expect(r.ok ? [] : r.errors).toEqual([])
        })
})
