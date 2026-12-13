import { afterEach, describe, expect, it } from 'vitest'
import { FEATURES } from '../config/features'
import { makeNode } from '../test/fixtures'
import { SELF_REPORT_MIN_AGE_MONTHS, selectComponentFamily } from './selectComponentFamily'

describe('selectComponentFamily (reglas determinísticas, para revisión clínica)', () => {
  it('single_choice yes/no -> YesNoUnsure', () => {
    expect(selectComponentFamily(makeNode(), 'standard').answer_component).toBe('YesNoUnsure')
  })

  it('single_choice con otros códigos -> PictogramChoice', () => {
    const node = makeNode({ options: [{ code: 'yes' }, { code: 'no' }, { code: 'maybe' }] })
    expect(selectComponentFamily(node, 'standard').answer_component).toBe('PictogramChoice')
  })

  it('scale + child >= 60 meses -> FacesScale, responde el niño/a', () => {
    const f = selectComponentFamily(
      makeNode({ answer_type: 'scale', respondent: 'child', child_age_months: SELF_REPORT_MIN_AGE_MONTHS }),
      'standard',
    )
    expect(f.answer_component).toBe('FacesScale')
    expect(f.effective_respondent).toBe('child')
  })

  it('scale + child < 60 meses -> responde el cuidador con PictogramChoice (nunca FacesScale)', () => {
    const f = selectComponentFamily(
      makeNode({ answer_type: 'scale', respondent: 'child', child_age_months: SELF_REPORT_MIN_AGE_MONTHS - 1 }),
      'standard',
    )
    expect(f.answer_component).toBe('PictogramChoice')
    expect(f.effective_respondent).toBe('caregiver')
    expect(f.allowed).not.toContain('FacesScale')
  })

  it('scale respondida por cuidador o agente de salud -> PictogramChoice aunque el niño sea grande', () => {
    for (const respondent of ['caregiver', 'health_worker'] as const) {
      const f = selectComponentFamily(makeNode({ answer_type: 'scale', respondent, child_age_months: 100 }), 'standard')
      expect(f.answer_component).toBe('PictogramChoice')
    }
  })

  it('number -> NumberStepper', () => {
    expect(selectComponentFamily(makeNode({ answer_type: 'number', options: [] }), 'standard').answer_component).toBe(
      'NumberStepper',
    )
  })

  it('count_timer -> CountTimer, siempre lo hace un adulto', () => {
    const f = selectComponentFamily(
      makeNode({ answer_type: 'count_timer', options: [], respondent: 'child', child_age_months: 100, answer_config: { duration_s: 60 } }),
      'standard',
    )
    expect(f.answer_component).toBe('CountTimer')
    expect(f.effective_respondent).toBe('caregiver')
  })

  afterEach(() => {
    FEATURES.audio = false
  })

  it('critical -> exige DangerAlert y ConfirmReadback (y AudioPrompt si hay audio)', () => {
    expect(selectComponentFamily(makeNode({ critical: true }), 'standard').required).toEqual(
      expect.arrayContaining(['DangerAlert', 'ConfirmReadback', 'HelpButton']),
    )
    FEATURES.audio = true
    const f = selectComponentFamily(makeNode({ critical: true }), 'standard')
    expect(f.required).toEqual(expect.arrayContaining(['DangerAlert', 'AudioPrompt', 'ConfirmReadback', 'HelpButton']))
  })

  it('no critical -> DangerAlert no permitido', () => {
    expect(selectComponentFamily(makeNode(), 'low').allowed).not.toContain('DangerAlert')
  })

  it('sin audio: AudioPrompt ni obligatorio ni permitido', () => {
    expect(selectComponentFamily(makeNode({ critical: true }), 'low').required).not.toContain('AudioPrompt')
    expect(selectComponentFamily(makeNode(), 'low').allowed).not.toContain('AudioPrompt')
  })

  it('con audio: perfil low -> AudioPrompt obligatorio; standard -> opcional', () => {
    FEATURES.audio = true
    expect(selectComponentFamily(makeNode(), 'low').required).toContain('AudioPrompt')
    expect(selectComponentFamily(makeNode(), 'standard').required).not.toContain('AudioPrompt')
  })

  it('HelpButton siempre obligatorio', () => {
    expect(selectComponentFamily(makeNode(), 'standard').required).toContain('HelpButton')
  })

  it('es pura: misma entrada, misma salida', () => {
    const n = makeNode({ critical: true })
    expect(selectComponentFamily(n, 'low')).toEqual(selectComponentFamily(n, 'low'))
  })
})
