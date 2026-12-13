/**
 * npm run eval [-- --clients mock,mock:faults,claude-code:haiku,gateway:anthropic/claude-sonnet-5-5] [--concurrency N]
 *
 * Para cada cliente, genera SIN cache todas las specs (nodos × locales × perfiles) y mide:
 *   - validez de esquema: % de respuestas del LLM que cumplen el schema del catálogo
 *   - fidelidad: % de respuestas (con esquema válido) con los códigos idénticos al nodo (sin R1/R2)
 *   - válida al 1er intento
 *   - reintentos promedio por spec
 *   - fallback a plantilla
 *   - latencia por spec (media, p50, p95)
 *   - inválidas que llegarían al render (re-validación final: tiene que ser 0)
 * Imprime una tabla y guarda el detalle en eval/results/<fecha>.json.
 * Sin --clients usa el cliente del entorno (LLM_PROVIDER) + mock.
 * Para comparar modelos vía AI Gateway: --clients gateway:anthropic/claude-sonnet-5-5,gateway:openai/<modelo>
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { clientIdFromEnv, createClient } from '../server/llm/factory'
import { generateSpec } from '../src/pipeline/generateSpec'
import { validateSpec } from '../src/validator/validate'
import { allCases, arg, loadProjectEnv, pct, pool } from './lib'

loadProjectEnv()
const clientIds = (arg('clients') ?? [...new Set(['mock', clientIdFromEnv()])].join(','))
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

const cases = allCases()
type Row = Record<string, string | number>
const summary: Row[] = []
const detail: Record<string, unknown[]> = {}

for (const id of clientIds) {
  const client = await createClient(id)
  const concurrency = Number(arg('concurrency') ?? (client.id.startsWith('mock') ? 8 : 3))
  process.stdout.write(`eval ${client.id}: ${cases.length} specs `)

  const results = await pool(cases, concurrency, async (c) => {
    const r = await generateSpec({ node: c.node, locale: c.locale, profile: c.profile, client })
    process.stdout.write(r.spec.generated_by === 'llm' ? '.' : 'T')
    const final = validateSpec(r.spec, { node: c.node, locale: c.locale, profile: c.profile })
    return { key: c.key, result: r, finalValid: final.ok }
  })
  process.stdout.write('\n')

  const llmAttempts = results.flatMap((x) => x.result.attempts.filter((a) => a.source === 'llm'))
  const rules = (a: (typeof llmAttempts)[number]) => new Set(a.errors?.map((e) => e.rule) ?? [])
  const schemaOk = llmAttempts.filter((a) => !a.error && !rules(a).has('SCHEMA') && !rules(a).has('R6'))
  const faithful = schemaOk.filter((a) => !rules(a).has('R1') && !rules(a).has('R2'))
  const lat = results.map((x) => x.result.latency_ms).sort((a, b) => a - b)
  const q = (p: number) => lat[Math.min(lat.length - 1, Math.floor(p * lat.length))] ?? 0
  const n = results.length

  const ruleCounts: Record<string, number> = {}
  for (const a of llmAttempts) for (const r of rules(a)) ruleCounts[r] = (ruleCounts[r] ?? 0) + 1
  const netErrors = llmAttempts.filter((a) => a.error).length

  summary.push({
    cliente: client.id,
    specs: n,
    'esquema válido': pct(llmAttempts.length ? schemaOk.length / llmAttempts.length : 0),
    fidelidad: pct(schemaOk.length ? faithful.length / schemaOk.length : 0),
    '1er intento': pct(results.filter((x) => x.result.attempts[0]?.ok).length / n),
    'reintentos/spec': (results.reduce((s, x) => s + x.result.attempts.filter((a) => a.source === 'llm').length - 1, 0) / n).toFixed(2),
    'fallback plantilla': pct(results.filter((x) => x.result.spec.generated_by === 'template').length / n),
    'lat media ms': Math.round(lat.reduce((s, x) => s + x, 0) / n),
    'p50 ms': q(0.5),
    'p95 ms': q(0.95),
    'inválidas al render': results.filter((x) => !x.finalValid).length,
  })
  detail[client.id] = results.map((x) => ({
    key: x.key,
    generated_by: x.result.spec.generated_by,
    latency_ms: x.result.latency_ms,
    attempts: x.result.attempts.map((a) => ({ n: a.n, source: a.source, ok: a.ok, ms: a.latency_ms, rules: a.errors?.map((e) => e.rule), error: a.error, usage: a.usage })),
    final_valid: x.finalValid,
  }))
  ;(detail[`${client.id}#rules`] as unknown) = { rule_counts: ruleCounts, provider_errors: netErrors }
}

console.log()
console.table(summary)
for (const id of clientIds) {
  const extra = detail[`${id}#rules`] as { rule_counts: Record<string, number>; provider_errors: number } | undefined
  if (extra && (Object.keys(extra.rule_counts).length || extra.provider_errors))
    console.log(`${id}: errores por regla en intentos LLM ${JSON.stringify(extra.rule_counts)} · errores de proveedor: ${extra.provider_errors}`)
}

const dir = join(process.cwd(), 'eval', 'results')
await mkdir(dir, { recursive: true })
const file = join(dir, `eval-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
await writeFile(file, JSON.stringify({ at: new Date().toISOString(), cases: cases.length, summary, detail }, null, 2) + '\n')
console.log(`\nDetalle: ${file}`)
