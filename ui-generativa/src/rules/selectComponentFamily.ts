/**
 * selectComponentFamily: REGLAS DETERMINÍSTICAS (código normal, sin LLM).
 *
 * ▶ Para revisión del equipo clínico.
 *
 * Dado un nodo, decide:
 *   1. Quién responde en la práctica (`effective_respondent`).
 *   2. Qué componente captura la respuesta (`answer_component`). El LLM NO puede cambiarlo.
 *   3. Qué componentes son obligatorios y cuáles están permitidos en la pantalla.
 *
 * Esta función NO decide urgencia, NO interpreta síntomas y NO conoce umbrales clínicos.
 * Solo traduce atributos del nodo (answer_type, respondent, edad, critical) en forma de UI.
 *
 * Supuestos a validar (marcados con ⚠️ REVISAR):
 *   - SELF_REPORT_MIN_AGE_MONTHS = 60: debajo de 5 años, el niño/a no responde solo/a;
 *     responde el cuidador. Es un supuesto de UX/desarrollo, no un umbral clínico.
 *   - LAYOUT_LIMITS (V2): 2–3 opciones en lista, 4–8 en grilla (o lista), más de 8 en
 *     lista con scroll; FacesScale solo con hasta 11 opciones. Son límites de layout.
 */
import type { AnswerComponentType, ComponentType, PictogramLayout } from '../catalog/components'
import { FEATURES } from '../config/features'
import type { LiteracyProfile, QuestionNode, Respondent } from '../contract/node'

/** ⚠️ REVISAR: edad mínima (meses) para que el niño/a responda por sí mismo/a. */
export const SELF_REPORT_MIN_AGE_MONTHS = 60

/** Límites de layout (no clínicos). */
export const LAYOUT_LIMITS = { listMax: 3, gridMax: 8, facesMax: 11 } as const

/** Layouts permitidos para PictogramChoice según la cantidad de opciones del nodo. */
export function allowedLayouts(optionCount: number): PictogramLayout[] {
  if (optionCount <= LAYOUT_LIMITS.listMax) return ['list']
  if (optionCount <= LAYOUT_LIMITS.gridMax) return ['grid', 'list']
  return ['scroll']
}

export type ComponentFamily = {
  effective_respondent: Exclude<Respondent, 'child'> | 'child'
  answer_component: AnswerComponentType
  /** Solo para PictogramChoice: layouts válidos (el primero es el de la plantilla). */
  layouts: PictogramLayout[]
  /** Tienen que aparecer en la spec (el validador lo exige). */
  required: ComponentType[]
  /** Pueden aparecer. Cualquier otro tipo del catálogo se rechaza para este nodo. */
  allowed: ComponentType[]
  /** Por qué se eligió esta familia, en lenguaje llano (para logs y revisión). */
  reasons: string[]
}

/** Componentes de soporte que pueden acompañar a cualquier pregunta. */
const alwaysAllowed = (): ComponentType[] => [
  'TextBlock',
  ...(FEATURES.audio ? (['AudioPrompt'] as const) : []),
  'HelpButton',
  'ProgressDots',
  'ConfirmReadback',
]

