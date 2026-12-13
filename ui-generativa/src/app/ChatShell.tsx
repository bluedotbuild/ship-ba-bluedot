/**
 * Chat conversacional con UI generativa en vivo.
 *
 * Cada turno del asistente llega en streaming por useChat (AI SDK):
 *   1. un conector corto que se escribe palabra por palabra (validado en el server);
 *   2. los componentes de la pantalla, que caen en el hilo apenas el server los valida;
 *   3. la pantalla final validada: recién ahí aparecen las opciones de respuesta.
 * La persona responde tocando (o con el conteo) y puede escribir dudas: el asistente
 * solo reformula la pregunta, nunca convierte el texto en una respuesta clínica.
 */
import { useChat } from '@ai-sdk/react'
import { DefaultChatTransport } from 'ai'
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { ComponentSpec } from '../catalog/components'
import type { Answer, LiteracyProfile, Locale } from '../contract/node'
import { FOCUS } from '../components/catalogComponents'
import { Arrive } from '../renderer/Arrive'
import { SpecView } from '../renderer/SpecView'
import { nextNode } from '../tree/tree'
import { uiString } from '../uiStrings/uiStrings'
import { DebugPanel } from './DebugPanel'
import { feedback, setSoundEnabled, soundEnabled } from './feedback'
import type { ChatMessage, ScreenData, TextState } from './messages'
import { StreamingText } from './StreamingText'
import { stopSpeaking } from './tts'

type Settings = { locale: Locale; profile: LiteracyProfile }

/** Un turno del asistente reconstruido a partir de las partes del mensaje. */
type Turn = { turn_id: string; connector?: { text: string; state: TextState }; live: ComponentSpec[]; screen?: ScreenData }

type ThreadItem =
  | { kind: 'user'; id: string; text: string; variant: 'answer' | 'doubt' }
  | { kind: 'turn'; id: string; turn: Turn; answered: boolean }
  | { kind: 'reply'; id: string; text: string; state: TextState }
  | { kind: 'finished'; id: string }

function buildThread(messages: ChatMessage[]): ThreadItem[] {
  const items: ThreadItem[] = []
  for (const m of messages) {
    if (m.role === 'user') {
      const kind = m.metadata?.kind
      if (kind === 'answer' || kind === 'doubt') {
        const text = m.parts.find((p) => p.type === 'text')?.text ?? ''
        items.push({ kind: 'user', id: m.id, text, variant: kind })
        // Una respuesta cierra los turnos anteriores.
        if (kind === 'answer') for (const it of items) if (it.kind === 'turn') it.answered = true
      }
      continue
    }
    // Un mensaje del asistente = un turno. Los componentes salen de las partes de
    // herramienta canónicas (guía "Generative UI" del AI SDK): solo se muestran las que
    // terminaron (output-available) y que el validador aceptó (output.ok).
    const turn: Turn = { turn_id: m.id, live: [] }
    let hasTurn = false
    for (const p of m.parts) {
      switch (p.type) {
        case 'data-connector':
          turn.connector = { text: p.data.text, state: p.data.state }
          hasTurn = true
          break
        case 'tool-show_component':
          hasTurn = true
          if (p.state === 'output-available' && p.output.ok) turn.live.push(p.output.component)
          break
        case 'data-screen':
          turn.screen = p.data
          hasTurn = true
          break
        case 'data-reply':
          items.push({ kind: 'reply', id: `${m.id}-reply`, text: p.data.text, state: p.data.state })
          break
        case 'data-finished':
          items.push({ kind: 'finished', id: `${m.id}-fin` })
          break
      }
    }
    if (hasTurn) items.push({ kind: 'turn', id: turn.turn_id, turn, answered: false })
  }
  return items
}

