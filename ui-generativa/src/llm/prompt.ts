/**
 * Prompt para el LLM. Le da SOLO lo que puede decidir (presentación) y todo lo que
 * tiene que copiar tal cual (textos, códigos, parámetros).
 */
import { COMPONENT_SCHEMAS } from '../catalog/components'
import { FEATURES } from '../config/features'
import { i18nFor, NUMBER_DEFAULTS, UNSURE_CODE } from '../contract/node'
import { PICTOGRAMS } from '../pictograms/bank'
import { UI_STRINGS, unitLabel, unsureLabelFor } from '../uiStrings/uiStrings'
import { BODY_REGIONS } from '../pictograms/bodyRegions'
import { formatErrors, MAX_REPHRASE_CHARS, MIN_TARGET_PX } from '../validator/validate'
import type { SpecRequest } from './types'

export const SYSTEM_PROMPT = `Sos el diseñador de pantallas de un chat de triage pediátrico para personas con baja alfabetización.
Recibís UNA pregunta ya aprobada por el equipo clínico y devolvés la especificación de UNA pantalla, en JSON, usando SOLO componentes del catálogo.

Qué podés decidir:
- El orden de los componentes y la agrupación visual (layout de PictogramChoice, solo entre "layouts_permitidos").
- El orden de las opciones (en escalas, de menor a mayor). "unsure" siempre al final.
- Qué pictograma del banco usar para cada opción.
- El texto de ayuda de HelpButton.rephrase_text: una reformulación simple (1 o 2 frases cortas, máx. ${MAX_REPHRASE_CHARS} caracteres) en el idioma del locale, usando SOLO la semilla de ayuda y el texto canónico. Marcá generated=true.

Qué NO podés hacer:
- No cambies, agregues ni quites códigos de respuesta. No traduzcas códigos.
- No cambies min/max/step, la duración del conteo, la unidad ni el modo de edad: se copian del nodo.
- No escribas textos propios salvo rephrase_text: todo otro texto se COPIA EXACTO de "textos_aprobados".
- No agregues síntomas, consejos, umbrales, diagnósticos ni urgencia.
- No uses HTML, markdown, emojis ni URLs.
- No uses componentes fuera de "componentes_permitidos".
- Tamaño táctil mínimo ${MIN_TARGET_PX}px (usá 64 o más si literacy_profile es "low").`

export function buildUserPrompt(req: SpecRequest): string {
  const { node, locale, profile, family } = req
  const i18n = i18nFor(node, locale)
  const ui = UI_STRINGS[locale]
  const optionCodes = node.options.map((o) => o.code)
  const ctx = {
    locale,
    literacy_profile: profile,
    pregunta: {
      node_id: node.node_id,
      answer_type: node.answer_type,
      critical: node.critical,
      allow_unsure: node.allow_unsure,
      quien_responde: family.effective_respondent,
      codigos: optionCodes,
      parametros:
        node.answer_type === 'number' && !node.answer_config?.age_mode
          ? { ...NUMBER_DEFAULTS, ...node.answer_config, decimals: node.answer_config?.decimals ?? 0 }
          : node.answer_type === 'observation_scale'
            ? { items: node.answer_config?.items ?? [] }
          : node.answer_type === 'multi_choice'
            ? { exclusive_codes: node.answer_config?.exclusive_codes ?? [] }
          : node.answer_type === 'count_timer'
            ? { duration_s: node.answer_config?.duration_s }
            : undefined,
      texto_canonico: node.canonical_text,
      semilla_de_ayuda: node.help.rephrase_seed ?? null,
    },
    textos_aprobados: {
      pregunta: i18n.text,
      opciones: Object.fromEntries(optionCodes.map((c) => [c, i18n.options[c]])),
      [UNSURE_CODE]: node.allow_unsure ? unsureLabelFor(i18n.unsure_label, locale) : undefined,
      help_label: ui.help,
      ...(node.answer_config?.unit ? { unidad: unitLabel(locale, node.answer_config.unit) } : {}),
      ...(node.answer_type === 'multi_choice' ? { multi_hint_label: ui.multi_hint, multi_submit_label: ui.multi_done } : {}),
      ...(node.answer_type === 'body_location' ? { body_hint_label: ui.body_hint } : {}),
      ...(node.answer_type === 'observation_scale'
        ? {
            titulos_de_items: Object.fromEntries((node.answer_config?.items ?? []).map((it) => [it.item_id, i18n.options[it.item_id]])),
            next_label: ui.next,
            back_label: ui.back,
            submit_label: ui.multi_done,
          }
        : {}),
      confirm_prompt_label: ui.confirm_prompt,
      confirm_label: ui.confirm_yes,
      change_label: ui.confirm_change,
    },
    componente_de_respuesta: family.answer_component,
    layouts_permitidos: family.layouts.length ? family.layouts : undefined,
    modo_de_edad: node.answer_config?.age_mode ?? undefined,
    componentes_obligatorios: family.required,
    componentes_permitidos: family.allowed.map((t) => ({ type: t, descripcion: COMPONENT_SCHEMAS[t].description })),
    reglas_extra: [
      node.critical
        ? `critical=true: usá DangerAlert (no TextBlock) para la pregunta${FEATURES.audio ? ' y poné audio_text en cada opción' : ''}.`
        : null,
      node.allow_unsure ? `allow_unsure=true: incluí la opción "${UNSURE_CODE}".` : `allow_unsure=false: NO incluyas "${UNSURE_CODE}".`,
      FEATURES.audio ? 'audio_text, si lo ponés, es igual a la etiqueta.' : 'No uses audio: no pongas AudioPrompt ni audio_text.',
    ].filter(Boolean),
    banco_de_pictogramas: PICTOGRAMS.map((p) => ({ id: p.id, concepto: p.concept[locale] ?? p.concept.en, ...(p.default_for_codes.length ? { para_codigos: p.default_for_codes } : {}) })),
    ...(node.answer_type === 'body_location'
      ? { regiones_del_cuerpo: BODY_REGIONS.map((r) => ({ id: r.id, codigos_por_defecto: r.default_for_codes })) }
      : {}),
  }

  let prompt = `Armá la pantalla para esta pregunta. Respondé solo con el JSON pedido.\n\n${JSON.stringify(ctx, null, 2)}`
  if (req.previous) {
    prompt += `\n\nINTENTO ${req.attempt}. Tu respuesta anterior fue RECHAZADA por el validador. Corregí TODOS estos errores y devolvé la spec completa de nuevo:\n${formatErrors(req.previous.errors)}\n\nRespuesta anterior:\n${JSON.stringify(req.previous.output)}`
  }
  return prompt
}
