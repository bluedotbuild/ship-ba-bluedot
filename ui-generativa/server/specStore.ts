/**
 * Cache de specs en disco (public/specs/<clave>.json) + memoria, y log de intentos.
 * `npm run precompile` llena este mismo directorio, así que el chat arranca con todo cacheado.
 * No se guardan datos personales: solo ids de nodo, códigos de error y latencias.
 */
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { UISpec } from '../src/catalog/spec'
import type { GenerateResult, SpecCache } from '../src/pipeline/generateSpec'

export const SPECS_ROOT = join(process.cwd(), 'public', 'specs')
/** Un directorio por cliente: las specs del mock y las del LLM real no se mezclan. */
export const specsDirFor = (clientId: string) => join(SPECS_ROOT, clientId.replace(/[^a-zA-Z0-9._-]+/g, '_'))
const LOG_FILE = join(process.cwd(), 'logs', 'pipeline.jsonl')

export class FileSpecCache implements SpecCache {
  private readonly mem = new Map<string, UISpec>()
  constructor(private readonly dir: string) {}

  async get(key: string) {
    if (this.mem.has(key)) return this.mem.get(key)
    try {
      const spec = JSON.parse(await readFile(join(this.dir, `${key}.json`), 'utf8')) as UISpec
      this.mem.set(key, spec)
      return spec
    } catch {
      return undefined
    }
  }

  async set(key: string, spec: UISpec) {
    this.mem.set(key, spec)
    await mkdir(this.dir, { recursive: true })
    await writeFile(join(this.dir, `${key}.json`), JSON.stringify(spec, null, 2) + '\n')
  }
}

export async function logResult(r: GenerateResult, extra: Record<string, unknown> = {}) {
  const line = {
    at: new Date().toISOString(),
    key: r.key,
    generated_by: r.spec.generated_by,
    latency_ms: r.latency_ms,
    attempts: r.attempts.map((a) => ({
      n: a.n,
      source: a.source,
      ok: a.ok,
      latency_ms: a.latency_ms,
      client_id: a.client_id,
      rules: a.errors?.map((e) => e.rule),
      error: a.error,
    })),
    ...extra,
  }
  await mkdir(join(process.cwd(), 'logs'), { recursive: true })
  await appendFile(LOG_FILE, JSON.stringify(line) + '\n')
}
