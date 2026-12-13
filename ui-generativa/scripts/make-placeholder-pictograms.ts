/**
 * Genera los pictogramas PLACEHOLDER (SVG + emoji) y el manifiesto.
 * Reemplazar por pictogramas definitivos con licencia compatible con uso comercial
 * (NO ARASAAC: CC BY-NC-SA) y validados con el test de comprensión (eval/comprehension).
 * Uso: npx tsx scripts/make-placeholder-pictograms.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs'

type Entry = { id: string; emoji: string; bg: string; es: string; en: string; codes: string[] }

const ENTRIES: Entry[] = [
  { id: 'pg.yes', emoji: '✅', bg: '#d9f2e3', es: 'sí', en: 'yes', codes: ['yes'] },
  { id: 'pg.no', emoji: '❌', bg: '#fde2e1', es: 'no', en: 'no', codes: ['no'] },
  { id: 'pg.unsure', emoji: '❓', bg: '#e8e8f0', es: 'no sé', en: "don't know", codes: ['unsure'] },
  { id: 'pg.fever', emoji: '🌡️', bg: '#ffe9d6', es: 'fiebre / calor en el cuerpo', en: 'fever', codes: [] },
  { id: 'pg.cough', emoji: '😮‍💨', bg: '#e3eefc', es: 'tos', en: 'cough', codes: [] },
  { id: 'pg.breathing', emoji: '🫁', bg: '#e3eefc', es: 'respiración', en: 'breathing', codes: [] },
  { id: 'pg.drink', emoji: '🥤', bg: '#dff4f7', es: 'tomar líquido / pecho', en: 'drink / breastfeed', codes: [] },
  { id: 'pg.vomit', emoji: '🤮', bg: '#eef6dc', es: 'vomitar', en: 'vomit', codes: [] },
  { id: 'pg.convulsion', emoji: '⚡', bg: '#fff3c4', es: 'convulsión / ataque', en: 'convulsion / fit', codes: [] },
  { id: 'pg.awake', emoji: '🙂', bg: '#d9f2e3', es: 'despierto/a, normal', en: 'awake, normal', codes: ['awake'] },
  { id: 'pg.sleepy', emoji: '😪', bg: '#fff3c4', es: 'con mucho sueño', en: 'very sleepy', codes: ['sleepy_wakes'] },
  { id: 'pg.hard_to_wake', emoji: '😴', bg: '#fde2e1', es: 'no se despierta', en: 'cannot be woken', codes: ['hard_to_wake'] },
  { id: 'pg.face_0', emoji: '😀', bg: '#d9f2e3', es: 'no duele', en: 'no hurt', codes: ['pain_none'] },
  { id: 'pg.face_1', emoji: '🙂', bg: '#eef6dc', es: 'duele un poco', en: 'hurts a little', codes: ['pain_little'] },
  { id: 'pg.face_2', emoji: '😟', bg: '#fff3c4', es: 'duele bastante', en: 'hurts more', codes: ['pain_more'] },
  { id: 'pg.face_3', emoji: '😭', bg: '#fde2e1', es: 'duele mucho', en: 'hurts a lot', codes: ['pain_lot'] },
  { id: 'pg.baby', emoji: '👶', bg: '#f3e5f5', es: 'bebé', en: 'baby', codes: [] },
  { id: 'pg.child', emoji: '🧒', bg: '#f3e5f5', es: 'niño/a', en: 'child', codes: [] },
  { id: 'pg.timer', emoji: '⏱️', bg: '#e8e8f0', es: 'reloj / contar tiempo', en: 'timer', codes: [] },
  { id: 'pg.thermometer', emoji: '🌡️', bg: '#e8e8f0', es: 'termómetro', en: 'thermometer', codes: [] },
  { id: 'pg.rash', emoji: '🔴', bg: '#fde2e1', es: 'manchas en la piel', en: 'skin rash', codes: ['rash'] },
  { id: 'pg.diarrhea', emoji: '💩', bg: '#f3e9dc', es: 'caca líquida', en: 'watery poo', codes: ['diarrhea'] },
  { id: 'pg.runny_nose', emoji: '🤧', bg: '#e3eefc', es: 'mocos', en: 'runny nose', codes: ['runny_nose'] },
  { id: 'pg.red_eyes', emoji: '👁️', bg: '#fde2e1', es: 'ojos rojos', en: 'red eyes', codes: ['red_eyes'] },
  { id: 'pg.none', emoji: '⭕', bg: '#e8e8f0', es: 'nada de esto', en: 'none of these', codes: ['none'] },
]

mkdirSync('public/pictograms', { recursive: true })
for (const e of ENTRIES) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" role="img" aria-hidden="true">
  <rect x="2" y="2" width="116" height="116" rx="20" fill="${e.bg}" stroke="#1f2937" stroke-width="3"/>
  <text x="60" y="72" font-size="56" text-anchor="middle" dominant-baseline="middle">${e.emoji}</text>
  <text x="60" y="110" font-size="9" text-anchor="middle" fill="#6b7280" font-family="sans-serif">PLACEHOLDER</text>
</svg>
`
  writeFileSync(`public/pictograms/${e.id}.svg`, svg)
}

/**
 * Pictogramas de TERCEROS con licencia compatible con uso comercial/gubernamental.
 * Health Icons (https://healthicons.org), paquete npm `healthicons@3.1.0`, licencia CC0-1.0.
 * Copiados sin cambios a public/pictograms/healthicons/.
 */
