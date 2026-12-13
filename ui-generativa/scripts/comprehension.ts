/**
 * Test de comprensión de pictogramas con personas (ESQUELETO).
 *
 *   npm run comprehension -- template            -> genera eval/comprehension/responses.template.csv
 *   npm run comprehension -- score <archivo.csv> -> calcula % de interpretación correcta por pictograma
 *
 * Criterio de aceptación: >= 66,7% de interpretación correcta por pictograma
 * (criterio usado en ISO 9186-1 para símbolos gráficos). Un pictograma que no llega se
 * rediseña y se vuelve a testear; no se usa en preguntas críticas mientras tanto.
 *
 * Privacidad: el CSV no lleva nombres ni datos personales. `participant` es un código
 * anónimo asignado en el momento (P01, P02, ...).
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PICTOGRAMS } from '../src/pictograms/bank'

export const PASS_THRESHOLD = 2 / 3
const DIR = join(process.cwd(), 'eval', 'comprehension')
const HEADER = 'participant,locale,pictogram_id,concept,response_text,correct'

type ScoreRow = { pictogram_id: string; n: number; correct: number; rate: number; pass: boolean }

export function score(csv: string): ScoreRow[] {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'))
  const [header, ...rows] = lines
  const cols = header!.split(',')
  const iId = cols.indexOf('pictogram_id')
  const iOk = cols.indexOf('correct')
  const acc = new Map<string, { n: number; correct: number }>()
  for (const row of rows) {
    const cells = row.split(',')
    const id = cells[iId]!
    const ok = cells[iOk]?.trim()
    if (ok !== '0' && ok !== '1') continue // sin codificar todavía
    const a = acc.get(id) ?? { n: 0, correct: 0 }
    a.n++
    a.correct += Number(ok)
    acc.set(id, a)
  }
  return [...acc].map(([pictogram_id, { n, correct }]) => ({
    pictogram_id,
    n,
    correct,
    rate: correct / n,
    pass: correct / n >= PASS_THRESHOLD,
  }))
}

async function main() {
  const [cmd, file] = process.argv.slice(2)
  if (cmd === 'template') {
    const rows = PICTOGRAMS.map((p) => `P01,es-AR,${p.id},${p.concept['es-AR'].replace(/,/g, ';')},,`)
    const out = join(DIR, 'responses.template.csv')
    await writeFile(
      out,
      `# Una fila por participante × pictograma. response_text: lo que la persona dijo que significa (sin ver el texto).\n# correct: 1/0 lo codifican dos evaluadores de forma independiente.\n${HEADER}\n${rows.join('\n')}\n`,
    )
    console.log(`Plantilla: ${out}`)
  } else if (cmd === 'score' && file) {
    const rows = score(await readFile(file, 'utf8'))
    console.table(rows.map((r) => ({ ...r, rate: `${(r.rate * 100).toFixed(1)}%`, pass: r.pass ? 'OK' : 'NO PASA' })))
    const failing = rows.filter((r) => !r.pass)
    console.log(failing.length ? `${failing.length} pictograma(s) por debajo de 66,7%.` : 'Todos los pictogramas evaluados pasan el criterio.')
  } else {
    console.log('Uso: npm run comprehension -- template | score <archivo.csv>')
  }
}

if (process.argv[1]?.endsWith('comprehension.ts')) await main()
