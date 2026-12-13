/**
 * Regiones APROBADAS del mapa del cuerpo (BodyMap). Banco local, igual que los pictogramas:
 * el LLM solo puede usar estos ids, y cada código del nodo tiene su región por defecto.
 * La silueta es un PLACEHOLDER propio: reemplazar y validar con el test de comprensión.
 */
export type BodyRegion = {
  id: string
  /** Códigos de nodo que por defecto se dibujan en esta región. */
  default_for_codes: string[]
  /** Forma en el SVG 120x260 (viewBox). */
  shape: { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number } | { kind: 'rect'; x: number; y: number; w: number; h: number; r: number }
}

export const BODY_REGIONS: readonly BodyRegion[] = [
  { id: 'head', default_for_codes: ['head', 'headache'], shape: { kind: 'ellipse', cx: 60, cy: 30, rx: 22, ry: 24 } },
  { id: 'ear', default_for_codes: ['ear', 'earache'], shape: { kind: 'ellipse', cx: 86, cy: 32, rx: 7, ry: 10 } },
  { id: 'throat', default_for_codes: ['throat', 'sore_throat'], shape: { kind: 'rect', x: 50, y: 56, w: 20, h: 14, r: 5 } },
  { id: 'chest', default_for_codes: ['chest'], shape: { kind: 'rect', x: 34, y: 74, w: 52, h: 42, r: 14 } },
  { id: 'belly', default_for_codes: ['belly', 'tummy', 'abdomen'], shape: { kind: 'rect', x: 36, y: 120, w: 48, h: 44, r: 16 } },
  { id: 'arm', default_for_codes: ['arm', 'arms'], shape: { kind: 'rect', x: 8, y: 78, w: 20, h: 80, r: 10 } },
  { id: 'leg', default_for_codes: ['leg', 'legs'], shape: { kind: 'rect', x: 38, y: 170, w: 20, h: 84, r: 10 } },
]

const BY_ID = new Map(BODY_REGIONS.map((r) => [r.id, r]))
export const isApprovedRegion = (id: string) => BY_ID.has(id)
export const getRegion = (id: string) => BY_ID.get(id)
export const defaultRegionFor = (code: string) => BODY_REGIONS.find((r) => r.default_for_codes.includes(code))?.id
