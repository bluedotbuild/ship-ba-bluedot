import { describe, expect, it } from 'vitest'
import type { Answer } from '../contract/node'
import { buildProfile } from './buildProfile'
import { answer, back, compileWizard, currentStep, initialState, start, transitiveDependents, type WizardState } from './engine'
import { ONBOARDING } from './onboarding'

const wiz = compileWizard(ONBOARDING)
const at = '2026-12-13T00:00:00.000Z'
const a = (code: string, extra: Partial<Answer> = {}): Answer => ({ node_id: 'x', code, input_modality: 'tap', answered_at: at, ...extra })
const U = a('unsure')
const txt = (text: string) => a('text', { text, input_modality: 'text' })

function nodeId(s: WizardState): string {
  const st = currentStep(s)
  if (st.type !== 'node') throw new Error(`se esperaba un nodo, hay ${st.type}`)
  return st.nodeId
}

function run(responses: Record<string, Answer>) {
  let s = start(wiz, initialState())
  const visited: string[] = []
  while (currentStep(s).type === 'node') {
    const id = nodeId(s)
    visited.push(id)
    const r = responses[id]
    if (!r) throw new Error(`falta respuesta para ${id}`)
    s = answer(wiz, s, id, r)
  }
  return { state: s, visited }
}

const all: Record<string, Answer> = {
  w01_age: a('30', { value_unit: 'months' }),
  w02_height: a('90'),
  w03_weight: a('13'),
  w03b_weight_when: a('older'),
  w04_vaccines: a('complete'),
  w05_chronic_meds: a('yes'),
  w05b_meds_which: txt('un jarabe'),
  w06_hospitalizations: a('yes'),
  w06b_hosp_why: txt('bronquiolitis'),
  w07_surgeries: a('yes'),
  w07b_surgery_which: txt('hernia'),
  w08_last_checkup: a('lt_3m'),
  w09_checkup_ok: a('told_something'),
  w09b_checkup_what: txt('algo'),
  w10_healthy: a('healthy'),
}

const goTo = (s: WizardState, id: string) => {
  while (currentStep(s).type !== 'node' || nodeId(s) !== id) s = back(s)
  return s
}

describe('onboarding.json', () => {
  it('tiene los 15 nodos en orden y todos son QuestionNode válidos', () => {
    expect(ONBOARDING.map((i) => i.node.node_id)).toEqual([
      'w01_age', 'w02_height', 'w03_weight', 'w03b_weight_when', 'w04_vaccines', 'w05_chronic_meds', 'w05b_meds_which',
      'w06_hospitalizations', 'w06b_hosp_why', 'w07_surgeries', 'w07b_surgery_which', 'w08_last_checkup', 'w09_checkup_ok',
      'w09b_checkup_what', 'w10_healthy',
    ])
  })
  it('las etiquetas de "no sé" propias se respetan', () => {
    const get = (id: string) => ONBOARDING.find((i) => i.node.node_id === id)!.node
    expect(get('w08_last_checkup').i18n['es-AR']?.unsure_label).toBe('No me acuerdo')
    expect(get('w05b_meds_which').i18n['es-AR']?.unsure_label).toBe('No sé / saltear')
    expect(get('w01_age').allow_unsure).toBe(false)
  })
})