/** `apiBase`: prefijo de la API ('/api' en Vite; '/api/ui' dentro de apps/web). */
export function ChatShell({ apiBase = '/api' }: { apiBase?: string } = {}) {
  const [settings, setSettings] = useState<Settings>({ locale: 'es-AR', profile: 'low' })
  const [debug, setDebug] = useState(false)
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  const transport = useMemo(
    () =>
      new DefaultChatTransport<ChatMessage>({
        api: `${apiBase}/chat`,
        prepareSendMessagesRequest: ({ messages }) => ({ body: { messages, ...settingsRef.current } }),
      }),
    [],
  )
  const { messages, sendMessage, regenerate, setMessages, status, error } = useChat<ChatMessage>({ transport })
  const busy = status === 'submitted' || status === 'streaming'

  // Arranque (timeout + cleanup: una sola vez también en StrictMode).
  const start = () => void sendMessage({ text: 'start', metadata: { kind: 'start' } })
  useEffect(() => {
    const t = window.setTimeout(start, 0)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    document.documentElement.lang = settings.locale
  }, [settings.locale])

  const answers: Answer[] = messages.flatMap((m) => (m.role === 'user' && m.metadata?.kind === 'answer' ? [m.metadata.answer] : []))
  const items = buildThread(messages)
  const node = nextNode(answers)
  const activeTurn = [...items].reverse().find((i): i is Extract<ThreadItem, { kind: 'turn' }> => i.kind === 'turn' && !i.answered)
  const finished = items.some((i) => i.kind === 'finished')
  const lastMsg = messages.at(-1)
  const waitingFirstPart = busy && (lastMsg?.role === 'user' || (lastMsg?.role === 'assistant' && lastMsg.parts.length === 0))

  const onAnswer = (answer: Answer, label: string) => {
    stopSpeaking()
    feedback('confirm')
    void sendMessage({ text: label, metadata: { kind: 'answer', answer } })
  }

  const changeSettings = (next: Partial<Settings>) => {
    stopSpeaking()
    setSettings((s) => ({ ...s, ...next }))
    settingsRef.current = { ...settingsRef.current, ...next }
    // Regenera la pregunta actual con el nuevo idioma/perfil (si el último mensaje es un turno).
    if (!busy && lastMsg?.role === 'assistant' && lastMsg.parts.some((p) => p.type === 'data-screen')) void regenerate()
  }

  // Seguir el hilo mientras crece.
  const bottomRef = useRef<HTMLDivElement>(null)
  // Firma barata del contenido en vivo: cambia con cada palabra o componente que llega.
  const liveSig = `${messages.length}:${JSON.stringify(lastMsg?.parts ?? []).length}`
  useEffect(() => {
    void bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [liveSig, busy])

  // Foco en la pregunta cuando la pantalla queda lista (lectores de pantalla, teclado).
  const activeRef = useRef<HTMLDivElement>(null)
  const readyKey = activeTurn?.turn.screen?.turn_id
  useEffect(() => {
    if (readyKey) activeRef.current?.querySelector<HTMLElement>('[data-question-text]')?.focus({ preventScroll: true })
  }, [readyKey])

  const ui = (k: Parameters<typeof uiString>[1]) => uiString(settings.locale, k)

  return (
    <div className="mx-auto flex h-dvh max-w-xl flex-col bg-paper">
      <DemoBar apiBase={apiBase} settings={settings} onChange={changeSettings} debug={debug} onDebug={setDebug} />

      <main className="flex flex-1 flex-col gap-3 overflow-y-auto px-3 pb-4 pt-3">
        {items.map((it) => {
          if (it.kind === 'user')
            return (
              <Arrive key={it.id}>
                <p
                  className={`ml-auto w-fit max-w-[85%] rounded-3xl rounded-br-md px-4 py-3 text-xl ${
                    it.variant === 'answer' ? 'bg-action font-semibold text-white' : 'bg-white text-ink ring-1 ring-line'
                  }`}
                >
                  <span className="sr-only">{ui('you')}: </span>
                  {it.text}
                </p>
              </Arrive>
            )
          if (it.kind === 'reply')
            return (
              <AssistantRow key={it.id} label={ui('assistant')}>
                <Bubble>
                  <StreamingText text={it.text} state={it.state} />
                </Bubble>
              </AssistantRow>
            )
          if (it.kind === 'finished')
            return (
              <AssistantRow key={it.id} label={ui('assistant')}>
                <Bubble>
                  <p className="font-semibold" role="status">
                    {ui('finished')}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setMessages([])
                      start()
                    }}
                    className={`mt-3 min-h-12 rounded-2xl border-2 border-slate-800 bg-white px-4 text-lg font-semibold ${FOCUS}`}
                  >
                    ↺ {ui('restart')}
                  </button>
                </Bubble>
              </AssistantRow>
            )
          // Turno del asistente: conector + pantalla.
          const t = it.turn
          const isActive = activeTurn?.id === it.id && !!node
          return (
            <div key={it.id} className="flex flex-col gap-2" ref={isActive ? activeRef : undefined}>
              {t.connector && (
                <AssistantRow label={ui('assistant')}>
                  <Bubble>
                    <StreamingText text={t.connector.text} state={t.connector.state} />
                  </Bubble>
                </AssistantRow>
              )}
              {isActive && node && (t.live.length > 0 || t.screen) ? (
                <div className="ml-10 rounded-[28px] bg-white p-4 shadow-sm ring-1 ring-line">
                  <SpecView
                    key={t.turn_id}
                    node={node}
                    locale={t.screen?.spec.locale ?? settings.locale}
                    profile={t.screen?.spec.literacy_profile ?? settings.profile}
                    live={t.live}
                    spec={t.screen?.spec}
                    progress={t.screen?.progress ?? { current: answers.length + 1, total: answers.length + 1 }}
                    disabled={busy}
                    onAnswer={onAnswer}
                  />
                </div>
              ) : (
                !isActive && <PastQuestion turn={t} />
              )}
            </div>
          )
        })}

        {waitingFirstPart && (
          <AssistantRow label={ui('assistant')}>
            <Bubble>
              <span className="inline-flex gap-1 py-1" role="status" aria-label={ui('loading')}>
                {[0, 1, 2].map((i) => (
                  <span key={i} className="h-2.5 w-2.5 animate-bounce rounded-full bg-ink-soft" style={{ animationDelay: `${i * 120}ms` }} />
                ))}
              </span>
            </Bubble>
          </AssistantRow>
        )}
        {error && (
          <div className="rounded-2xl border-2 border-red-700 bg-red-50 p-3 text-red-950" role="alert">
            <p className="text-lg">{ui('error')}</p>
            <button type="button" onClick={() => void regenerate()} className={`mt-2 min-h-12 rounded-xl bg-white px-4 font-semibold ring-2 ring-red-700 ${FOCUS}`}>
              {ui('retry')}
            </button>
          </div>
        )}
        <div ref={bottomRef} />
      </main>

      {!finished && (
        <Composer
          disabled={busy || !activeTurn?.turn.screen}
          placeholder={ui('doubt_placeholder')}
          sendLabel={ui('send')}
          onSend={(text) => {
            stopSpeaking()
            feedback('send')
            void sendMessage({ text, metadata: { kind: 'doubt' } })
          }}
        />
      )}
      {debug && <DebugPanel screen={activeTurn?.turn.screen} liveCount={activeTurn?.turn.live.length ?? 0} answers={answers} />}
    </div>
  )
}

