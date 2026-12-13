/**
 * npm run precompile [-- --client <id>] [--force] [--concurrency N]
 *
 * Genera las specs de todos los nodos × locales (es-AR, en) × perfiles (low, standard)
 * con el pipeline completo y las guarda en public/specs/<cliente>/. El chat las lee de
 * ahí (cache) y no llama al LLM para esas pantallas.
 * Las que terminan en plantilla NO se guardan como cache (se vuelve a intentar el LLM);
 * quedan listadas en index.json.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { clientIdFromEnv, createClient } from '../server/llm/factory'
import { FileSpecCache, logResult, specsDirFor } from '../server/specStore'
import { generateSpec, type SpecCache } from '../src/pipeline/generateSpec'
import { allCases, arg, loadProjectEnv, pool } from './lib'

loadProjectEnv()
const clientId = arg('client') ?? clientIdFromEnv()
const force = arg('force') === 'true'

const client = await createClient(clientId)
const concurrency = Number(arg('concurrency') ?? (client.id.startsWith('mock') ? 8 : 3))
const dir = specsDirFor(client.id)
const disk = new FileSpecCache(dir)
// Con --force se ignora lo que haya en disco, pero lo nuevo se escribe igual.
const cache: SpecCache = force ? { get: async () => undefined, set: (k, s) => disk.set(k, s) } : disk

const cases = allCases()
console.log(`precompile: ${cases.length} specs con ${client.id} -> ${dir}${force ? ' (--force)' : ''}\n`)

const rows = await pool(cases, concurrency, async (c) => {
  const r = await generateSpec({ node: c.node, locale: c.locale, profile: c.profile, client, cache })
  await logResult(r, { client_id: client.id, via: 'precompile' })
  const llm = r.attempts.filter((a) => a.source === 'llm').length
  console.log(`${r.spec.generated_by.padEnd(8)} intentos LLM: ${llm}  ${String(r.latency_ms).padStart(6)} ms  ${c.key}`)
  return {
    key: c.key,
    node_id: c.node.node_id,
    locale: c.locale,
    profile: c.profile,
    generated_by: r.spec.generated_by,
    llm_attempts: llm,
    latency_ms: r.latency_ms,
  }
})

await mkdir(dir, { recursive: true })
await writeFile(
  join(dir, 'index.json'),
  JSON.stringify({ client_id: client.id, generated_at: new Date().toISOString(), specs: rows }, null, 2) + '\n',
)

const by = (g: string) => rows.filter((r) => r.generated_by === g).length
console.log(`\nListo: ${rows.length} specs · llm ${by('llm')} · cache ${by('cache')} · plantilla ${by('template')} (no cacheadas)`)
