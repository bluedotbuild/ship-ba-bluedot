/**
 * Baja los pictogramas DEFINITIVOS y escribe el manifiesto. Reemplaza al generador de
 * placeholders.
 *
 * Fuente única: Health Icons (https://healthicons.org), paquete npm `healthicons@3.1.0`,
 * variante "filled", licencia CC0-1.0 (dominio público: uso comercial y gubernamental sin
 * atribución obligatoria). Diseñados por personas, no generados con modelos de imagen.
 * NO ARASAAC (CC BY-NC-SA). Mulberry quedó descartado: su estilo no combina con Health Icons.
 *
 * Los SVG se copian sin cambios a public/pictograms/healthicons/. Antes de un piloto hay
 * que validarlos con el test de comprensión (eval/comprehension, criterio >= 66,7%).
 *
 * Huecos a ilustrar (ningún ícono de Health Icons los representa bien): convulsión, reloj,
 * y las opciones de piernas y actividad de FLACC.
 *
 * Uso: npx tsx scripts/sync-pictograms.ts
 */
import { mkdirSync, rmSync, readdirSync, writeFileSync } from 'node:fs'

const VERSION = '3.1.0'
const BASE = `https://cdn.jsdelivr.net/npm/healthicons@${VERSION}/public/icons/svg/filled`
const OUT = 'public/pictograms/healthicons'

/** file = "<categoría>/<nombre>" dentro de public/icons/svg/filled del paquete. */
type Entry = { id: string; file: string; es: string; en: string; ar: string; codes: string[]; note?: string }