function AssistantRow({ children, label }: { children: ReactNode; label: string }) {
  return (
    <Arrive>
      <div className="flex items-end gap-2">
        <span aria-hidden className="mb-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-action text-white">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />
          </svg>
        </span>
        <div className="max-w-[85%]">
          <span className="sr-only">{label}: </span>
          {children}
        </div>
      </div>
    </Arrive>
  )
}

const Bubble = ({ children }: { children: ReactNode }) => (
  <div className="rounded-3xl rounded-bl-md bg-white px-4 py-3 text-xl leading-snug text-ink shadow-sm ring-1 ring-line">{children}</div>
)

/** Pregunta ya respondida: queda como registro en el hilo, sin controles. */
function PastQuestion({ turn }: { turn: Turn }) {
  const comps = turn.screen?.spec.components ?? turn.live
  const q = comps.find((x) => x.type === 'TextBlock' || x.type === 'DangerAlert') as { text: string; type: string } | undefined
  if (!q) return null
  return (
    <p
      className={`ml-10 w-fit max-w-[80%] rounded-2xl px-3 py-2 text-lg text-ink-soft ${
        q.type === 'DangerAlert' ? 'bg-red-50 ring-1 ring-red-300' : 'bg-white/70 ring-1 ring-line'
      }`}
    >
      {q.type === 'DangerAlert' && <span aria-hidden>⚠️ </span>}
      {q.text}
    </p>
  )
}

