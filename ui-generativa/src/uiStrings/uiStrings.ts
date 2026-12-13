/**
 * Textos de interfaz APROBADOS (no clínicos), por locale.
 * Junto con `i18n` del nodo, son la única fuente válida de texto visible (regla 5 del validador).
 * Cualquier cambio acá pasa por la misma revisión que los textos del árbol.
 */
import type { Locale } from '../contract/node'

export type UIStringKey =
  | 'unsure'
  | 'help'
  | 'repeat'
  | 'listen'
  | 'confirm_prompt'
  | 'confirm_yes'
  | 'confirm_change'
  | 'count_start'
  | 'count_tap'
  | 'count_seconds'
  | 'count_done_prompt'
  | 'number_less'
  | 'number_more'
  | 'number_done'
  | 'finished'
  | 'restart'
  | 'you'
  | 'progress'
  | 'loading'
  | 'error'
  | 'retry'
  | 'connector_first'
  | 'connector_next'
  | 'doubt_placeholder'
  | 'send'
  | 'assistant'
  | 'preparing_options'
  | 'doubt_out_of_scope'
  | 'unit_celsius'
  | 'unit_days'
  | 'unit_times'
  | 'unit_kg'
  | 'unit_months'
  | 'multi_hint'
  | 'multi_done'
  | 'body_hint'
  | 'next'
  | 'back'

export const UI_STRINGS: Record<Locale, Record<UIStringKey, string>> = {
  'es-AR': {
    unsure: 'No sé',
    help: 'No entiendo',
    repeat: 'Repetir',
    listen: 'Escuchar',
    confirm_prompt: 'Elegiste:',
    confirm_yes: 'Sí, es eso',
    confirm_change: 'Cambiar',
    count_start: 'Empezar a contar',
    count_tap: 'Tocá acá cada vez',
    count_seconds: 'segundos',
    count_done_prompt: 'Contaste:',
    number_less: 'Menos',
    number_more: 'Más',
    number_done: 'Listo',
    finished: 'Listo, terminamos las preguntas. Gracias.',
    restart: 'Empezar de nuevo',
    you: 'Vos',
    progress: 'Pregunta {current} de {total}',
    loading: 'Preparando la pregunta…',
    error: 'No se pudo cargar la pregunta.',
    retry: 'Probar de nuevo',
    connector_first: 'Hola. Te voy a hacer unas preguntas cortas, de a una.',
    connector_next: 'Gracias. Sigamos.',
    doubt_placeholder: 'Escribí si algo no se entiende…',
    send: 'Enviar',
    assistant: 'Asistente',
    preparing_options: 'Preparando las respuestas…',
    doubt_out_of_scope: 'Solo puedo ayudarte a entender esta pregunta. Podés tocar una respuesta o elegir "No sé".',
    unit_celsius: '°C',
    unit_days: 'días',
    unit_times: 'veces',
    unit_kg: 'kg',
    unit_months: 'meses',
    multi_hint: 'Podés marcar más de una.',
    multi_done: 'Listo',
    body_hint: 'Tocá en el dibujo o en la lista.',
    next: 'Siguiente',
    back: 'Anterior',
  },
  en: {
    unsure: "I don't know",
    help: "I don't understand",
    repeat: 'Repeat',
    listen: 'Listen',
    confirm_prompt: 'You chose:',
    confirm_yes: "Yes, that's right",
    confirm_change: 'Change',
    count_start: 'Start counting',
    count_tap: 'Tap here each time',
    count_seconds: 'seconds',
    count_done_prompt: 'You counted:',
    number_less: 'Less',
    number_more: 'More',
    number_done: 'Done',
    finished: "Done, that's all the questions. Thank you.",
    restart: 'Start again',
    you: 'You',
    progress: 'Question {current} of {total}',
    loading: 'Getting the question ready…',
    error: 'The question could not be loaded.',
    retry: 'Try again',
    connector_first: "Hi. I'll ask you a few short questions, one at a time.",
    connector_next: "Thanks. Let's go on.",
    doubt_placeholder: 'Type here if something is unclear…',
    send: 'Send',
    assistant: 'Assistant',
    preparing_options: 'Getting the answers ready…',
    doubt_out_of_scope: 'I can only help you understand this question. You can tap an answer or choose "I don\'t know".',
    unit_celsius: '°C',
    unit_days: 'days',
    unit_times: 'times',
    unit_kg: 'kg',
    unit_months: 'months',
    multi_hint: 'You can mark more than one.',
    multi_done: 'Done',
    body_hint: 'Tap on the drawing or the list.',
    next: 'Next',
    back: 'Back',
  },
}

export const uiString = (locale: Locale, key: UIStringKey): string => UI_STRINGS[locale][key]

/** Etiqueta aprobada de cada unidad de medida. */
export const unitLabel = (locale: Locale, unit: 'celsius' | 'days' | 'times' | 'kg' | 'months'): string =>
  UI_STRINGS[locale][`unit_${unit}` as UIStringKey]
