// Copia los pictogramas de @upa/ui-generativa a public/ (la UI los pide en /pictograms/...).
// Corre antes de `next dev` y `next build`; la copia está en .gitignore.
import { cpSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const from = join(here, '../../../ui-generativa/public/pictograms')
const to = join(here, '../public/pictograms')
rmSync(to, { recursive: true, force: true })
cpSync(from, to, { recursive: true })
console.log('ui-generativa: pictogramas copiados a public/pictograms')
