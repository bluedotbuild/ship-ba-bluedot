/**
 * Contexto de una pantalla: lo que los componentes necesitan además de sus props
 * (locale, perfil, progreso, y cómo devolver la respuesta). Así la spec queda solo
 * con presentación y el comportamiento lo pone código nuestro.
 */
import { createContext, useContext } from 'react'
import type { Answer, LiteracyProfile, Locale } from '../contract/node'

export type Selection = {
  code: string
  label: string
  modality: Answer['input_modality']
  /** multi_choice: los códigos elegidos. */
  codes?: string[]
  /** free_text: texto crudo. */
  text?: string
  /** AgeInput: unidad de `code`. */
  value_unit?: Answer['value_unit']
}

export type ScreenContextValue = {
  locale: Locale
  profile: LiteracyProfile
  progress: { current: number; total: number }
  /** La spec tiene ConfirmReadback: elegir no envía, primero se confirma. */
  needsConfirm: boolean
  pending: Selection | null
  choose: (s: Selection) => void
  confirm: () => void
  change: () => void
  disabled: boolean
}

export const ScreenContext = createContext<ScreenContextValue | null>(null)

export function useScreen(): ScreenContextValue {
  const ctx = useContext(ScreenContext)
  if (!ctx) throw new Error('useScreen fuera de ScreenContext')
  return ctx
}
