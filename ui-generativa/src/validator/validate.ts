/**
 * VALIDADOR: el corazón del sistema. Ninguna spec llega al render sin pasar por acá.
 *
 * Reglas (cada error lleva su código para que el LLM pueda corregir en el reintento):
 *   SCHEMA  La spec no cumple el schema Zod del catálogo.
 *   CONTEXT node_id / locale / literacy_profile no coinciden con lo pedido.
 *   FAMILY  Componentes fuera de la familia que eligió selectComponentFamily, faltantes,
 *           más de un componente de respuesta, o ids repetidos.
 *   PARAMS  min/max/step, duración, decimales, modo de edad o layout distintos de los del nodo/familia.
 *   R1  El conjunto de códigos no es EXACTAMENTE el del nodo (sin sobrantes, faltantes ni duplicados).
 *   R2  allow_unsure=true y falta "no sé".
 *   R3  pictogram_id fuera del banco aprobado.
 *   R4  critical=true sin AudioPrompt o sin audio en alguna opción.
 *   R5  Texto visible que no sale de i18n del nodo ni de los textos de UI aprobados
 *       (excepción: HelpButton.rephrase_text con generated=true).
 *   R6  Componente fuera del catálogo, o HTML / markdown / URLs en cualquier prop.
 *   R7  Área táctil < 48px, o falta alternativa de audio.
 */
import { ANSWER_COMPONENTS, type AnswerComponentType, type ComponentSpec, ComponentSpecSchema, COMPONENT_TYPES } from '../catalog/components'
import { type UISpec, UISpecSchema } from '../catalog/spec'
import { type LiteracyProfile, type Locale, NUMBER_DEFAULTS, type QuestionNode, UNSURE_CODE } from '../contract/node'
import { FEATURES } from '../config/features'
import { defaultRegionFor, isApprovedRegion } from '../pictograms/bodyRegions'
import { isApprovedPictogram } from '../pictograms/bank'
import { unitLabel } from '../uiStrings/uiStrings'
import { selectComponentFamily } from '../rules/selectComponentFamily'
import { UI_STRINGS, unsureLabelFor } from '../uiStrings/uiStrings'

export const MIN_TARGET_PX = 48
export const MAX_REPHRASE_CHARS = 240

export type RuleCode = 'SCHEMA' | 'CONTEXT' | 'FAMILY' | 'PARAMS' | 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R7'
export type ValidationError = { rule: RuleCode; path: string; message: string }
export type ValidationResult = { ok: true; spec: UISpec } | { ok: false; errors: ValidationError[] }

export type ValidationContext = { node: QuestionNode; locale: Locale; profile: LiteracyProfile }