export function selectComponentFamily(node: QuestionNode, profile: LiteracyProfile): ComponentFamily {
  const reasons: string[] = []

  // 1) Quién responde.
  //    Si el nodo pide que responda el niño/a pero es menor que la edad mínima de
  //    autorreporte, responde el cuidador.
  let effective_respondent: ComponentFamily['effective_respondent'] = node.respondent
  if (node.respondent === 'child' && node.child_age_months < SELF_REPORT_MIN_AGE_MONTHS) {
    effective_respondent = 'caregiver'
    reasons.push(
      `respondent=child pero edad ${node.child_age_months} meses < ${SELF_REPORT_MIN_AGE_MONTHS}: responde el cuidador`,
    )
  }

  // 2) Componente de respuesta según answer_type.
  let answer_component: AnswerComponentType
  switch (node.answer_type) {
    case 'single_choice': {
      // Sí/No solo si los códigos son exactamente "yes" y "no" (en cualquier orden).
      const codes = node.options.map((o) => o.code).sort()
      if (codes.length === 2 && codes[0] === 'no' && codes[1] === 'yes') {
        answer_component = 'YesNoUnsure'
        reasons.push('single_choice con códigos yes/no: YesNoUnsure')
      } else {
        answer_component = 'PictogramChoice'
        reasons.push(`single_choice con ${codes.length} opciones: PictogramChoice (${allowedLayouts(codes.length).join(' o ')})`)
      }
      break
    }
    case 'scale': {
      // Escala de caras SOLO si responde el propio niño/a (ya con la edad aplicada).
      // Si responde un adulto, se muestra como opciones con pictograma.
      if (effective_respondent === 'child' && node.options.length <= LAYOUT_LIMITS.facesMax) {
        answer_component = 'FacesScale'
        reasons.push('scale respondida por el niño/a (>= edad mínima): FacesScale')
      } else if (effective_respondent === 'child') {
        answer_component = 'PictogramChoice'
        reasons.push(`scale con ${node.options.length} opciones (> ${LAYOUT_LIMITS.facesMax}): lista en vez de caras`)
      } else {
        answer_component = 'PictogramChoice'
        reasons.push('scale respondida por un adulto: PictogramChoice')
      }
      break
    }
    case 'number':
      // La unidad define la presentación: temperatura -> termómetro, cm -> regla; una edad -> AgeInput.
      if (node.answer_config?.age_mode) {
        answer_component = 'AgeInput'
        reasons.push(`number con age_mode=${node.answer_config.age_mode}: AgeInput`)
      } else if (node.answer_config?.unit === 'celsius') {
        answer_component = 'TemperatureInput'
        reasons.push('number con unit=celsius: TemperatureInput')
      } else if (node.answer_config?.unit === 'cm') {
        answer_component = 'RulerScrubber'
        reasons.push('number con unit=cm: RulerScrubber (regla)')
      } else {
        answer_component = 'NumberStepper'
        reasons.push(`number${node.answer_config?.unit ? ` en ${node.answer_config.unit}` : ''}: NumberStepper`)
      }
      break
    case 'multi_choice':
      answer_component = 'MultiChoice'
      reasons.push('multi_choice: MultiChoice (marcar varias)')
      break
    case 'observation_scale':
      // Escala observacional (p. ej. FLACC): la UI solo captura un código por ítem.
      answer_component = 'ObservationScale'
      reasons.push('observation_scale: ObservationScale (un código por ítem, sin puntaje)')
      if (node.respondent !== 'health_worker')
        // ⚠️ REVISAR: FLACC está validada para observación por personal de salud.
        reasons.push(`⚠️ escala observacional con respondent=${node.respondent}: revisar si está validada para ese uso`)
      break
    case 'body_location':
      answer_component = 'BodyMap'
      reasons.push('body_location: BodyMap (silueta + lista)')
      break
    case 'free_text':
      answer_component = 'FreeText'
      reasons.push('free_text: FreeText (texto crudo, sin interpretar)')
      break
    case 'count_timer':
      // El conteo lo hace siempre un adulto. La UI solo captura el número: no aplica umbrales.
      answer_component = 'CountTimer'
      if (effective_respondent === 'child') {
        effective_respondent = 'caregiver'
        reasons.push('count_timer: el conteo lo hace el cuidador')
      }
      reasons.push('count_timer: CountTimer')
      break
  }

  // 3) Obligatorios y permitidos.
  const required: ComponentType[] = [answer_component, 'HelpButton']
  // La pregunta siempre tiene que estar escrita: TextBlock, o DangerAlert si es crítica.
  required.push(node.critical ? 'DangerAlert' : 'TextBlock')
  if (node.critical) {
    // Signo de peligro: confirmación obligatoria (y audio, si está habilitado).
    required.push('ConfirmReadback')
    if (FEATURES.audio) required.push('AudioPrompt')
    reasons.push(FEATURES.audio ? 'critical: DangerAlert + AudioPrompt + audio por opción + ConfirmReadback' : 'critical: DangerAlert + ConfirmReadback')
  } else if (profile === 'low' && FEATURES.audio) {
    // Baja alfabetización: siempre con alternativa de audio.
    required.push('AudioPrompt')
    reasons.push('literacy_profile=low: AudioPrompt obligatorio')
  }

  const allowed = [...alwaysAllowed(), answer_component, ...(node.critical ? (['DangerAlert'] as const) : [])]

  const layouts = answer_component === 'PictogramChoice' ? allowedLayouts(node.options.length) : []
  return { effective_respondent, answer_component, layouts, required: unique(required), allowed: unique(allowed), reasons }
}

const unique = <T>(xs: T[]): T[] => [...new Set(xs)]
