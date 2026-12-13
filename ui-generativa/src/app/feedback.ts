/**
 * Feedback sonoro al tocar (sonidos sintetizados de Bencho, sin archivos).
 * Solo suena por una acción de la persona: nunca al llegar contenido.
 * Se puede silenciar desde la barra de demo; la preferencia queda en este navegador.
 */
import { play, type SoundName } from '../vendor/bencho/sounds'

const KEY = 'ui-sound'
export const soundEnabled = () => typeof localStorage === 'undefined' || localStorage.getItem(KEY) !== 'off'
export const setSoundEnabled = (on: boolean) => localStorage.setItem(KEY, on ? 'on' : 'off')

const MAP = { select: 'tick', confirm: 'landed', send: 'whisk', help: 'perk', count: 'clack' } satisfies Record<string, SoundName>

export function feedback(kind: keyof typeof MAP) {
  if (!soundEnabled()) return
  try {
    play(MAP[kind], { volume: 0.5 })
  } catch {
    // Sin Web Audio: el feedback visual alcanza.
  }
}