type External = { id: string; file: string; es: string; en: string; codes: string[] }
const HEALTHICONS: External[] = [
  // Ítems de la escala observacional (FLACC)
  { id: 'pg.obs_face', file: 'face-neutral', es: 'cara', en: 'face', codes: ['face'] },
  { id: 'pg.obs_legs', file: 'leg', es: 'piernas', en: 'legs', codes: ['legs'] },
  { id: 'pg.obs_activity', file: 'baby-0306m', es: 'movimiento del cuerpo', en: 'activity', codes: ['activity'] },
  { id: 'pg.obs_cry', file: 'face-crying', es: 'llanto', en: 'cry', codes: ['cry'] },
  { id: 'pg.obs_consolability', file: 'child-care', es: 'consuelo', en: 'consolability', codes: ['consolability'] },
  // Opciones (solo donde hay un pictograma que se entiende; piernas y actividad: hueco a ilustrar)
  { id: 'pg.hi_face_calm', file: 'face-calm', es: 'cara tranquila', en: 'calm face', codes: ['face_0', 'cry_0'] },
  { id: 'pg.hi_face_not_ok', file: 'face-not-ok', es: 'cara de molestia', en: 'frowning face', codes: ['face_1'] },
  { id: 'pg.hi_face_clenched', file: 'face-nervous', es: 'dientes apretados', en: 'clenched teeth', codes: ['face_2'] },
  { id: 'pg.hi_face_crying', file: 'face-crying', es: 'llora un poco', en: 'crying', codes: ['cry_1'] },
  { id: 'pg.hi_face_loud_crying', file: 'face-loudly-crying', es: 'llora fuerte', en: 'loudly crying', codes: ['cry_2', 'consol_2'] },
  { id: 'pg.hi_face_happy', file: 'face-happy', es: 'contento', en: 'content', codes: ['consol_0'] },
  { id: 'pg.hi_child_care', file: 'child-care', es: 'lo sostienen / lo calman', en: 'held and comforted', codes: ['consol_1'] },
]

const manifest = {
  _warning:
    'PLACEHOLDERS: reemplazar antes de cualquier piloto. Licencia requerida: compatible con uso comercial/gubernamental. NO usar ARASAAC (CC BY-NC-SA). NO generar con modelos de imagen.',
  pictograms: ENTRIES.map((e) => ({
    id: e.id,
    concept: { 'es-AR': e.es, en: e.en },
    file: `/pictograms/${e.id}.svg`,
    license: 'CC0-1.0 (placeholder propio)',
    source: 'Generado en este repo con scripts/make-placeholder-pictograms.ts (emoji del sistema sobre fondo de color)',
    status: 'placeholder',
    default_for_codes: e.codes,
  })).concat(
    HEALTHICONS.map((e) => ({
      id: e.id,
      concept: { 'es-AR': e.es, en: e.en },
      file: `/pictograms/healthicons/${e.file}.svg`,
      license: 'CC0-1.0',
      source: 'Health Icons (https://healthicons.org), npm healthicons@3.1.0, sin cambios',
      status: 'third_party',
      default_for_codes: e.codes,
    })),
  ),
}
writeFileSync('src/pictograms/manifest.json', JSON.stringify(manifest, null, 2) + '\n')
console.log(`OK: ${ENTRIES.length} pictogramas placeholder`)
