/**
 * Plantilla DETERMINÍSTICA: arma una spec válida sin LLM.
 * Es el último recurso del pipeline y la base del MockClient. Tiene que pasar
 * el validador siempre (lo cubre un test por cada nodo × locale × perfil).
 */
import type { ChoiceOptionSpec, ComponentSpec } from '../catalog/components'
import type { UISpec } from '../catalog/spec'
import { i18nFor, type LiteracyProfile, type Locale, NUMBER_DEFAULTS, type QuestionNode, UNSURE_CODE } from '../contract/node'
import { FEATURES } from '../config/features'
import { FALLBACK_PICTOGRAM, defaultPictogramFor } from '../pictograms/bank'
import { selectComponentFamily } from '../rules/selectComponentFamily'
import { UI_STRINGS, unitLabel, unsureLabelFor } from '../uiStrings/uiStrings'
import { defaultRegionFor } from '../pictograms/bodyRegions'

export type TemplateOptions = {
  /** Variación de presentación permitida (la usa el MockClient para parecerse a un LLM). */
  /** Para PictogramChoice se usa solo si está entre los layouts que permite la familia. */
  layout?: 'list' | 'grid' | 'scroll'
  reverseOptions?: boolean
  rephrase?: string
}

export function buildTemplateComponents(
  node: QuestionNode,
  locale: Locale,
  profile: LiteracyProfile,
  opts: TemplateOptions = {},
): ComponentSpec[] {
  const family = selectComponentFamily(node, profile)
  const i18n = i18nFor(node, locale)
  const ui = UI_STRINGS[locale]
  const minTarget = profile === 'low' ? 72 : 56

  const option = (code: string, label: string): ChoiceOptionSpec => ({
    code,
    label,
    pictogram_id: defaultPictogramFor(code) ?? FALLBACK_PICTOGRAM,
    ...(FEATURES.audio ? { audio_text: label } : {}),
  })
  const unsure = node.allow_unsure ? option(UNSURE_CODE, unsureLabelFor(i18n.unsure_label, locale)) : undefined
  const unsureOption = unsure ? { ...unsure, code: UNSURE_CODE } : undefined
  let choices = node.options.map(({ code }) => option(code, i18n.options[code] ?? code))
  if (opts.reverseOptions) choices = [...choices].reverse()
  if (unsure) choices.push(unsure)

  const comps: ComponentSpec[] = [{ type: 'ProgressDots', id: 'progress' }]
  comps.push(
    node.critical
      ? { type: 'DangerAlert', id: 'question', text: i18n.text }
      : { type: 'TextBlock', id: 'question', role: 'question', text: i18n.text },
  )
  if (FEATURES.audio) comps.push({ type: 'AudioPrompt', id: 'audio', text: i18n.text })

  switch (family.answer_component) {
    case 'YesNoUnsure':
      comps.push({ type: 'YesNoUnsure', id: 'answer', options: choices, min_target_px: minTarget })
      break
    case 'FacesScale':
      comps.push({ type: 'FacesScale', id: 'answer', options: choices, min_target_px: minTarget })
      break
    case 'PictogramChoice':
      comps.push({
        type: 'PictogramChoice',
        id: 'answer',
        layout: pickLayout(family.layouts, profile, opts.layout),
        options: choices,
        min_target_px: minTarget,
      })
      break
    case 'NumberStepper': {
      const cfg = { ...NUMBER_DEFAULTS, ...node.answer_config }
      comps.push({
        type: 'NumberStepper',
        id: 'answer',
        min: cfg.min,
        max: cfg.max,
        step: cfg.step,
        ...(node.answer_config?.decimals ? { decimals: node.answer_config.decimals } : {}),
        ...(node.answer_config?.unit ? { unit_label: unitLabel(locale, node.answer_config.unit) } : {}),
        ...(unsureOption ? { unsure_option: { ...unsureOption, code: UNSURE_CODE } } : {}),
        min_target_px: minTarget,
      })
      break
    }
    case 'TemperatureInput': {
      const cfg = { ...NUMBER_DEFAULTS, ...node.answer_config }
      comps.push({
        type: 'TemperatureInput',
        id: 'answer',
        min: cfg.min,
        max: cfg.max,
        step: cfg.step,
        decimals: node.answer_config?.decimals ?? 0,
        unit_label: unitLabel(locale, 'celsius'),
        ...(unsureOption ? { unsure_option: { ...unsureOption, code: UNSURE_CODE } } : {}),
        min_target_px: minTarget,
      })
      break
    }
    case 'MultiChoice':
      comps.push({
        type: 'MultiChoice',
        id: 'answer',
        layout: opts.layout === 'grid' ? 'grid' : opts.layout === 'list' || profile === 'low' ? 'list' : 'grid',
        options: choices,
        exclusive_codes: node.answer_config?.exclusive_codes ?? [],
        hint_label: ui.multi_hint,
        submit_label: ui.multi_done,
        min_target_px: minTarget,
      })
      break
    case 'BodyMap':
      comps.push({
        type: 'BodyMap',
        id: 'answer',
        options: node.options.map(({ code }) => ({
          code,
          label: i18n.options[code] ?? code,
          region: defaultRegionFor(code) ?? 'chest',
          ...(FEATURES.audio ? { audio_text: i18n.options[code] ?? code } : {}),
        })),
        hint_label: ui.body_hint,
        ...(unsureOption ? { unsure_option: { ...unsureOption, code: UNSURE_CODE } } : {}),
        min_target_px: minTarget,
      })
      break
    case 'ObservationScale':
      comps.push({
        type: 'ObservationScale',
        id: 'answer',
        presentation: opts.layout === 'grid' || profile === 'standard' ? 'all' : 'stepper',
        items: (node.answer_config?.items ?? []).map((it) => ({
          item_id: it.item_id,
          label: i18n.options[it.item_id] ?? it.item_id,
          pictogram_id: defaultPictogramFor(it.item_id) ?? FALLBACK_PICTOGRAM,
          options: it.codes.map((code) => {
            const pic = defaultPictogramFor(code)
            return { code, label: i18n.options[code] ?? code, ...(pic ? { pictogram_id: pic } : {}) }
          }),
        })),
        next_label: ui.next,
        back_label: ui.back,
        submit_label: ui.multi_done,
        ...(unsureOption ? { unsure_option: { ...unsureOption, code: UNSURE_CODE } } : {}),
        min_target_px: minTarget,
      })
      break
    case 'RulerScrubber': {
      const cfg = { ...NUMBER_DEFAULTS, ...node.answer_config }
      comps.push({
        type: 'RulerScrubber',
        id: 'answer',
        min: cfg.min,
        max: cfg.max,
        step: cfg.step,
        unit_label: unitLabel(locale, 'cm'),
        ...(unsureOption ? { unsure_option: { ...unsureOption, code: UNSURE_CODE } } : {}),
        min_target_px: minTarget,
      })
      break
    }
    case 'AgeInput':
      comps.push({
        type: 'AgeInput',
        id: 'answer',
        mode: node.answer_config?.age_mode ?? 'years_months',
        ...(unsureOption ? { unsure_option: { ...unsureOption, code: UNSURE_CODE } } : {}),
        min_target_px: minTarget,
      })
      break
    case 'FreeText':
      comps.push({
        type: 'FreeText',
        id: 'answer',
        voice: true,
        ...(unsureOption ? { unsure_option: { ...unsureOption, code: UNSURE_CODE } } : {}),
        min_target_px: minTarget,
      })
      break
    case 'CountTimer':
      comps.push({
        type: 'CountTimer',
        id: 'answer',
        duration_s: node.answer_config?.duration_s ?? 0,
        ...(unsureOption ? { unsure_option: { ...unsureOption, code: UNSURE_CODE } } : {}),
        min_target_px: minTarget,
      })
      break
  }

  if (node.critical) {
    comps.push({
      type: 'ConfirmReadback',
      id: 'confirm',
      prompt_label: ui.confirm_prompt,
      confirm_label: ui.confirm_yes,
      change_label: ui.confirm_change,
    })
  }
  comps.push({
    type: 'HelpButton',
    id: 'help',
    action: 'rephrase',
    label: ui.help,
    rephrase_text: opts.rephrase ?? i18n.text,
    generated: opts.rephrase !== undefined,
  })
  return comps
}

/** Layout de PictogramChoice: el pedido si la familia lo permite; si no, "list" para low o el primero permitido. */
function pickLayout(allowed: ('list' | 'grid' | 'scroll')[], profile: LiteracyProfile, wanted?: 'list' | 'grid' | 'scroll') {
  if (wanted && allowed.includes(wanted)) return wanted
  if (profile === 'low' && allowed.includes('list')) return 'list'
  return allowed[0] ?? 'list'
}

export function buildTemplateSpec(node: QuestionNode, locale: Locale, profile: LiteracyProfile): UISpec {
  return {
    node_id: node.node_id,
    locale,
    literacy_profile: profile,
    components: buildTemplateComponents(node, locale, profile),
    generated_by: 'template',
  }
}