const ENTRIES: Entry[] = [
  // Respuestas. Sí y No en el mismo negro: la UI no sugiere que una sea "buena" o "mala".
  { id: 'pg.yes', file: 'symbols/yes', es: 'sí', en: 'yes', ar: 'نعم', codes: ['yes'] },
  { id: 'pg.no', file: 'symbols/no', es: 'no', en: 'no', ar: 'لا', codes: ['no'] },
  { id: 'pg.unsure', file: 'symbols/question', es: 'no sé', en: "don't know", ar: 'لا أعرف', codes: ['unsure'] },
  { id: 'pg.none', file: 'symbols/no', es: 'nada de esto', en: 'none of these', ar: 'لا شيء من هذا', codes: ['none'] },
  { id: 'pg.option', file: 'shapes/circle-small', es: 'opción (sin pictograma específico)', en: 'option (no specific pictogram)', ar: 'خيار', codes: [] },
  // Síntomas
  { id: 'pg.fever', file: 'emotions/face-fever', es: 'fiebre / calor en el cuerpo', en: 'fever', ar: 'حمى', codes: ['fever'] },
  { id: 'pg.thermometer', file: 'devices/thermometer', es: 'termómetro', en: 'thermometer', ar: 'ميزان حرارة', codes: [] },
  { id: 'pg.cough', file: 'emotions/face-coughing', es: 'tos', en: 'cough', ar: 'سعال', codes: ['cough'] },
  { id: 'pg.breathing', file: 'body/lungs', es: 'respiración', en: 'breathing', ar: 'تنفس', codes: ['breathing'] },
  { id: 'pg.drink', file: 'people/lactating', es: 'tomar líquido / pecho', en: 'drink / breastfeed', ar: 'شرب السوائل / الرضاعة', codes: ['drink'] },
  { id: 'pg.vomit', file: 'emotions/face-vomiting', es: 'vomitar', en: 'vomit', ar: 'تقيؤ', codes: ['vomit'] },
  { id: 'pg.diarrhea', file: 'conditions/diarrhea', es: 'caca líquida', en: 'watery poo', ar: 'إسهال', codes: ['diarrhea'] },
  { id: 'pg.rash', file: 'emotions/face-measles', es: 'manchas en la piel', en: 'skin rash', ar: 'طفح جلدي', codes: ['rash'] },
  { id: 'pg.runny_nose', file: 'body/nose', es: 'mocos', en: 'runny nose', ar: 'سيلان الأنف', codes: ['runny_nose'], note: 'Solo una nariz: revisar en el test de comprensión.' },
  { id: 'pg.red_eyes', file: 'conditions/dry-eyes', es: 'ojos rojos', en: 'red eyes', ar: 'عيون حمراء', codes: ['red_eyes'] },
  { id: 'pg.pain', file: 'conditions/pain', es: 'dolor', en: 'pain', ar: 'ألم', codes: ['pain'] },
  { id: 'pg.bump', file: 'emotions/face-bandaged', es: 'golpe', en: 'bump / fall', ar: 'ضربة', codes: ['bump'] },
  { id: 'pg.blood', file: 'body/blood-drop', es: 'sangre', en: 'blood', ar: 'دم', codes: ['blood'] },
  // Estado de conciencia
  { id: 'pg.awake', file: 'emotions/face-ok', es: 'despierto/a, normal', en: 'awake, normal', ar: 'مستيقظ', codes: ['awake'] },
  { id: 'pg.sleepy', file: 'emotions/face-woozy', es: 'con mucho sueño', en: 'very sleepy', ar: 'نعسان جدا', codes: ['sleepy_wakes'] },
  { id: 'pg.hard_to_wake', file: 'emotions/face-sleepy', es: 'no se despierta', en: 'cannot be woken', ar: 'لا يستيقظ', codes: ['hard_to_wake'] },
  // Escala de dolor (caras)
  { id: 'pg.face_0', file: 'emotions/face-happy', es: 'no duele', en: 'no hurt', ar: 'لا ألم', codes: ['pain_none'] },
  { id: 'pg.face_1', file: 'emotions/face-not-ok', es: 'duele un poco', en: 'hurts a little', ar: 'ألم خفيف', codes: ['pain_little'] },
  { id: 'pg.face_2', file: 'emotions/face-sad', es: 'duele bastante', en: 'hurts more', ar: 'ألم أكثر', codes: ['pain_more'] },
  { id: 'pg.face_3', file: 'emotions/face-loudly-crying', es: 'duele mucho', en: 'hurts a lot', ar: 'ألم شديد', codes: ['pain_lot'] },
  // Personas, lugares, cosas
  { id: 'pg.baby', file: 'people/baby-0306m', es: 'bebé', en: 'baby', ar: 'رضيع', codes: [] },
  { id: 'pg.child', file: 'people/child-program', es: 'niño/a', en: 'child', ar: 'طفل', codes: [] },
  { id: 'pg.eat', file: 'nutrition/hot-meal', es: 'comer', en: 'eat', ar: 'أكل', codes: ['eat'] },
  { id: 'pg.medicine', file: 'medications/medicines', es: 'remedio', en: 'medicine', ar: 'دواء', codes: ['medicine'] },
  { id: 'pg.hospital', file: 'places/hospital', es: 'hospital', en: 'hospital', ar: 'مستشفى', codes: ['hospital'] },
  { id: 'pg.doctor', file: 'people/doctor', es: 'médico/a', en: 'doctor', ar: 'طبيب', codes: ['doctor'] },
  // Escala observacional (FLACC): ítems
  { id: 'pg.obs_face', file: 'emotions/face-neutral', es: 'cara', en: 'face', ar: 'الوجه', codes: ['face'] },
  { id: 'pg.obs_legs', file: 'body/leg', es: 'piernas', en: 'legs', ar: 'الساقان', codes: ['legs'] },
  { id: 'pg.obs_activity', file: 'people/baby-0306m', es: 'movimiento del cuerpo', en: 'activity', ar: 'حركة الجسم', codes: ['activity'] },
  { id: 'pg.obs_cry', file: 'emotions/face-crying', es: 'llanto', en: 'cry', ar: 'البكاء', codes: ['cry'] },
  { id: 'pg.obs_consolability', file: 'people/child-care', es: 'consuelo', en: 'consolability', ar: 'التهدئة', codes: ['consolability'] },
  // FLACC: opciones (solo donde hay un pictograma que se entiende)
  { id: 'pg.hi_face_calm', file: 'emotions/face-calm', es: 'cara tranquila', en: 'calm face', ar: 'وجه هادئ', codes: ['face_0', 'cry_0'] },
  { id: 'pg.hi_face_not_ok', file: 'emotions/face-not-ok', es: 'cara de molestia', en: 'frowning face', ar: 'وجه منزعج', codes: ['face_1'] },
  { id: 'pg.hi_face_clenched', file: 'emotions/face-nervous', es: 'dientes apretados', en: 'clenched teeth', ar: 'أسنان مشدودة', codes: ['face_2'] },
  { id: 'pg.hi_face_crying', file: 'emotions/face-crying', es: 'llora un poco', en: 'crying', ar: 'يبكي قليلا', codes: ['cry_1'] },
  { id: 'pg.hi_face_loud_crying', file: 'emotions/face-loudly-crying', es: 'llora fuerte', en: 'loudly crying', ar: 'يبكي بشدة', codes: ['cry_2', 'consol_2'] },
  { id: 'pg.hi_face_happy', file: 'emotions/face-happy', es: 'contento', en: 'content', ar: 'راض', codes: ['consol_0'] },
  { id: 'pg.hi_child_care', file: 'people/child-care', es: 'lo sostienen / lo calman', en: 'held and comforted', ar: 'يحملونه ويهدئونه', codes: ['consol_1'] },
]

