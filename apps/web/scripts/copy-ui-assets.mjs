// Corre antes de `next dev` y `next build`; las copias están en .gitignore.
// 1. Pictogramas de @upa/ui-generativa → public/pictograms (la UI los pide en /pictograms/...).
// 2. Build de @upa/harness (SPA de Vite con base /harness/) → public/harness, servido en /harness.
//    Se construye acá mismo para no depender del orden del build del workspace (Vercel construye solo apps/web).
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

const from = join(here, '../../../ui-generativa/public/pictograms')
const to = join(here, '../public/pictograms')
rmSync(to, { recursive: true, force: true })
cpSync(from, to, { recursive: true })
console.log('ui-generativa: pictogramas copiados a public/pictograms')

const harnessDir = join(here, '../../../harness')
const harnessOut = join(here, '../public/harness')
// vite no exporta su bin: usamos la ruta del paquete instalado en harness/node_modules.
const viteBin = join(harnessDir, 'node_modules/vite/bin/vite.js')
execFileSync(process.execPath, [viteBin, 'build', '--outDir', harnessOut, '--emptyOutDir'], { cwd: harnessDir, stdio: 'inherit' })
if (!existsSync(join(harnessOut, 'index.html'))) throw new Error('harness: el build no generó index.html')
console.log('harness: build copiado a public/harness (servido en /harness)')
