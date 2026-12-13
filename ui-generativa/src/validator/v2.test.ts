import { describe, expect, it } from 'vitest'
import type { UISpec } from '../catalog/spec'
import { buildTemplateSpec } from '../pipeline/template'
import { allowedLayouts, selectComponentFamily } from '../rules/selectComponentFamily'
import { makeNode } from '../test/fixtures'
import { getFixture } from '../fixtures/questions'
import { ONBOARDING } from '../wizard/onboarding'
import { validateSpec } from './validate'

type Comp = Record<string, unknown>
const answerOf = (s: UISpec) => s.components.find((c) => c.id === 'answer') as unknown as Comp
const rules = (spec: unknown, node: ReturnType<typeof makeNode>, locale: 'es-AR' | 'en' | 'ar' = 'es-AR', profile: 'low' | 'standard' = 'standard') => {
  const r = validateSpec(spec, { node, locale, profile })
  return r.ok ? [] : r.errors.map((e) => e.rule)
}
const height = ONBOARDING.find((i) => i.node.node_id === 'w02_height')!.node

describe('V2: familia', () => {
  it('cm => RulerScrubber; age_mode => AgeInput; free_text => FreeText', () => {
    expect(selectComponentFamily(height, 'low').answer_component).toBe('RulerScrubber')
    expect(selectComponentFamily(getFixture('fx13_age')!.node, 'low').answer_component).toBe('AgeInput')
    expect(selectComponentFamily(getFixture('fx10_free_text')!.node, 'low').answer_component).toBe('FreeText')
  })
  it('layouts por cantidad de opciones; caras solo hasta 11', () => {
    expect(allowedLayouts(3)).toEqual(['list'])
    expect(allowedLayouts(8)).toEqual(['grid', 'list'])
    expect(allowedLayouts(12)).toEqual(['scroll'])
    expect(selectComponentFamily(getFixture('fx08_scale')!.node, 'low').answer_component).toBe('FacesScale')
    const twelve = { ...getFixture('fx08_scale')!.node, options: Array.from({ length: 12 }, (_, i) => ({ code: `s${i}` })) }
    expect(selectComponentFamily(twelve, 'low').answer_component).toBe('PictogramChoice')
  })
})

describe('V2: validador', () => {
  it('RulerScrubber: rechaza min/max/step o unidad distintos', () => {
    const spec = buildTemplateSpec(height, 'es-AR', 'low')
    expect(rules(spec, height, 'es-AR', 'low')).toEqual([])
    const a = answerOf(spec)
    expect(rules({ ...spec, components: spec.components.map((c) => (c.id === 'answer' ? { ...a, max: 300 } : c)) }, height, 'es-AR', 'low')).toContain('PARAMS')
    expect(rules({ ...spec, components: spec.components.map((c) => (c.id === 'answer' ? { ...a, unit_label: 'metros' } : c)) }, height, 'es-AR', 'low')).toContain('R5')
  })

  it('PictogramChoice con layout no permitido => PARAMS', () => {
    const node = getFixture('fx04_twelve_long')!.node
    const spec = buildTemplateSpec(node, 'es-AR', 'standard')
    expect(rules(spec, node)).toEqual([])
    const bad = { ...spec, components: spec.components.map((c) => (c.id === 'answer' ? { ...answerOf(spec), layout: 'grid' } : c)) }
    expect(rules(bad, node)).toContain('PARAMS')
  })

  it('AgeInput con otro modo => PARAMS', () => {
    const node = getFixture('fx13_age')!.node
    const spec = buildTemplateSpec(node, 'es-AR', 'standard')
    const bad = { ...spec, components: spec.components.map((c) => (c.id === 'answer' ? { ...answerOf(spec), mode: 'days' } : c)) }
    expect(rules(bad, node)).toContain('PARAMS')
  })

  it('"no sé" propio del nodo: la etiqueta genérica no vale', () => {
    const node = ONBOARDING.find((i) => i.node.node_id === 'w08_last_checkup')!.node
    const spec = buildTemplateSpec(node, 'es-AR', 'standard')
    const a = answerOf(spec) as { options: { code: string; label: string }[] }
    expect(a.options.at(-1)?.label).toBe('No me acuerdo')
    const bad = { ...spec, components: spec.components.map((c) => (c.id === 'answer' ? { ...a, options: a.options.map((o) => (o.code === 'unsure' ? { ...o, label: 'No sé' } : o)) } : c)) }
    expect(rules(bad, node)).toContain('R5')
  })

  it('etiqueta alterada, código cambiado u opción agregada => rechazo', () => {
    const node = makeNode()
    const spec = buildTemplateSpec(node, 'es-AR', 'standard')
    const a = answerOf(spec) as { options: { code: string; label: string; pictogram_id: string }[] }
    const withOpts = (options: unknown) => ({ ...spec, components: spec.components.map((c) => (c.id === 'answer' ? { ...a, options } : c)) })
    expect(rules(withOpts(a.options.map((o) => (o.code === 'yes' ? { ...o, label: 'Sí, mucho' } : o))), node)).toContain('R5')
    expect(rules(withOpts(a.options.map((o) => (o.code === 'yes' ? { ...o, code: 'si' } : o))), node)).toContain('R1')
    expect(rules(withOpts([...a.options, { code: 'maybe', label: 'Tal vez', pictogram_id: 'pg.option' }]), node)).toContain('R1')
  })

  it('locale que el nodo no trae => CONTEXT', () => {
    const node = getFixture('fx12_arabic')!.node
    const spec = buildTemplateSpec(node, 'ar', 'standard')
    expect(rules(spec, node, 'ar')).toEqual([])
    expect(rules({ ...spec, locale: 'en' }, node, 'en')).toContain('CONTEXT')
  })
})