function Composer({ disabled, placeholder, sendLabel, onSend }: { disabled: boolean; placeholder: string; sendLabel: string; onSend: (t: string) => void }) {
  const [text, setText] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const t = text.trim()
    if (!t || disabled) return
    onSend(t)
    setText('')
  }
  return (
    <form onSubmit={submit} className="flex items-center gap-2 border-t border-line bg-paper p-2">
      <label className="sr-only" htmlFor="doubt">
        {placeholder}
      </label>
      <input
        id="doubt"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder}
        maxLength={300}
        autoComplete="off"
        className={`min-h-12 flex-1 rounded-full border-2 border-line bg-white px-4 text-lg text-ink placeholder:text-ink-soft ${FOCUS}`}
      />
      <button
        type="submit"
        disabled={disabled || !text.trim()}
        aria-label={sendLabel}
        className={`flex h-12 w-12 items-center justify-center rounded-full bg-action text-white disabled:bg-line ${FOCUS}`}
      >
        <svg aria-hidden viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
      </button>
    </form>
  )
}

/** Barra de DEMO (no es parte de la UI para usuarios finales). */
function DemoBar({
  apiBase,
  settings,
  onChange,
  debug,
  onDebug,
}: {
  apiBase: string
  settings: Settings
  onChange: (s: Partial<Settings>) => void
  debug: boolean
  onDebug: (d: boolean) => void
}) {
  const [clientId, setClientId] = useState('…')
  const [sound, setSound] = useState(soundEnabled())
  useEffect(() => {
    fetch(`${apiBase}/info`)
      .then((r) => r.json())
      .then((j: { client_id: string }) => setClientId(j.client_id))
      .catch(() => setClientId('?'))
  }, [apiBase])
  const sel = `min-h-10 rounded-lg border border-slate-600 bg-slate-700 px-2 text-sm text-white ${FOCUS}`
  const btn = `min-h-10 rounded-lg border border-slate-600 px-2 text-sm ${FOCUS}`
  return (
    <header className="flex flex-wrap items-center gap-2 bg-ink px-2 py-1.5 text-white">
      <a href="?" className={`text-sm font-bold text-white underline-offset-4 hover:underline ${FOCUS}`}>Inicio</a>
      <a href="?galeria" className={`text-sm font-bold text-amber-300 underline-offset-4 hover:underline ${FOCUS}`}>Galería</a>
      <select aria-label="Idioma" className={sel} value={settings.locale} onChange={(e) => onChange({ locale: e.target.value as Locale })}>
        <option value="es-AR">Español</option>
        <option value="en">English</option>
      </select>
      <select aria-label="Perfil de alfabetización" className={sel} value={settings.profile} onChange={(e) => onChange({ profile: e.target.value as LiteracyProfile })}>
        <option value="low">Alfab. baja</option>
        <option value="standard">Estándar</option>
      </select>
      <button
        type="button"
        aria-pressed={sound}
        aria-label="Sonidos de interfaz"
        onClick={() => {
          setSoundEnabled(!sound)
          setSound(!sound)
        }}
        className={btn}
      >
        {sound ? '🔔' : '🔕'}
      </button>
      <button type="button" aria-pressed={debug} onClick={() => onDebug(!debug)} className={`${btn} ${debug ? 'bg-amber-300 text-ink' : ''}`}>
        Detalle
      </button>
      <span className="ml-auto text-[11px] text-slate-300" title="Modelo activo (LLM_PROVIDER)">
        {clientId}
      </span>
    </header>
  )
}