export function validateSpec(candidate: unknown, ctx: ValidationContext): ValidationResult {
  const errors: ValidationError[] = []

  // R6 (contenido): se revisa sobre el objeto crudo, antes del schema, para que
  // también aparezca aunque la spec tenga otros problemas.
  scanStrings(candidate, '', errors)

  const parsed = UISpecSchema.safeParse(candidate)
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const path = issue.path.join('.')
      const unknownType = issue.code === 'invalid_union' && path.endsWith('.type') ? true : isUnknownComponent(candidate, issue.path)
      errors.push({
        rule: unknownType ? 'R6' : 'SCHEMA',
        path,
        message: unknownType ? `Componente fuera del catálogo. Tipos válidos: ${COMPONENT_TYPES.join(', ')}` : issue.message,
      })
    }
    return { ok: false, errors }
  }

  const spec = parsed.data
  if (!ctx.node.i18n[ctx.locale]) {
    errors.push({ rule: 'CONTEXT', path: 'locale', message: `El nodo no tiene textos para "${ctx.locale}"` })
    return { ok: false, errors }
  }
  const { node, locale, profile } = ctx
  const family = selectComponentFamily(node, profile)

  // CONTEXT
  if (spec.node_id !== node.node_id) errors.push({ rule: 'CONTEXT', path: 'node_id', message: `Debe ser "${node.node_id}"` })
  if (spec.locale !== locale) errors.push({ rule: 'CONTEXT', path: 'locale', message: `Debe ser "${locale}"` })
  if (spec.literacy_profile !== profile)
    errors.push({ rule: 'CONTEXT', path: 'literacy_profile', message: `Debe ser "${profile}"` })

  // FAMILY
  const types = spec.components.map((c) => c.type)
  const ids = spec.components.map((c) => c.id)
  const dupIds = ids.filter((id, i) => ids.indexOf(id) !== i)
  if (dupIds.length) errors.push({ rule: 'FAMILY', path: 'components', message: `ids repetidos: ${[...new Set(dupIds)].join(', ')}` })
  spec.components.forEach((c, i) => {
    if (!family.allowed.includes(c.type))
      errors.push({
        rule: 'FAMILY',
        path: `components.${i}`,
        message: `${c.type} no está permitido para este nodo. Permitidos: ${family.allowed.join(', ')}`,
      })
  })
  const answerComps = spec.components.filter((c): c is Extract<ComponentSpec, { type: AnswerComponentType }> =>
    (ANSWER_COMPONENTS as readonly string[]).includes(c.type),
  )
  if (answerComps.length !== 1)
    errors.push({
      rule: 'FAMILY',
      path: 'components',
      message: `Tiene que haber exactamente 1 componente de respuesta (${family.answer_component}); hay ${answerComps.length}`,
    })
  for (const t of family.required) {
    if (!types.includes(t)) {
      // Los faltantes que tienen regla propia se reportan con esa regla.
      const rule: RuleCode = t === 'AudioPrompt' ? (node.critical ? 'R4' : 'R7') : 'FAMILY'
      errors.push({ rule, path: 'components', message: `Falta ${t} (obligatorio para este nodo)` })
    }
  }
  for (const t of ['TextBlock', 'DangerAlert', 'AudioPrompt', 'HelpButton', 'ConfirmReadback', 'ProgressDots'] as const) {
    if (types.filter((x) => x === t).length > 1)
      errors.push({ rule: 'FAMILY', path: 'components', message: `${t} aparece más de una vez` })
  }

  // Por componente
  spec.components.forEach((c, i) => componentChecks(c, `components.${i}`, ctx, errors))

  return errors.length ? { ok: false, errors } : { ok: true, spec }
}


