import { describe, expect, it } from 'vitest'
import { known, unknown, type ChildProfile } from '../contract/profile'
import { computeConsistencyFlags } from './consistencyFlags'

const base = (): Omit<ChildProfile, 'consistency_flags'> => ({
  age_months: known(24),
  height_cm: known(85),
  weight_kg: { ...known(12), measured: 'recent' },
  vaccines: known('complete'),
  chronic_meds: known(false),
  hospitalizations: known('none'),
  surgeries: known(false),
  last_checkup: known('lt_3m'),
  checkup_ok: known('all_ok'),
  self_reported_healthy: known('healthy'),
})

describe('computeConsistencyFlags', () => {
  it('perfil sin banderas', () => {
    expect(computeConsistencyFlags(base())).toEqual([])
  })

  it.each([
    ['chronic_meds', { chronic_meds: known(true) }],
    ['hospitalizations yes', { hospitalizations: known('yes' as const) }],
    ['surgeries', { surgeries: known(true) }],
    ['checkup told_something', { checkup_ok: known('told_something' as const) }],
  ])('reported_healthy_but_has_history por %s', (_n, patch) => {
    expect(computeConsistencyFlags({ ...base(), ...patch })).toContain('reported_healthy_but_has_history')
  })

  it("no marca historia si no dijo 'sano' o si fue internado solo al nacer", () => {
    expect(computeConsistencyFlags({ ...base(), chronic_meds: known(true), self_reported_healthy: known('has_condition') })).toEqual([])
    expect(computeConsistencyFlags({ ...base(), chronic_meds: known(true), self_reported_healthy: unknown() })).toEqual([])
    expect(computeConsistencyFlags({ ...base(), hospitalizations: known('birth_only') })).toEqual([])
  })

  it('unknown no cuenta como antecedente', () => {
    expect(computeConsistencyFlags({ ...base(), chronic_meds: unknown(), surgeries: unknown() })).toEqual([])
  })

  it('weight_stale con older o unknown; no con recent ni sin medición', () => {
    expect(computeConsistencyFlags({ ...base(), weight_kg: { ...known(12), measured: 'older' } })).toEqual(['weight_stale'])
    expect(computeConsistencyFlags({ ...base(), weight_kg: { ...known(12), measured: 'unknown' } })).toEqual(['weight_stale'])
    expect(computeConsistencyFlags({ ...base(), weight_kg: unknown() })).toEqual([])
  })

  it.each([known('partial' as const), known('none' as const), unknown<'complete'>()])('vaccines_incomplete_or_unknown con %j', (v) => {
    expect(computeConsistencyFlags({ ...base(), vaccines: v })).toEqual(['vaccines_incomplete_or_unknown'])
  })
})
