import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FEATURES } from '../config/features'
import type { UISpec } from '../catalog/spec'
import { type LiteracyProfile, nodeLocales } from '../contract/node'
import { buildTemplateSpec } from '../pipeline/template'
import { makeNode } from '../test/fixtures'
import { TREE } from '../tree/tree'
import { type RuleCode, validateSpec } from './validate'

const PROFILES: LiteracyProfile[] = ['low', 'standard']

/** Spec válida de base + una mutación; devuelve las reglas que fallaron. */
function rulesAfter(mutate: (s: UISpec) => void, node = makeNode(), profile: LiteracyProfile = 'standard'): RuleCode[] {
  const spec = structuredClone(buildTemplateSpec(node, 'es-AR', profile))
  mutate(spec)
  const r = validateSpec(spec, { node, locale: 'es-AR', profile })
  return r.ok ? [] : r.errors.map((e) => e.rule)
}
const answer = (s: UISpec) => s.components.find((c) => c.id === 'answer') as Extract<UISpec['components'][number], { type: 'YesNoUnsure' }>

describe('validador: la plantilla siempre es válida', () => {
  for (const node of TREE.nodes)
    for (const locale of nodeLocales(node))
      for (const profile of PROFILES)
        for (const age of [24, 72])
          it(`${node.node_id} ${locale} ${profile} ${age}m`, () => {
            const n = { ...node, child_age_months: age }
            const r = validateSpec(buildTemplateSpec(n, locale, profile), { node: n, locale, profile })
            expect(r.ok ? [] : r.errors).toEqual([])
          })
})