/** Chequeos de UN componente (R1-R5, R7, PARAMS). Los usa la spec completa y la validación en vivo. */
function componentChecks(c: ComponentSpec, p: string, ctx: ValidationContext, errors: ValidationError[]) {
  const { node, locale, profile } = ctx
  const i18n = node.i18n[locale]
  if (!i18n) {
    errors.push({ rule: 'CONTEXT', path: p, message: `El nodo no tiene textos para "${locale}"` })
    return
  }
  const ui = UI_STRINGS[locale]
  const nodeCodes = node.options.map((o) => o.code)
  // "No sé": la etiqueta propia del nodo si la trae; si no, la de UI.
  const optCtx = { node, nodeCodes, i18nOptions: i18n.options, unsureLabel: unsureLabelFor(i18n.unsure_label, locale) }
  const questionText = i18n.text
  {
    switch (c.type) {
      case 'TextBlock':
      case 'AudioPrompt':
      case 'DangerAlert':
        if (c.text !== questionText)
          errors.push({ rule: 'R5', path: `${p}.text`, message: `Tiene que ser exactamente el texto i18n: "${questionText}"` })
        break
      case 'HelpButton':
        if (c.label !== ui.help) errors.push({ rule: 'R5', path: `${p}.label`, message: `Tiene que ser "${ui.help}"` })
        if (!c.generated && c.rephrase_text !== questionText)
          errors.push({
            rule: 'R5',
            path: `${p}.rephrase_text`,
            message: 'Con generated=false tiene que ser el texto i18n. Si lo escribiste vos, marcá generated=true',
          })
        if (c.generated && (c.rephrase_text.trim().length === 0 || c.rephrase_text.length > MAX_REPHRASE_CHARS))
          errors.push({ rule: 'R5', path: `${p}.rephrase_text`, message: `Entre 1 y ${MAX_REPHRASE_CHARS} caracteres` })
        break
      case 'ConfirmReadback':
        if (c.prompt_label !== ui.confirm_prompt)
          errors.push({ rule: 'R5', path: `${p}.prompt_label`, message: `Tiene que ser "${ui.confirm_prompt}"` })
        if (c.confirm_label !== ui.confirm_yes)
          errors.push({ rule: 'R5', path: `${p}.confirm_label`, message: `Tiene que ser "${ui.confirm_yes}"` })
        if (c.change_label !== ui.confirm_change)
          errors.push({ rule: 'R5', path: `${p}.change_label`, message: `Tiene que ser "${ui.confirm_change}"` })
        break
      case 'YesNoUnsure':
      case 'PictogramChoice':
      case 'FacesScale':
        checkTarget(c.min_target_px, p, errors)
        checkOptions(c.options, `${p}.options`, optCtx, errors)
        if (c.type === 'PictogramChoice') {
          const layouts = selectComponentFamily(node, profile).layouts
          if (!layouts.includes(c.layout))
            errors.push({ rule: 'PARAMS', path: `${p}.layout`, message: `Con ${nodeCodes.length} opciones el layout tiene que ser: ${layouts.join(' o ')}` })
        }
        break
      case 'RulerScrubber': {
        checkTarget(c.min_target_px, p, errors)
        const cfg = { ...NUMBER_DEFAULTS, ...node.answer_config }
        if (c.min !== cfg.min || c.max !== cfg.max || c.step !== cfg.step)
          errors.push({ rule: 'PARAMS', path: p, message: `min/max/step tienen que ser ${cfg.min}/${cfg.max}/${cfg.step}` })
        checkMeasure(c, p, ctx, errors)
        checkOptions(c.unsure_option ? [c.unsure_option] : [], `${p}.unsure_option`, optCtx, errors)
        break
      }
      case 'AgeInput':
        checkTarget(c.min_target_px, p, errors)
        if (c.mode !== node.answer_config?.age_mode)
          errors.push({ rule: 'PARAMS', path: `${p}.mode`, message: `Tiene que ser ${node.answer_config?.age_mode}` })
        checkOptions(c.unsure_option ? [c.unsure_option] : [], `${p}.unsure_option`, optCtx, errors)
        break
      case 'FreeText':
        checkTarget(c.min_target_px, p, errors)
        checkOptions(c.unsure_option ? [c.unsure_option] : [], `${p}.unsure_option`, optCtx, errors)
        break
      case 'NumberStepper': {
        checkTarget(c.min_target_px, p, errors)
        const cfg = { ...NUMBER_DEFAULTS, ...node.answer_config }
        if (c.min !== cfg.min || c.max !== cfg.max || c.step !== cfg.step)
          errors.push({ rule: 'PARAMS', path: p, message: `min/max/step tienen que ser ${cfg.min}/${cfg.max}/${cfg.step}` })
        checkMeasure(c, p, ctx, errors)
        checkOptions(c.unsure_option ? [c.unsure_option] : [], `${p}.unsure_option`, optCtx, errors)
        break
      }
      case 'TemperatureInput': {
        checkTarget(c.min_target_px, p, errors)
        const cfg = { ...NUMBER_DEFAULTS, ...node.answer_config }
        if (c.min !== cfg.min || c.max !== cfg.max || c.step !== cfg.step)
          errors.push({ rule: 'PARAMS', path: p, message: `min/max/step tienen que ser ${cfg.min}/${cfg.max}/${cfg.step}` })
        checkMeasure(c, p, ctx, errors)
        checkOptions(c.unsure_option ? [c.unsure_option] : [], `${p}.unsure_option`, optCtx, errors)
        break
      }
      case 'MultiChoice': {
        checkTarget(c.min_target_px, p, errors)
        checkOptions(c.options, `${p}.options`, optCtx, errors)
        const expected = [...(node.answer_config?.exclusive_codes ?? [])].sort().join(',')
        if ([...c.exclusive_codes].sort().join(',') !== expected)
          errors.push({ rule: 'PARAMS', path: `${p}.exclusive_codes`, message: `Tienen que ser exactamente: [${expected}]` })
        if (c.hint_label !== ui.multi_hint) errors.push({ rule: 'R5', path: `${p}.hint_label`, message: `Tiene que ser "${ui.multi_hint}"` })
        if (c.submit_label !== ui.multi_done) errors.push({ rule: 'R5', path: `${p}.submit_label`, message: `Tiene que ser "${ui.multi_done}"` })
        break
      }
      case 'BodyMap': {
        checkTarget(c.min_target_px, p, errors)
        // Códigos y etiquetas: mismas reglas que una elección (R1, R2, R5). Pictograma = región.
        const asChoices = [...c.options.map((o) => ({ ...o, pictogram_id: '__region__' })), ...(c.unsure_option ? [c.unsure_option] : [])]
        const before = errors.length
        checkOptions(asChoices, `${p}.options`, optCtx, errors)
        // El chequeo de pictogramas no aplica a regiones: se reemplaza por el de regiones.
        for (let k = errors.length - 1; k >= before; k--) if (errors[k]!.rule === 'R3' && errors[k]!.message.includes('__region__')) errors.splice(k, 1)
        c.options.forEach((o, j) => {
          if (!isApprovedRegion(o.region))
            errors.push({ rule: 'R3', path: `${p}.options.${j}.region`, message: `"${o.region}" no es una región aprobada del mapa del cuerpo` })
          const def = defaultRegionFor(o.code)
          if (def && o.region !== def)
            errors.push({ rule: 'R3', path: `${p}.options.${j}.region`, message: `El código "${o.code}" va en la región "${def}"` })
        })
        if (c.hint_label !== ui.body_hint) errors.push({ rule: 'R5', path: `${p}.hint_label`, message: `Tiene que ser "${ui.body_hint}"` })
        break
      }
      case 'ObservationScale': {
        checkTarget(c.min_target_px, p, errors)
        const items = node.answer_config?.items ?? []
        // Ítems: los mismos del nodo, en el mismo orden.
        const got = c.items.map((i) => i.item_id).join(',')
        const want = items.map((i) => i.item_id).join(',')
        if (got !== want) errors.push({ rule: 'R1', path: `${p}.items`, message: `Los ítems tienen que ser exactamente [${want}], en ese orden` })
        c.items.forEach((it, k) => {
          const ip = `${p}.items.${k}`
          const def = items.find((i) => i.item_id === it.item_id)
          if (it.label !== i18n.options[it.item_id])
            errors.push({ rule: 'R5', path: `${ip}.label`, message: `El título del ítem tiene que ser "${i18n.options[it.item_id] ?? '?'}"` })
          if (!isApprovedPictogram(it.pictogram_id))
            errors.push({ rule: 'R3', path: `${ip}.pictogram_id`, message: `"${it.pictogram_id}" no existe en el banco aprobado` })
          const codes = it.options.map((o) => o.code)
          if (def && (codes.length !== def.codes.length || codes.some((cd) => !def.codes.includes(cd)) || new Set(codes).size !== codes.length))
            errors.push({ rule: 'R1', path: `${ip}.options`, message: `Los códigos del ítem tienen que ser exactamente [${def.codes.join(', ')}]` })
          it.options.forEach((o, j) => {
            if (o.pictogram_id !== undefined && !isApprovedPictogram(o.pictogram_id))
              errors.push({ rule: 'R3', path: `${ip}.options.${j}.pictogram_id`, message: `"${o.pictogram_id}" no existe en el banco aprobado` })
            if (o.label !== i18n.options[o.code])
              errors.push({ rule: 'R5', path: `${ip}.options.${j}.label`, message: `La etiqueta de "${o.code}" tiene que ser "${i18n.options[o.code] ?? '?'}"` })
          })
        })
        if (node.allow_unsure && !c.unsure_option) errors.push({ rule: 'R2', path: `${p}.unsure_option`, message: `allow_unsure=true: falta la opción "${UNSURE_CODE}"` })
        if (!node.allow_unsure && c.unsure_option) errors.push({ rule: 'R1', path: `${p}.unsure_option`, message: 'allow_unsure=false: no va "no sé"' })
        if (c.unsure_option && c.unsure_option.label !== ui.unsure) errors.push({ rule: 'R5', path: `${p}.unsure_option.label`, message: `Tiene que ser "${ui.unsure}"` })
        if (c.unsure_option && !isApprovedPictogram(c.unsure_option.pictogram_id)) errors.push({ rule: 'R3', path: `${p}.unsure_option.pictogram_id`, message: 'Pictograma no aprobado' })
        for (const [k, v] of [['next_label', ui.next], ['back_label', ui.back], ['submit_label', ui.multi_done]] as const)
          if (c[k] !== v) errors.push({ rule: 'R5', path: `${p}.${k}`, message: `Tiene que ser "${v}"` })
        break
      }
      case 'CountTimer':
        checkTarget(c.min_target_px, p, errors)
        if (c.duration_s !== node.answer_config?.duration_s)
          errors.push({ rule: 'PARAMS', path: `${p}.duration_s`, message: `Tiene que ser ${node.answer_config?.duration_s}` })
        checkOptions(c.unsure_option ? [c.unsure_option] : [], `${p}.unsure_option`, optCtx, errors)
        break
      case 'ProgressDots':
        break
    }
  }
}

