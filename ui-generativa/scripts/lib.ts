/** Utilidades compartidas por precompile y eval. */
import { loadEnv } from 'vite'
import { type LiteracyProfile, type Locale, nodeLocales, type QuestionNode } from '../src/contract/node'
import { specKey } from '../src/pipeline/generateSpec'
import { TREE } from '../src/tree/tree'

export const PROFILES: LiteracyProfile[] = ['low', 'standard']
/** Edades de ejemplo: cubren ambos lados de la regla de autorreporte (60 meses). */
export const AGE_SCENARIOS = [24, 72]

export type Case = { node: QuestionNode; locale: Locale; profile: LiteracyProfile; key: string }

/** nodos × locales × perfiles (× edades solo si cambian la spec), sin duplicados por clave. */
export function allCases(): Case[] {
  const seen = new Set<string>()
  const out: Case[] = []
  for (const base of TREE.nodes)
    for (const age of AGE_SCENARIOS)
      for (const locale of nodeLocales(base))
        for (const profile of PROFILES) {
          const node = { ...base, child_age_months: age }
          const key = specKey(node, locale, profile)
          if (seen.has(key)) continue
          seen.add(key)
          out.push({ node, locale, profile, key })
        }
  return out
}

/** Carga las variables del archivo de entorno del proyecto (las del shell tienen prioridad). */
export function loadProjectEnv() {
  Object.assign(process.env, { ...loadEnv('development', process.cwd(), ''), ...process.env })
}

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  if (i === -1) return undefined
  const v = process.argv[i + 1]
  return v && !v.startsWith('--') ? v : 'true'
}

/** Corre `fn` sobre `items` con concurrencia limitada; resultados en el orden original. */
export async function pool<T, R>(items: T[], concurrency: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.max(1, concurrency) }, async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i]!, i)
    }
  })
  await Promise.all(workers)
  return results
}

export const pct = (x: number) => `${(x * 100).toFixed(1)}%`