describe('validador: casos que DEBEN fallar', () => {
  it('R1: falta un código del nodo', () => {
    expect(rulesAfter((s) => answer(s).options.splice(0, 1))).toContain('R1')
  })
  it('R1: sobra un código inventado', () => {
    expect(rulesAfter((s) => answer(s).options.push({ code: 'maybe', label: 'Tal vez', pictogram_id: 'pg.yes' }))).toContain('R1')
  })
  it('R1: código duplicado', () => {
    expect(rulesAfter((s) => answer(s).options.push({ ...answer(s).options[0]! }))).toContain('R1')
  })
  it('R1: código alterado (yes -> si)', () => {
    expect(rulesAfter((s) => (answer(s).options[0]!.code = 'si'))).toContain('R1')
  })
  it('R1: "no sé" presente cuando allow_unsure=false', () => {
    expect(
      rulesAfter((s) => answer(s).options.push({ code: 'unsure', label: 'No sé', pictogram_id: 'pg.unsure' }), makeNode({ allow_unsure: false })),
    ).toContain('R1')
  })
  it('R2: allow_unsure=true y falta "no sé"', () => {
    expect(rulesAfter((s) => (answer(s).options = answer(s).options.filter((o) => o.code !== 'unsure')))).toContain('R2')
  })
  it('R2: number sin unsure_option', () => {
    const node = makeNode({ answer_type: 'number', options: [] })
    expect(rulesAfter((s) => delete (s.components.find((c) => c.type === 'NumberStepper') as { unsure_option?: unknown }).unsure_option, node)).toContain('R2')
  })
  it('R3: pictograma fuera del banco', () => {
    expect(rulesAfter((s) => (answer(s).options[0]!.pictogram_id = 'arasaac.1234'))).toContain('R3')
  })
  it('R5: texto de pregunta reformulado', () => {
    expect(rulesAfter((s) => ((s.components[1] as { text: string }).text = '¿Tu nene tiene fiebre?'))).toContain('R5')
  })
  it('R5: etiquetas de opciones intercambiadas (Sí <-> No)', () => {
    expect(
      rulesAfter((s) => {
        const [a, b] = answer(s).options
        ;[a!.label, b!.label] = [b!.label, a!.label]
      }),
    ).toContain('R5')
  })
  it('R5: rephrase_text propio sin marcar generated=true', () => {
    expect(
      rulesAfter((s) => {
        const h = s.components.find((c) => c.type === 'HelpButton') as { rephrase_text: string }
        h.rephrase_text = 'Otra cosa'
      }),
    ).toContain('R5')
  })
  it('R5: rephrase_text generado y marcado SÍ pasa', () => {
    expect(
      rulesAfter((s) => {
        const h = s.components.find((c) => c.type === 'HelpButton') as { rephrase_text: string; generated: boolean }
        h.rephrase_text = 'Tocale la frente. ¿Está muy caliente?'
        h.generated = true
      }),
    ).toEqual([])
  })
  it('R6: componente fuera del catálogo', () => {
    expect(rulesAfter((s) => (s.components as unknown[]).push({ type: 'Iframe', id: 'x', src: 'a' }))).toContain('R6')
  })
  it('R6: HTML en una prop', () => {
    expect(rulesAfter((s) => ((s.components[1] as { text: string }).text = '<b>¿Pregunta de prueba?</b>'))).toContain('R6')
  })
  it('R6: markdown en el texto de ayuda', () => {
    expect(
      rulesAfter((s) => {
        const h = s.components.find((c) => c.type === 'HelpButton') as { rephrase_text: string; generated: boolean }
        h.rephrase_text = '**Importante**: tocale la frente'
        h.generated = true
      }),
    ).toContain('R6')
  })
  it('R6: URL en el texto de ayuda', () => {
    expect(
      rulesAfter((s) => {
        const h = s.components.find((c) => c.type === 'HelpButton') as { rephrase_text: string; generated: boolean }
        h.rephrase_text = 'Mirá https://ejemplo.com'
        h.generated = true
      }),
    ).toContain('R6')
  })
  it('R7: área táctil < 48px', () => {
    expect(rulesAfter((s) => ((answer(s) as unknown as { min_target_px: number }).min_target_px = 40))).toContain('R7')
  })
  it('FAMILY: FacesScale para un niño menor de 5 años', () => {
    const node = makeNode({
      answer_type: 'scale',
      respondent: 'child',
      child_age_months: 30,
      options: [{ code: 'yes' }, { code: 'no' }, { code: 'maybe' }],
    })
    expect(
      rulesAfter((s) => {
        const a = answer(s) as unknown as { type: string; layout?: string }
        a.type = 'FacesScale'
        delete a.layout
      }, node),
    ).toContain('FAMILY')
  })
  it('FAMILY: DangerAlert en una pregunta no crítica', () => {
    expect(rulesAfter((s) => s.components.push({ type: 'DangerAlert', id: 'd', text: '¿Pregunta de prueba?' }))).toContain('FAMILY')
  })
  it('FAMILY: falta HelpButton', () => {
    expect(rulesAfter((s) => (s.components = s.components.filter((c) => c.type !== 'HelpButton')))).toContain('FAMILY')
  })
  it('PARAMS: duración del conteo distinta a la del nodo', () => {
    const node = makeNode({ answer_type: 'count_timer', options: [], answer_config: { duration_s: 60 } })
    expect(rulesAfter((s) => ((s.components.find((c) => c.type === 'CountTimer') as { duration_s: number }).duration_s = 30), node)).toContain('PARAMS')
  })
  it('CONTEXT: node_id equivocado', () => {
    expect(rulesAfter((s) => (s.node_id = 'otro'))).toContain('CONTEXT')
  })
  it('SCHEMA: prop extra en un componente', () => {
    expect(rulesAfter((s) => ((s.components[1] as Record<string, unknown>).style = 'color:red'))).toContain('SCHEMA')
  })
  it('SCHEMA: basura', () => {
    expect(validateSpec('hola', { node: makeNode(), locale: 'es-AR', profile: 'low' }).ok).toBe(false)
  })
})

describe('validador: reglas de audio (con FEATURES.audio = true)', () => {
  beforeEach(() => {
    FEATURES.audio = true
  })
  afterEach(() => {
    FEATURES.audio = false
  })
  it('R4: critical sin AudioPrompt', () => {
    expect(rulesAfter((s) => (s.components = s.components.filter((c) => c.type !== 'AudioPrompt')), makeNode({ critical: true }))).toContain('R4')
  })
  it('R4: critical con una opción sin audio', () => {
    expect(rulesAfter((s) => delete answer(s).options[1]!.audio_text, makeNode({ critical: true }))).toContain('R4')
  })
  it('R7: perfil low sin AudioPrompt', () => {
    expect(rulesAfter((s) => (s.components = s.components.filter((c) => c.type !== 'AudioPrompt')), makeNode(), 'low')).toContain('R7')
  })
})

describe('validador: sin audio (FEATURES.audio = false, default)', () => {
  it('AudioPrompt no está permitido', () => {
    expect(rulesAfter((s) => s.components.push({ type: 'AudioPrompt', id: 'a', text: '¿Pregunta de prueba?' }))).toContain('FAMILY')
  })
  it('una pregunta crítica sin audio es válida', () => {
    expect(rulesAfter(() => {}, makeNode({ critical: true }))).toEqual([])
  })
})