/** Unidad y decimales de una medición: tienen que ser los del nodo, con la etiqueta aprobada. */
function checkMeasure(c: { decimals?: number; unit_label?: string }, p: string, ctx: ValidationContext, errors: ValidationError[]) {
  const unit = ctx.node.answer_config?.unit
  const decimals = ctx.node.answer_config?.decimals ?? 0
  if ((c.decimals ?? 0) !== decimals) errors.push({ rule: 'PARAMS', path: `${p}.decimals`, message: `Tiene que ser ${decimals}` })
  const expected = unit ? unitLabel(ctx.locale, unit) : undefined
  if (c.unit_label !== expected)
    errors.push({ rule: 'R5', path: `${p}.unit_label`, message: expected ? `Tiene que ser "${expected}"` : 'Este nodo no tiene unidad: omití unit_label' })
}

type OptionLike = { code: string; label: string; pictogram_id: string; audio_text?: string }

function checkOptions(
  options: OptionLike[],
  path: string,
  ctx: { node: QuestionNode; nodeCodes: string[]; i18nOptions: Record<string, string>; unsureLabel: string },
  errors: ValidationError[],
) {
  const { node, nodeCodes, i18nOptions, unsureLabel } = ctx
  const got = options.map((o) => o.code)

  // R1: conjunto exacto de códigos, sin duplicados.
  const dups = got.filter((c, i) => got.indexOf(c) !== i)
  if (dups.length) errors.push({ rule: 'R1', path, message: `Códigos duplicados: ${[...new Set(dups)].join(', ')}` })
  const missing = nodeCodes.filter((c) => !got.includes(c))
  if (missing.length) errors.push({ rule: 'R1', path, message: `Faltan códigos del nodo: ${missing.join(', ')}` })
  const allowedCodes = node.allow_unsure ? [...nodeCodes, UNSURE_CODE] : nodeCodes
  const extra = got.filter((c) => !allowedCodes.includes(c))
  if (extra.length) errors.push({ rule: 'R1', path, message: `Códigos que no existen en el nodo: ${[...new Set(extra)].join(', ')}` })

  // R2: "no sé" obligatorio si allow_unsure.
  if (node.allow_unsure && !got.includes(UNSURE_CODE))
    errors.push({ rule: 'R2', path, message: `allow_unsure=true: falta la opción "${UNSURE_CODE}" ("${unsureLabel}")` })

  options.forEach((o, j) => {
    const op = `${path}.${j}`
    // R3: pictograma del banco.
    if (!isApprovedPictogram(o.pictogram_id))
      errors.push({ rule: 'R3', path: `${op}.pictogram_id`, message: `"${o.pictogram_id}" no existe en el banco aprobado` })
    // R5: la etiqueta es la aprobada PARA ESE código (no solo "algún" texto aprobado).
    const expected = o.code === UNSURE_CODE ? unsureLabel : i18nOptions[o.code]
    if (expected !== undefined && o.label !== expected)
      errors.push({ rule: 'R5', path: `${op}.label`, message: `La etiqueta de "${o.code}" tiene que ser "${expected}"` })
    if (o.audio_text !== undefined && o.audio_text !== o.label)
      errors.push({ rule: 'R5', path: `${op}.audio_text`, message: 'audio_text tiene que ser igual a la etiqueta' })
    // R4: en preguntas críticas, cada opción tiene audio.
    if (FEATURES.audio && node.critical && !o.audio_text)
      errors.push({ rule: 'R4', path: `${op}.audio_text`, message: 'critical=true: cada opción necesita audio_text' })
  })
}

