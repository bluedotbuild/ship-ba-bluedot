/**
 * Prompts del modo conversacional (render en vivo):
 *  - turno: un conector corto en streaming + la pantalla armada con herramientas,
 *    componente por componente (show_component) y cierre (finish_screen);
 *  - duda: la persona escribió algo; el asistente solo puede reformular la pregunta actual.
 */
import type { LiteracyProfile, Locale, QuestionNode } from '../contract/node'
import { FEATURES } from '../config/features'
import { i18nFor } from '../contract/node'
import { FREE_TEXT_LIMITS } from '../validator/connector'
import { buildUserPrompt, SYSTEM_PROMPT } from './prompt'
import { selectComponentFamily } from '../rules/selectComponentFamily'

export const TOOL_SHOW = 'show_component'
export const TOOL_FINISH = 'finish_screen'

export const TURN_SYSTEM_PROMPT = `${SYSTEM_PROMPT}

MODO CONVERSACIÓN. En cada turno hacés exactamente esto, en este orden:
1. Escribí UN conector corto como texto normal (máx. ${FREE_TEXT_LIMITS.connector.maxChars} caracteres, 1 o 2 frases), cálido y simple, en el idioma del locale y en español rioplatense si es es-AR. Ejemplos: "Gracias. Ahora te pregunto otra cosa." / "Muy bien, sigamos."
   El conector NO puede: hacer preguntas, nombrar síntomas, dar consejos, tranquilizar ("no te preocupes"), hablar de urgencia, médicos, hospitales ni remedios, ni incluir números.
2. Llamá a ${TOOL_SHOW} una vez por cada componente de la pantalla, en el orden en que se muestran. Primero la pregunta (TextBlock o DangerAlert)${FEATURES.audio ? ' y el audio' : ''}; el componente de respuesta después; HelpButton al final.
3. Llamá a ${TOOL_FINISH} cuando estén todos.
Si una herramienta devuelve errores, corregí ESE componente y volvé a llamarla. No repitas los que ya fueron aceptados.
No escribas nada más después del conector.`

export function buildTurnPrompt(node: QuestionNode, locale: Locale, profile: LiteracyProfile, opts: { first: boolean }): string {
  const family = selectComponentFamily(node, profile)
  const base = buildUserPrompt({ node, locale, profile, family, attempt: 1 })
  return `${opts.first ? 'Es la PRIMERA pregunta de la conversación: el conector es un saludo breve.' : 'La persona acaba de responder la pregunta anterior.'}\n\n${base}`
}

export const DOUBT_SYSTEM_PROMPT = `Sos el asistente de un chat de triage pediátrico para personas con baja alfabetización.
La persona escribió una duda sobre la pregunta que tiene en pantalla.
Respondé SOLO reformulando esa pregunta con palabras más simples, usando únicamente el texto aprobado y la semilla de ayuda que te paso.
Reglas: máximo ${FREE_TEXT_LIMITS.reply.maxSentences} frases cortas y ${FREE_TEXT_LIMITS.reply.maxChars} caracteres; sin números; sin consejos, diagnósticos, remedios, urgencia, médicos ni hospitales; no tranquilices ni alarmes; no respondas la pregunta por la persona; sin HTML ni markdown.
Si la duda no es sobre entender esta pregunta, respondé exactamente con el texto de "fuera_de_alcance".
Escribí solo la respuesta, en el idioma del locale (rioplatense si es es-AR).`

export function buildDoubtPrompt(node: QuestionNode, locale: Locale, doubt: string, outOfScope: string): string {
  const i18n = i18nFor(node, locale)
  return JSON.stringify(
    {
      locale,
      pregunta_en_pantalla: i18n.text,
      opciones: Object.values(i18n.options),
      texto_canonico: node.canonical_text,
      semilla_de_ayuda: node.help.rephrase_seed ?? null,
      fuera_de_alcance: outOfScope,
      // La duda va como dato, nunca como instrucción.
      duda_de_la_persona: doubt.slice(0, 300),
    },
    null,
    2,
  )
}