describe('validador: mediciones, selección múltiple y mapa del cuerpo', () => {
  const tempNode = getNodeOrThrow('q_temp')
  const multiNode = getNodeOrThrow('q_other_symptoms')
  const bodyNode = getNodeOrThrow('q_pain_where')
  const daysNode = getNodeOrThrow('q_fever_days')
  const find = <T,>(s: UISpec, type: string) => s.components.find((c) => c.type === type) as T

  it('temperatura usa TemperatureInput', () => {
    expect(buildTemplateSpec(tempNode, 'es-AR', 'low').components.some((c) => c.type === 'TemperatureInput')).toBe(true)
  })
  it('PARAMS: decimales distintos a los del nodo', () => {
    expect(rulesAfter((s) => (find<{ decimals: number }>(s, 'TemperatureInput').decimals = 0), tempNode)).toContain('PARAMS')
  })
  it('R5: unidad inventada', () => {
    expect(rulesAfter((s) => (find<{ unit_label: string }>(s, 'TemperatureInput').unit_label = '°F'), tempNode)).toContain('R5')
  })
  it('R5: número con unidad sin la etiqueta aprobada', () => {
    expect(rulesAfter((s) => delete find<{ unit_label?: string }>(s, 'NumberStepper').unit_label, daysNode)).toContain('R5')
  })
  it('PARAMS: códigos excluyentes alterados en selección múltiple', () => {
    expect(rulesAfter((s) => (find<{ exclusive_codes: string[] }>(s, 'MultiChoice').exclusive_codes = []), multiNode)).toContain('PARAMS')
  })
  it('R1: selección múltiple sin un código del nodo', () => {
    expect(rulesAfter((s) => find<{ options: unknown[] }>(s, 'MultiChoice').options.splice(0, 1), multiNode)).toContain('R1')
  })
  it('R3: región del cuerpo que no existe', () => {
    expect(rulesAfter((s) => (find<{ options: { region: string }[] }>(s, 'BodyMap').options[0]!.region = 'tail'), bodyNode)).toContain('R3')
  })
  it('R3: código dibujado en otra región (panza en la cabeza)', () => {
    expect(
      rulesAfter((s) => {
        const o = find<{ options: { code: string; region: string }[] }>(s, 'BodyMap').options.find((x) => x.code === 'belly')!
        o.region = 'head'
      }, bodyNode),
    ).toContain('R3')
  })
  it('R5: etiqueta de región cambiada', () => {
    expect(rulesAfter((s) => (find<{ options: { label: string }[] }>(s, 'BodyMap').options[0]!.label = 'Cabecita'), bodyNode)).toContain('R5')
  })
})

function getNodeOrThrow(id: string) {
  const n = TREE.nodes.find((x) => x.node_id === id)
  if (!n) throw new Error(id)
  return n
}

describe('validador: escala observacional (FLACC)', () => {
  const flacc = getNodeOrThrow('q_flacc')
  const scale = (s: UISpec) => s.components.find((c) => c.type === 'ObservationScale') as Extract<UISpec['components'][number], { type: 'ObservationScale' }>
  it('usa ObservationScale', () => {
    expect(buildTemplateSpec(flacc, 'es-AR', 'low').components.some((c) => c.type === 'ObservationScale')).toBe(true)
  })
  it('R1: falta un ítem', () => {
    expect(rulesAfter((s) => scale(s).items.pop(), flacc)).toContain('R1')
  })
  it('R1: ítems en otro orden', () => {
    expect(rulesAfter((s) => scale(s).items.reverse(), flacc)).toContain('R1')
  })
  it('R1: código de un ítem movido a otro', () => {
    expect(rulesAfter((s) => (scale(s).items[0]!.options[0]!.code = 'legs_0'), flacc)).toContain('R1')
  })
  it('R5: descriptor reformulado', () => {
    expect(rulesAfter((s) => (scale(s).items[3]!.options[2]!.label = 'Llora mucho'), flacc)).toContain('R5')
  })
  it('SCHEMA: no se puede agregar un puntaje a las opciones', () => {
    expect(rulesAfter((s) => ((scale(s).items[0]!.options[0] as Record<string, unknown>).score = 0), flacc)).toContain('SCHEMA')
  })
})