/** Un SVG de un tercero no entra si trae scripts, eventos o referencias externas. */
const UNSAFE = /<script|javascript:|\son[a-z]+\s*=|<foreignObject|href\s*=\s*["']https?:|@import|url\(\s*["']?https?:/i

// Se regenera la carpeta entera (los SVG + la LICENSE de Health Icons) y se borran los
// placeholders viejos de public/pictograms/.
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
for (const f of readdirSync('public/pictograms')) if (/^pg\..+\.svg$/.test(f)) rmSync(`public/pictograms/${f}`)

const license = await fetch(`https://cdn.jsdelivr.net/npm/healthicons@${VERSION}/LICENSE`)
if (!license.ok) throw new Error(`LICENSE: HTTP ${license.status}`)
writeFileSync(`${OUT}/LICENSE`, await license.text())

const written = new Set<string>()
const pictograms = []
for (const e of ENTRIES) {
  const name = e.file.split('/').pop()!
  if (!written.has(name)) {
    const url = `${BASE}/${e.file}.svg`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`${e.id}: HTTP ${res.status} en ${url}`)
    const svg = await res.text()
    if (!svg.includes('<svg') || UNSAFE.test(svg)) throw new Error(`${e.id}: SVG rechazado (no es SVG o trae contenido activo/externo)`)
    writeFileSync(`${OUT}/${name}.svg`, svg)
    written.add(name)
  }
  pictograms.push({
    id: e.id,
    concept: { 'es-AR': e.es, en: e.en, ar: e.ar },
    file: `/pictograms/healthicons/${name}.svg`,
    license: 'CC0-1.0',
    source: `Health Icons (https://healthicons.org), npm healthicons@${VERSION}, filled/${e.file}.svg, sin cambios`,
    status: 'final, pendiente de test de comprensión',
    ...(e.note ? { note: e.note } : {}),
    default_for_codes: e.codes,
  })
}

const manifest = {
  _license: `Pictogramas de Health Icons (https://healthicons.org), npm healthicons@${VERSION}, CC0-1.0, sin cambios. Generado con scripts/sync-pictograms.ts.`,
  _warning: 'Validar con el test de comprensión (>= 66,7%) antes de un piloto. NO usar ARASAAC (CC BY-NC-SA). NO generar con modelos de imagen.',
  _gaps: 'Sin pictograma (hueco a ilustrar): convulsión, reloj, y las opciones de piernas y actividad de FLACC.',
  pictograms,
}
writeFileSync('src/pictograms/manifest.json', JSON.stringify(manifest, null, 2) + '\n')
console.log(`OK: ${pictograms.length} pictogramas (${written.size} SVG) de Health Icons ${VERSION}`)
