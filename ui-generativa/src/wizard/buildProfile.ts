/**
 * Arma el ChildProfile con las respuestas del wizard.
 * "No sé", nodo oculto o sin responder => { status: 'unknown' }. Nunca un valor negativo.
 * Los textos libres se guardan crudos y no se interpretan.
 */
import { type Answer, UNSURE_CODE } from '../contract/node'
import { type ChildProfile, type Known, known, unknown } from '../contract/profile'
import { computeConsistencyFlags } from './consistencyFlags'
import { type CompiledWizard, isVisible, type WizardAnswers } from './engine'

export function buildProfile(wizard: CompiledWizard, answers: WizardAnswers): ChildProfile {
  const get = (id: string): Answer | undefined => {
    const a = isVisible(wizard, id, answers) ? answers[id] : undefined
    return a && a.code !== UNSURE_CODE ? a : undefined
  }
  const num = (id: string): Known<number> => {
    const a = get(id)
    const n = Number(a?.code)
    return a && Number.isFinite(n) ? known(n) : unknown()
  }
  const pick = <T>(id: string, map: Record<string, T>): Known<T> => {
    const c = get(id)?.code
    return c !== undefined && c in map ? known(map[c] as T) : unknown()
  }
  const text = (id: string): string | undefined => {
    const t = get(id)?.text
    return t && t.trim() ? t : undefined
  }

  const age = get('w01_age')
  const ageValue = Number(age?.code)
  const weight = num('w03_weight')
  const measured = weight.status === 'known' ? pick('w03b_weight_when', { recent: 'recent', older: 'older', unknown: 'unknown' } as const) : unknown<never>()

  const base: Omit<ChildProfile, 'consistency_flags'> = {
    age_months: !age || !Number.isFinite(ageValue) ? unknown() : age.value_unit === 'days' ? known(0) : known(ageValue),
    ...(age?.value_unit === 'days' && Number.isFinite(ageValue) ? { age_days: ageValue } : {}),
    height_cm: num('w02_height'),
    weight_kg: weight.status === 'known' && measured.status === 'known' ? { ...weight, measured: measured.value } : weight,
    vaccines: pick('w04_vaccines', { complete: 'complete', partial: 'partial', none: 'none' } as const),
    chronic_meds: pick('w05_chronic_meds', { yes: true, no: false }),
    hospitalizations: pick('w06_hospitalizations', { no: 'none', birth_only: 'birth_only', yes: 'yes' } as const),
    surgeries: pick('w07_surgeries', { yes: true, no: false }),
    last_checkup: pick('w08_last_checkup', { lt_3m: 'lt_3m', '3_12m': '3_12m', gt_12m: 'gt_12m', never: 'never' } as const),
    checkup_ok: pick('w09_checkup_ok', { all_ok: 'all_ok', told_something: 'told_something' } as const),
    self_reported_healthy: pick('w10_healthy', { healthy: 'healthy', has_condition: 'has_condition' } as const),
  }
  const texts: Partial<ChildProfile> = {}
  const add = (k: 'chronic_meds_text' | 'hosp_text' | 'surgery_text' | 'checkup_text', id: string) => {
    const t = text(id)
    if (t !== undefined) texts[k] = t
  }
  add('chronic_meds_text', 'w05b_meds_which')
  add('hosp_text', 'w06b_hosp_why')
  add('surgery_text', 'w07b_surgery_which')
  add('checkup_text', 'w09b_checkup_what')
  const withTexts = { ...base, ...texts }
  return { ...withTexts, consistency_flags: computeConsistencyFlags(withTexts) }
}

/** Perfil todo `unknown` (para la demo de preguntas sin pasar por el wizard). */
export function emptyProfile(): ChildProfile {
  const base: Omit<ChildProfile, 'consistency_flags'> = {
    age_months: unknown(),
    height_cm: unknown(),
    weight_kg: unknown(),
    vaccines: unknown(),
    chronic_meds: unknown(),
    hospitalizations: unknown(),
    surgeries: unknown(),
    last_checkup: unknown(),
    checkup_ok: unknown(),
    self_reported_healthy: unknown(),
  }
  return { ...base, consistency_flags: computeConsistencyFlags(base) }
}
