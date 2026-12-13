/**
 * Audio para el demo local: Web Speech API (TTS del navegador). Sin autoplay obligatorio:
 * solo habla cuando la persona toca un botón. En producción se reemplaza por audio
 * pregrabado y aprobado por nodo.
 */
import type { Locale } from '../contract/node'

const LANG: Record<Locale, string> = { 'es-AR': 'es-AR', en: 'en-US', ar: 'ar' }

export const ttsAvailable = () => typeof window !== 'undefined' && 'speechSynthesis' in window

export function speak(text: string, locale: Locale, rate = 0.9) {
  if (!ttsAvailable() || !text) return
  window.speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.lang = LANG[locale]
  u.rate = rate
  const voice = window.speechSynthesis.getVoices().find((v) => v.lang === LANG[locale] || v.lang.startsWith(LANG[locale].slice(0, 2)))
  if (voice) u.voice = voice
  window.speechSynthesis.speak(u)
}

export const stopSpeaking = () => ttsAvailable() && window.speechSynthesis.cancel()