describe('wizard: condicionales', () => {
  it('muestra todos los condicionales cuando aplican y arma el perfil', () => {
    const { visited, state } = run(all)
    expect(visited).toHaveLength(15)
    const p = buildProfile(wiz, state.answers)
    expect(p.age_months).toEqual({ status: 'known', value: 30 })
    expect(p.weight_kg).toEqual({ status: 'known', value: 13, measured: 'older' })
    expect(p.chronic_meds_text).toBe('un jarabe')
    expect(p.consistency_flags).toEqual(['reported_healthy_but_has_history', 'weight_stale'])
  })

  it('oculta condicionales cuando no aplican', () => {
    const { visited } = run({ ...all, w03_weight: U, w05_chronic_meds: a('no'), w06_hospitalizations: a('no'), w07_surgeries: U, w08_last_checkup: a('never') })
    for (const id of ['w03b_weight_when', 'w05b_meds_which', 'w06b_hosp_why', 'w07b_surgery_which', 'w09_checkup_ok', 'w09b_checkup_what'])
      expect(visited).not.toContain(id)
  })

  it('birth_only también pregunta el porqué', () => {
    expect(run({ ...all, w06_hospitalizations: a('birth_only') }).visited).toContain('w06b_hosp_why')
  })

  it('todo "No sé" => todo unknown, nunca un valor negativo; edad en días', () => {
    const { state } = run({
      w01_age: a('10', { value_unit: 'days' }),
      w02_height: U, w03_weight: U, w04_vaccines: U, w05_chronic_meds: U, w06_hospitalizations: U,
      w07_surgeries: U, w08_last_checkup: U, w09_checkup_ok: U, w10_healthy: U,
    })
    const p = buildProfile(wiz, state.answers)
    expect(p.age_months).toEqual({ status: 'known', value: 0 })
    expect(p.age_days).toBe(10)
    for (const k of ['height_cm', 'weight_kg', 'vaccines', 'chronic_meds', 'hospitalizations', 'surgeries', 'last_checkup', 'checkup_ok', 'self_reported_healthy'] as const)
      expect(p[k]).toEqual({ status: 'unknown' })
    expect(p.consistency_flags).toEqual(['vaccines_incomplete_or_unknown'])
  })

  it('texto libre salteado => sin texto', () => {
    const p = buildProfile(wiz, run({ ...all, w05b_meds_which: U }).state.answers)
    expect(p.chronic_meds).toEqual({ status: 'known', value: true })
    expect(p.chronic_meds_text).toBeUndefined()
  })
})

describe('wizard: corrección hacia atrás', () => {
  it('dependientes transitivos', () => {
    expect(transitiveDependents(wiz, 'w08_last_checkup').sort()).toEqual(['w09_checkup_ok', 'w09b_checkup_what'])
  })

  it('atrás vuelve y conserva la respuesta; en la bienvenida no hace nada', () => {
    let s = start(wiz, initialState())
    s = answer(wiz, s, 'w01_age', all.w01_age!)
    expect(nodeId(s)).toBe('w02_height')
    s = back(s)
    expect(nodeId(s)).toBe('w01_age')
    expect(s.answers.w01_age?.code).toBe('30')
    s = back(back(s))
    expect(currentStep(s).type).toBe('welcome')
    expect(back(s)).toBe(s)
  })

  it('al corregir se descartan las respuestas dependientes', () => {
    let s = goTo(run(all).state, 'w08_last_checkup')
    s = answer(wiz, s, 'w08_last_checkup', a('gt_12m'))
    expect(s.answers.w09_checkup_ok).toBeUndefined()
    expect(s.answers.w09b_checkup_what).toBeUndefined()
    expect(s.answers.w10_healthy).toBeDefined()
    expect(nodeId(s)).toBe('w09_checkup_ok')
  })

  it('corregir a un valor que oculta el condicional lo saltea', () => {
    let s = goTo(run(all).state, 'w05_chronic_meds')
    s = answer(wiz, s, 'w05_chronic_meds', a('no'))
    expect(s.answers.w05b_meds_which).toBeUndefined()
    expect(nodeId(s)).toBe('w06_hospitalizations')
  })

  it('re-confirmar la misma respuesta no descarta dependientes', () => {
    let s = goTo(run(all).state, 'w05_chronic_meds')
    s = answer(wiz, s, 'w05_chronic_meds', a('yes', { answered_at: '2026-12-14T00:00:00.000Z' }))
    expect(s.answers.w05b_meds_which?.text).toBe('un jarabe')
  })

  it('peso a "No sé" descarta cuándo se pesó', () => {
    let s = goTo(run(all).state, 'w03_weight')
    s = answer(wiz, s, 'w03_weight', U)
    expect(s.answers.w03b_weight_when).toBeUndefined()
    expect(nodeId(s)).toBe('w04_vaccines')
  })
})
