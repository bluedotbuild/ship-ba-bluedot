/**
 * Banco local de pictogramas aprobados. La única fuente de pictogram_id válidos.
 * Hoy son PLACEHOLDERS (ver manifest.json): reemplazar antes de cualquier piloto.
 */
import manifest from './manifest.json'
import type { Locale } from '../contract/node'

export type Pictogram = {
  id: string
  concept: Record<Locale, string>
  file: string
  license: string
  source: string
  status: string
  default_for_codes: string[]
}

export const PICTOGRAMS: readonly Pictogram[] = manifest.pictograms as Pictogram[]
const BY_ID = new Map(PICTOGRAMS.map((p) => [p.id, p]))

export const isApprovedPictogram = (id: string): boolean => BY_ID.has(id)
export const getPictogram = (id: string): Pictogram | undefined => BY_ID.get(id)

/** Pictograma por defecto para un código (lo usa la plantilla determinística). */
export function defaultPictogramFor(code: string): string | undefined {
  return PICTOGRAMS.find((p) => p.default_for_codes.includes(code))?.id
}

export const FALLBACK_PICTOGRAM = 'pg.unsure'
