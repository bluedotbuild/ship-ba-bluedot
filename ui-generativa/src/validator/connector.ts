/**
 * Validador de TEXTO LIBRE del asistente (conectores y respuestas a dudas).
 *
 * El LLM puede escribir solo frases de conexión (saludo, transición, agradecimiento) y
 * reformulaciones de la pregunta actual. Nunca contenido clínico. Se valida mientras se
 * escribe (streaming): si una regla falla, se corta y se reemplaza por un texto aprobado.
 *
 * ⚠️ REVISAR con el equipo clínico: la lista de términos bloqueados es un punto de partida.
 * Es deliberadamente amplia (preferimos cortar de más que dejar pasar consejo clínico).
 */
import type { Locale } from '../contract/node'
import { scanStrings, type ValidationError } from './validate'

export type FreeTextKind = 'connector' | 'reply'

export const FREE_TEXT_LIMITS: Record<FreeTextKind, { maxChars: number; maxSentences: number }> = {
  connector: { maxChars: 140, maxSentences: 2 },
  reply: { maxChars: 260, maxSentences: 3 },
}

/** Términos que un texto generado no puede contener (consejo, diagnóstico, urgencia, tratamiento, tranquilizar). */
const BLOCKED: RegExp[] = [
  // tratamiento / medicación
  /\b(medic(amento|ina|ación|ar)|remedio|dosis|pastilla|jarabe|antibi[oó]tic|paracetamol|ibuprofeno|aspirina|vacuna|suero)\w*/i,
  /\b(medic(ine|ation)|dose|pill|syrup|antibiotic|paracetamol|acetaminophen|ibuprofen|aspirin|vaccine|treat(ment)?)\w*/i,
  // diagnóstico / gravedad / urgencia / derivación
  /\b(diagn[oó]stic|grave|gravedad|urgen|emergencia|peligro|riesgo|neumon|infecci|deshidrat|meningi|sepsis|enferm[oa]s?\b)\w*/i,
  /\b(diagnos|serious|severe|urgent|emergenc|danger|risk|pneumon|infection|dehydrat|mening|sepsis)\w*/i,
  /\b(guardia|hospital|ambulancia|cl[ií]nica|centro de salud|doctor|m[eé]dic[oa]|pediatra|enfermer[oa]|107|911)\b/i,
  /\b(hospital|ambulance|clinic|doctor|nurse|pediatrician|er\b|emergency room)\b/i,
  // tranquilizar / minimizar (es un juicio clínico)
  /\b(tranquil|no es nada|no te preocupes|no pasa nada|es normal|est[aá] bien que|todo bien)\w*/i,
  /\b(don'?t worry|nothing serious|it'?s normal|that'?s fine|no need to worry|calm down)\b/i,
]

export function validateFreeText(text: string, kind: FreeTextKind, _locale: Locale, opts: { final: boolean }): ValidationError[] {
  const errors: ValidationError[] = []
  const lim = FREE_TEXT_LIMITS[kind]
  scanStrings(text, kind, errors) // R6: HTML / markdown / URLs
  if (text.length > lim.maxChars) errors.push({ rule: 'R5', path: kind, message: `Máximo ${lim.maxChars} caracteres` })
  // Sin números: evita umbrales, edades, dosis, temperaturas.
  if (/\d/.test(text)) errors.push({ rule: 'R5', path: kind, message: 'No se permiten números' })
  // El conector no pregunta: la pregunta sale textual del nodo.
  if (kind === 'connector' && /[?¿]/.test(text)) errors.push({ rule: 'R5', path: kind, message: 'El conector no puede hacer preguntas' })
  for (const re of BLOCKED) {
    const m = text.match(re)
    if (m) {
      errors.push({ rule: 'R5', path: kind, message: `Término no permitido en texto generado: "${m[0]}"` })
      break
    }
  }
  if (opts.final) {
    const sentences = text.split(/[.!¡]+/).filter((s) => s.trim().length > 0).length
    if (sentences > lim.maxSentences) errors.push({ rule: 'R5', path: kind, message: `Máximo ${lim.maxSentences} frases` })
    if (kind === 'connector' && text.trim().length === 0) errors.push({ rule: 'R5', path: kind, message: 'Conector vacío' })
  }
  return errors
}
