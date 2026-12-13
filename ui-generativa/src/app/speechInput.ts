/**
 * Dictado por voz para FreeText (Web Speech API, no estándar). Si el navegador no lo
 * tiene, FreeText queda solo con teclado. El texto se entrega crudo: no se interpreta.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Locale } from '../contract/node'

type RecognitionEvent = { results: ArrayLike<ArrayLike<{ transcript: string }>> }
type Recognition = {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((e: RecognitionEvent) => void) | null
  onend: (() => void) | null
  onerror: (() => void) | null
  start(): void
  stop(): void
}
type RecognitionCtor = new () => Recognition

function recognitionCtor(): RecognitionCtor | undefined {
  if (typeof window === 'undefined') return undefined
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}

const LANG: Record<Locale, string> = { 'es-AR': 'es-AR', en: 'en-US', ar: 'ar' }

export function useSpeechInput(locale: Locale, onText: (text: string) => void) {
  const supported = recognitionCtor() !== undefined
  const [listening, setListening] = useState(false)
  const rec = useRef<Recognition | null>(null)
  const cb = useRef(onText)
  cb.current = onText

  const stop = useCallback(() => {
    rec.current?.stop()
    setListening(false)
  }, [])

  const start = useCallback(() => {
    const Ctor = recognitionCtor()
    if (!Ctor) return
    const r = new Ctor()
    r.lang = LANG[locale]
    r.interimResults = false
    r.continuous = false
    r.onresult = (e) => {
      let text = ''
      for (let i = 0; i < e.results.length; i++) text += e.results[i]?.[0]?.transcript ?? ''
      if (text) cb.current(text)
    }
    r.onend = () => setListening(false)
    r.onerror = () => setListening(false)
    rec.current = r
    r.start()
    setListening(true)
  }, [locale])

  useEffect(() => () => rec.current?.stop(), [])
  return { supported, listening, start, stop }
}
