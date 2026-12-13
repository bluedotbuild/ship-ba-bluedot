/** Texto que se escribe en vivo: cada palabra nueva entra con un fundido corto, sin reacomodar las anteriores. */
import type { TextState } from './messages'

export function StreamingText({ text, state }: { text: string; state: TextState }) {
  const words = text.split(' ').filter(Boolean)
  return (
    <span key={state === 'replaced' ? 'r' : 's'} className={state === 'replaced' ? 'animate-fade-in' : undefined}>
      {words.map((w, i) => (
        <span key={i} className="animate-word-in">
          {w}
          {i < words.length - 1 ? ' ' : ''}
        </span>
      ))}
      {state === 'streaming' && <span aria-hidden className="ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] animate-pulse bg-ink-soft" />}
    </span>
  )
}