function checkTarget(px: number, path: string, errors: ValidationError[]) {
  if (!(px >= MIN_TARGET_PX))
    errors.push({ rule: 'R7', path: `${path}.min_target_px`, message: `Tiene que ser >= ${MIN_TARGET_PX}` })
}

// --- R6: HTML / markdown / URLs ------------------------------------------------

const FORBIDDEN: { re: RegExp; what: string }[] = [
  { re: /<\s*\/?\s*[a-z!][^>]*>/i, what: 'HTML' },
  { re: /&[a-z]+;|&#\d+;/i, what: 'entidades HTML' },
  { re: /\b(?:https?|ftp|javascript|data|file):/i, what: 'URL' },
  { re: /\bwww\.[a-z0-9-]+\./i, what: 'URL' },
  { re: /\b[a-z0-9-]+\.(?:com|org|net|io|ar|gov|app|dev)\b/i, what: 'dominio' },
  { re: /\[[^\]]*\]\([^)]*\)/, what: 'link markdown' },
  { re: /(\*\*|__|`|~~)/, what: 'markdown' },
  { re: /^\s*(#{1,6}\s|[-*+]\s|>\s|\d+\.\s)/m, what: 'markdown' },
]

export function scanStrings(value: unknown, path: string, errors: ValidationError[]) {
  if (typeof value === 'string') {
    for (const { re, what } of FORBIDDEN) {
      if (re.test(value)) {
        errors.push({ rule: 'R6', path, message: `No se permite ${what} en props: "${value.slice(0, 60)}"` })
        return
      }
    }
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => scanStrings(v, path ? `${path}.${i}` : String(i), errors))
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) scanStrings(v, path ? `${path}.${k}` : k, errors)
  }
}

function isUnknownComponent(candidate: unknown, issuePath: PropertyKey[]): boolean {
  if (issuePath[0] !== 'components' || typeof issuePath[1] !== 'number') return false
  const comp = (candidate as { components?: unknown[] })?.components?.[issuePath[1]]
  const type = (comp as { type?: unknown })?.type
  return typeof type !== 'string' || !(COMPONENT_TYPES as string[]).includes(type)
}

/**
 * Validación EN VIVO de un componente suelto (render por componente).
 * `accepted` son los componentes ya aceptados en esta pantalla: se chequean ids y
 * tipos repetidos y que haya un solo componente de respuesta.
 * La spec completa se vuelve a validar al final con validateSpec.
 */
export function validateComponent(
  candidate: unknown,
  ctx: ValidationContext,
  accepted: ComponentSpec[] = [],
): { ok: true; component: ComponentSpec } | { ok: false; errors: ValidationError[] } {
  const errors: ValidationError[] = []
  scanStrings(candidate, 'component', errors)
  const parsed = ComponentSpecSchema.safeParse(candidate)
  if (!parsed.success) {
    const type = (candidate as { type?: unknown })?.type
    const unknownType = typeof type !== 'string' || !(COMPONENT_TYPES as string[]).includes(type)
    if (unknownType) errors.push({ rule: 'R6', path: 'component.type', message: `Componente fuera del catálogo. Tipos válidos: ${COMPONENT_TYPES.join(', ')}` })
    else for (const issue of parsed.error.issues) errors.push({ rule: 'SCHEMA', path: ['component', ...issue.path].join('.'), message: issue.message })
    return { ok: false, errors }
  }
  const c = parsed.data
  const family = selectComponentFamily(ctx.node, ctx.profile)
  if (!family.allowed.includes(c.type))
    errors.push({ rule: 'FAMILY', path: 'component.type', message: `${c.type} no está permitido para este nodo. Permitidos: ${family.allowed.join(', ')}` })
  if (accepted.some((a) => a.id === c.id)) errors.push({ rule: 'FAMILY', path: 'component.id', message: `id repetido: ${c.id}` })
  const isAnswer = (t: string) => (ANSWER_COMPONENTS as readonly string[]).includes(t)
  if (isAnswer(c.type) && accepted.some((a) => isAnswer(a.type)))
    errors.push({ rule: 'FAMILY', path: 'component.type', message: 'Ya hay un componente de respuesta en esta pantalla' })
  if (!isAnswer(c.type) && accepted.some((a) => a.type === c.type))
    errors.push({ rule: 'FAMILY', path: 'component.type', message: `${c.type} ya está en la pantalla` })
  componentChecks(c, 'component', ctx, errors)
  return errors.length ? { ok: false, errors } : { ok: true, component: c }
}

/** Resumen legible de errores, para el prompt de reintento y los logs. */
export function formatErrors(errors: ValidationError[]): string {
  return errors.map((e) => `- [${e.rule}] ${e.path || '(raíz)'}: ${e.message}`).join('\n')
}
