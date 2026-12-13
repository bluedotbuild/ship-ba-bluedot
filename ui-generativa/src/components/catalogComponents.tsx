/**
 * Implementaciones React del catálogo (shadcn/ui + lucide sobre Tailwind v4).
 *
 * Dirección visual: "libreta de salud". Papel frío, tinta azul, acción petróleo.
 * Decisiones deliberadas:
 *  - Sí/No NO usan verde/rojo: la UI no sugiere que una respuesta sea "buena" o "mala".
 *    El significado lo cargan el pictograma y el texto del nodo.
 *  - Cada opción es una tarjeta con pictograma + texto + su propio botón de audio (dentro
 *    de la tarjeta, no flotando aparte). Nada depende solo del texto.
 *  - "No sé" es una opción válida pero secundaria (borde punteado), siempre al final.
 *  - Áreas táctiles >= min_target_px y nunca < 48px; foco visible ámbar; alto contraste.
 */
import { Check, CircleHelp, MessageCircle, Mic, MicOff, RotateCcw, Send, Timer, TriangleAlert, Volume2 } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from './ui/button'
import { cn } from '../lib/utils'
import { feedback } from '../app/feedback'
import { FEATURES } from '../config/features'
import { speak, ttsAvailable } from '../app/tts'
import { useSpeechInput } from '../app/speechInput'
import { FREE_TEXT_CODE } from '../contract/node'
import type { ChoiceOptionSpec, ComponentOf } from '../catalog/components'
import { getPictogram } from '../pictograms/bank'
import { useScreen } from '../renderer/ScreenContext'
import { uiString } from '../uiStrings/uiStrings'
import { RollingCounter } from '../vendor/bencho/RollingCounter'
import '../vendor/bencho/RollingCounter.css'
import { RulerScrubber as Ruler } from '../vendor/bencho/RulerScrubber'
import '../vendor/bencho/RulerScrubber.css'

type P<T> = Omit<T, 'type' | 'id'>
const px = (n: number) => Math.max(48, n)
export const FOCUS = 'outline-none focus-visible:ring-4 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-white'

// --- piezas comunes ---------------------------------------------------------------

function SpeakerButton({ text, label, className, tone = 'light' }: { text: string; label: string; className?: string; tone?: 'light' | 'dark' }) {
  const { locale } = useScreen()
  if (!FEATURES.audio || !ttsAvailable()) return null
  return (
    <Button
      type="button"
      variant="ghost"
      size="touch-icon"
      onClick={(e) => {
        e.stopPropagation()
        speak(text, locale)
      }}
      aria-label={`${uiString(locale, 'listen')}: ${label}`}
      className={cn(tone === 'light' ? 'text-action hover:bg-action-soft' : 'text-white hover:bg-white/10 hover:text-white', FOCUS, className)}
    >
      <Volume2 />
    </Button>
  )
}

function Pictogram({ id, size }: { id: string; size: number }) {
  const p = getPictogram(id)
  // alt vacío: el texto de la opción está al lado (no leerlo dos veces).
  return p ? <img src={p.file} alt="" width={size} height={size} className="shrink-0 select-none" draggable={false} /> : null
}

type Variant = 'row' | 'tile' | 'unsure'

export function OptionCard({
  option,
  minTarget,
  variant = 'row',
  checked,
  onToggle,
}: {
  option: ChoiceOptionSpec
  minTarget: number
  variant?: Variant
  /** Modo tildable (selección múltiple): el estado lo maneja el padre. */
  checked?: boolean
  onToggle?: () => void
}) {
  const { choose, pending, disabled, profile } = useScreen()
  const selected = checked ?? pending?.code === option.code
  const big = profile === 'low'
  const isTile = variant === 'tile'
  const isUnsure = variant === 'unsure' || option.code === 'unsure'
  const pic = isUnsure ? 44 : isTile ? (big ? 72 : 64) : big ? 60 : 52
  return (
    <div className="relative h-full">
      <button
        type="button"
        disabled={disabled}
        aria-pressed={selected}
        data-code={option.code}
        onClick={() => {
          if (onToggle) return onToggle()
          feedback('select')
          choose({ code: option.code, label: option.label, modality: 'tap' })
        }}
        style={{ minHeight: px(minTarget) }}
        className={cn(
          'flex h-full w-full items-center gap-3 rounded-[22px] border-2 bg-white text-start break-words text-ink transition-[border-color,background-color,transform] duration-150 active:scale-[0.985] disabled:opacity-50',
          // Tarjeta grande: pictograma arriba a la izquierda, texto abajo; el audio vive en la esquina libre.
          isTile ? 'flex-col items-start justify-between gap-4 p-3.5' : cn('py-2.5 pl-2.5', FEATURES.audio ? 'pr-16' : 'pr-4'),
          isUnsure ? 'border-dashed border-ink-soft/50 bg-transparent' : 'border-line shadow-[0_2px_0_var(--line)] hover:border-ink-soft',
          selected && 'border-action bg-action-soft shadow-none ring-2 ring-action',
          FOCUS,
        )}
      >
        <Pictogram id={option.pictogram_id} size={pic} />
        <span className={cn('font-bold leading-tight', isUnsure ? 'text-lg font-semibold text-ink-soft' : big ? 'text-[1.4rem]' : 'text-xl')}>{option.label}</span>
        {selected && (
          <span aria-hidden className="absolute -left-2 -top-2 flex size-8 items-center justify-center rounded-full bg-action text-white ring-4 ring-white">
            <Check className="size-4" strokeWidth={3} />
          </span>
        )}
      </button>
      {option.audio_text && (
        <SpeakerButton
          text={option.audio_text}
          label={option.label}
          className={cn('absolute', isTile ? 'right-1.5 top-1.5' : 'right-2 top-1/2 -translate-y-1/2')}
        />
      )}
    </div>
  )
}

const Group = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div role="group" className={cn('flex flex-col gap-3', className)}>
    {children}
  </div>
)

// --- pregunta ---------------------------------------------------------------------

export function TextBlock({ text, role }: P<ComponentOf<'TextBlock'>>) {
  const { profile } = useScreen()
  return (
    <h2
      data-question-text={role === 'question' || undefined}
      tabIndex={-1}
      className={cn('text-balance rounded-md font-bold leading-[1.2] tracking-[-0.01em] text-ink', profile === 'low' ? 'text-[1.75rem]' : 'text-2xl', FOCUS)}
    >
      {text}
    </h2>
  )
}

export function DangerAlert({ text }: P<ComponentOf<'DangerAlert'>>) {
  const { profile } = useScreen()
  return (
    <div className="-mx-1 flex gap-3 rounded-2xl border-l-[6px] border-alert bg-alert-soft py-3 pl-3 pr-2">
      <TriangleAlert aria-hidden className="mt-1 size-7 shrink-0 text-alert" strokeWidth={2.5} />
      <h2
        data-question-text
        tabIndex={-1}
        className={cn('text-balance rounded-md font-bold leading-[1.2] text-ink', profile === 'low' ? 'text-[1.6rem]' : 'text-[1.4rem]', FOCUS)}
      >
        {text}
      </h2>
    </div>
  )
}

export function AudioPrompt({ text }: P<ComponentOf<'AudioPrompt'>>) {
  const { locale } = useScreen()
  const [played, setPlayed] = useState(false)
  if (!FEATURES.audio || !ttsAvailable()) return null
  return (
    <Button
      type="button"
      variant="secondary"
      size="touch-sm"
      onClick={() => {
        speak(text, locale)
        setPlayed(true)
      }}
      className={cn('w-fit self-start bg-action-soft pl-2 pr-5 text-action', FOCUS)}
    >
      <span className="flex size-8 items-center justify-center rounded-full bg-action text-white">
        {played ? <RotateCcw className="size-4" /> : <Volume2 className="size-4" />}
      </span>
      {uiString(locale, played ? 'repeat' : 'listen')}
    </Button>
  )
}

// --- componentes de respuesta ------------------------------------------------------

export function YesNoUnsure({ options, min_target_px }: P<ComponentOf<'YesNoUnsure'>>) {
  const main = options.filter((o) => o.code !== 'unsure')
  const unsure = options.find((o) => o.code === 'unsure')
  return (
    <Group>
      <div className="grid grid-cols-2 gap-3">
        {main.map((o) => (
          <OptionCard key={o.code} option={o} minTarget={Math.max(min_target_px, 148)} variant="tile" />
        ))}
      </div>
      {unsure && <OptionCard option={unsure} minTarget={min_target_px} variant="unsure" />}
    </Group>
  )
}

export function PictogramChoice({ options, layout, min_target_px }: P<ComponentOf<'PictogramChoice'>>) {
  const { profile } = useScreen()
  const grid = layout === 'grid' && profile !== 'low'
  const main = options.filter((o) => o.code !== 'unsure')
  const unsure = options.find((o) => o.code === 'unsure')
  // scroll: más de 8 opciones. Todas quedan en el DOM; el contenedor scrollea.
  const cls = grid ? 'grid grid-cols-2 gap-3' : layout === 'scroll' ? 'flex max-h-[60vh] flex-col gap-3 overflow-y-auto rounded-[22px] p-1 ring-2 ring-line' : 'flex flex-col gap-3'
  return (
    <Group>
      <div className={cls} data-layout={layout} tabIndex={layout === 'scroll' ? 0 : undefined}>
        {main.map((o) => (
          <OptionCard key={o.code} option={o} minTarget={grid ? Math.max(min_target_px, 148) : min_target_px} variant={grid ? 'tile' : 'row'} />
        ))}
      </div>
      {unsure && <OptionCard option={unsure} minTarget={min_target_px} variant="unsure" />}
    </Group>
  )
}

export function FacesScale({ options, min_target_px }: P<ComponentOf<'FacesScale'>>) {
  const faces = options.filter((o) => o.code !== 'unsure')
  const unsure = options.find((o) => o.code === 'unsure')
  return (
    <Group>
      <div className="grid grid-cols-2 gap-3 min-[480px]:grid-cols-4">
        {faces.map((o) => (
          <OptionCard key={o.code} option={o} minTarget={Math.max(min_target_px, 140)} variant="tile" />
        ))}
      </div>
      {/* Guía tenue de "menos a más", sin colores que sugieran gravedad. */}
      <div aria-hidden className="mx-2 h-1.5 rounded-full bg-gradient-to-r from-line to-ink-soft" />
      {unsure && <OptionCard option={unsure} minTarget={min_target_px} variant="unsure" />}
    </Group>
  )
}

export function NumberStepper({ min, max, step, unit_label, unsure_option, min_target_px }: P<ComponentOf<'NumberStepper'>>) {
  const { locale, choose, disabled } = useScreen()
  const [value, setValue] = useState<number>(min)
  const size = px(Math.max(min_target_px, 64))
  return (
    <Group>
      {/* Contador tipo odómetro (Bencho): tocar, mantener apretado o arrastrar el número. */}
      <div className="flex justify-center rounded-[24px] bg-white p-1 ring-2 ring-line [&_.rct]:w-full [&_.rct]:justify-between [&_.rct-num]:flex-1">
        <RollingCounter
          value={value}
          onChange={setValue}
          min={min}
          max={max}
          step={step}
          cell={72}
          button={size}
          corner={22}
          disabled={disabled}
          labels={{ less: uiString(locale, 'number_less'), more: uiString(locale, 'number_more'), value: unit_label ?? uiString(locale, 'number_done') }}
        />
      </div>
      {unit_label && <p className="-mt-1 text-center text-xl font-bold text-ink-soft">{unit_label}</p>}
      <Button
        type="button"
        size="touch"
        disabled={disabled}
        style={{ minHeight: px(min_target_px) }}
        onClick={() => choose({ code: String(value), label: unit_label ? `${value} ${unit_label}` : String(value), modality: 'tap' })}
        className={cn('w-full text-xl', FOCUS)}
      >
        <Check className="size-6" strokeWidth={3} />
        {uiString(locale, 'number_done')}
      </Button>
      {unsure_option && <OptionCard option={unsure_option} minTarget={min_target_px} variant="unsure" />}
    </Group>
  )
}

/** Medida con regla (Bencho Time scrubber adaptado): se arrastra la regla bajo la marca. */
export function RulerScrubber({ min, max, step, unit_label: unit, unsure_option, min_target_px }: P<ComponentOf<'RulerScrubber'>>) {
  const { locale, choose, disabled } = useScreen()
  const [value, setValue] = useState<number>(min)
  return (
    <Group>
      <div className="rounded-[24px] ring-2 ring-line">
        <Ruler value={value} onChange={setValue} min={min} max={max} step={step} unit={unit} label={unit ? `${uiString(locale, 'number_done')} (${unit})` : uiString(locale, 'number_done')} disabled={disabled} />
      </div>
      <Button
        type="button"
        size="touch"
        disabled={disabled}
        style={{ minHeight: px(min_target_px) }}
        onClick={() => choose({ code: String(value), label: unit ? `${value} ${unit}` : String(value), modality: 'tap' })}
        className={cn('w-full text-xl', FOCUS)}
      >
        <Check className="size-6" strokeWidth={3} />
        {uiString(locale, 'number_done')}
      </Button>
      {unsure_option && <OptionCard option={unsure_option} minTarget={min_target_px} variant="unsure" />}
    </Group>
  )
}

/** Edad en años + meses (-> meses) o en días para menores de 1 mes. Solo captura el número. */
export function AgeInput({ mode, unsure_option, min_target_px }: P<ComponentOf<'AgeInput'>>) {
  const { locale, choose, disabled } = useScreen()
  const modes = mode === 'years_months_or_days' ? (['years_months', 'days'] as const) : ([mode] as const)
  const [current, setCurrent] = useState<'years_months' | 'days'>(modes[0])
  const [years, setYears] = useState(0)
  const [months, setMonths] = useState(0)
  const [days, setDays] = useState(0)
  const size = px(Math.max(min_target_px, 64))
  const counter = (label: string, value: number, onChange: (n: number) => void, max: number) => (
    <div className="flex flex-col gap-1">
      <span className="text-lg font-bold text-ink-soft">{label}</span>
      <div className="flex justify-center rounded-[24px] bg-white p-1 ring-2 ring-line [&_.rct]:w-full [&_.rct]:justify-between [&_.rct-num]:flex-1">
        <RollingCounter
          value={value}
          onChange={onChange}
          min={0}
          max={max}
          step={1}
          cell={64}
          button={size}
          corner={22}
          disabled={disabled}
          labels={{ less: uiString(locale, 'number_less'), more: uiString(locale, 'number_more'), value: label }}
        />
      </div>
    </div>
  )
  const lower = (k: 'age_years' | 'age_months' | 'age_days') => uiString(locale, k).toLowerCase()
  return (
    <Group>
      {modes.length > 1 && (
        <div role="radiogroup" className="grid grid-cols-2 gap-2 rounded-[22px] bg-white p-1 ring-2 ring-line">
          {modes.map((md) => (
            <button
              key={md}
              type="button"
              role="radio"
              aria-checked={current === md}
              onClick={() => setCurrent(md)}
              className={cn('min-h-12 rounded-[18px] px-2 text-lg font-bold', current === md ? 'bg-action text-white' : 'text-ink-soft hover:bg-action-soft', FOCUS)}
            >
              {uiString(locale, md === 'days' ? 'age_mode_days' : 'age_mode_ym')}
            </button>
          ))}
        </div>
      )}
      {current === 'years_months' ? (
        <>
          {counter(uiString(locale, 'age_years'), years, setYears, 18)}
          {counter(uiString(locale, 'age_months'), months, setMonths, 11)}
        </>
      ) : (
        counter(uiString(locale, 'age_days'), days, setDays, 31)
      )}
      <Button
        type="button"
        size="touch"
        disabled={disabled}
        style={{ minHeight: px(min_target_px) }}
        onClick={() =>
          current === 'years_months'
            ? choose({ code: String(years * 12 + months), label: `${years} ${lower('age_years')}, ${months} ${lower('age_months')}`, modality: 'tap', value_unit: 'months' })
            : choose({ code: String(days), label: `${days} ${lower('age_days')}`, modality: 'tap', value_unit: 'days' })
        }
        className={cn('w-full text-xl', FOCUS)}
      >
        <Check className="size-6" strokeWidth={3} />
        {uiString(locale, 'number_done')}
      </Button>
      {unsure_option && <OptionCard option={unsure_option} minTarget={min_target_px} variant="unsure" />}
    </Group>
  )
}

/** Texto libre (teclado o voz). Se devuelve crudo en Answer.text: la UI no lo interpreta. */
export function FreeText({ voice, unsure_option, min_target_px }: P<ComponentOf<'FreeText'>>) {
  const { locale, choose, disabled } = useScreen()
  const [text, setText] = useState('')
  const [usedVoice, setUsedVoice] = useState(false)
  const speech = useSpeechInput(locale, (t) => {
    setUsedVoice(true)
    setText((prev) => (prev ? `${prev} ${t}` : t))
  })
  return (
    <Group>
      <textarea
        rows={4}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={uiString(locale, 'text_placeholder')}
        aria-label={uiString(locale, 'text_placeholder')}
        className={cn('w-full rounded-[22px] border-2 border-line bg-white p-4 text-xl leading-snug text-ink placeholder:text-ink-soft/70', FOCUS)}
      />
      {voice && speech.supported && (
        <Button
          type="button"
          variant="secondary"
          size="touch"
          aria-pressed={speech.listening}
          onClick={speech.listening ? speech.stop : speech.start}
          className={cn('w-full bg-action-soft text-lg text-action', FOCUS)}
        >
          {speech.listening ? <MicOff /> : <Mic />}
          {uiString(locale, speech.listening ? 'voice_stop' : 'voice_start')}
        </Button>
      )}
      <Button
        type="button"
        size="touch"
        disabled={disabled || !text.trim()}
        style={{ minHeight: px(min_target_px) }}
        onClick={() => choose({ code: FREE_TEXT_CODE, label: text, text, modality: usedVoice ? 'voice' : 'text' })}
        className={cn('w-full text-xl', FOCUS)}
      >
        <Send className="size-6" />
        {uiString(locale, 'send')}
      </Button>
      {unsure_option && <OptionCard option={unsure_option} minTarget={min_target_px} variant="unsure" />}
    </Group>
  )
}

/** El cuidador toca una vez por evento durante `duration_s`. Solo captura el número: no interpreta. */
export function CountTimer({ duration_s, unsure_option, min_target_px }: P<ComponentOf<'CountTimer'>>) {
  const { locale, choose, disabled } = useScreen()
  const [phase, setPhase] = useState<'idle' | 'running' | 'done'>('idle')
  const [left, setLeft] = useState(duration_s)
  const [count, setCount] = useState(0)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearInterval(timer.current), [])

  const start = () => {
    setCount(0)
    setLeft(duration_s)
    setPhase('running')
    const end = Date.now() + duration_s * 1000
    timer.current = window.setInterval(() => {
      const s = Math.max(0, (end - Date.now()) / 1000)
      setLeft(s)
      if (s <= 0) {
        window.clearInterval(timer.current)
        setPhase('done')
      }
    }, 100)
  }
  const R = 26
  const C = 2 * Math.PI * R

  return (
    <Group>
      {phase === 'idle' && (
        <Button type="button" size="touch" disabled={disabled} onClick={start} style={{ minHeight: px(min_target_px) }} className={cn('w-full text-xl', FOCUS)}>
          <Timer className="size-6" />
          {uiString(locale, 'count_start')}
        </Button>
      )}
      {phase === 'running' && (
        <>
          <div className="flex items-center justify-center gap-3" aria-live="off">
            <svg viewBox="0 0 64 64" className="size-16 -rotate-90" aria-hidden>
              <circle cx="32" cy="32" r={R} fill="none" stroke="var(--line)" strokeWidth="6" />
              <circle
                cx="32"
                cy="32"
                r={R}
                fill="none"
                stroke="var(--action)"
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={C}
                strokeDashoffset={C * (1 - left / duration_s)}
              />
            </svg>
            <span className="text-2xl font-bold tabular-nums text-ink">
              {Math.ceil(left)} <span className="text-lg font-semibold text-ink-soft">{uiString(locale, 'count_seconds')}</span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              feedback('count')
              setCount((c) => c + 1)
            }}
            className={cn(
              'flex min-h-60 flex-col items-center justify-center gap-1 rounded-[32px] bg-action text-white shadow-[0_6px_0_#073c46] transition-transform active:translate-y-1 active:shadow-[0_2px_0_#073c46]',
              FOCUS,
            )}
          >
            <span key={count} className="text-[5rem] font-bold tabular-nums leading-none animate-in zoom-in-90 duration-150">
              {count}
            </span>
            <span className="text-xl font-semibold opacity-90">{uiString(locale, 'count_tap')}</span>
          </button>
        </>
      )}
      {phase === 'done' && (
        <>
          <p className="flex items-baseline justify-center gap-2 text-ink" role="status">
            <span className="text-xl font-semibold">{uiString(locale, 'count_done_prompt')}</span>
            <span className="text-5xl font-bold tabular-nums">{count}</span>
          </p>
          <Button
            type="button"
            size="touch"
            disabled={disabled}
            style={{ minHeight: px(min_target_px) }}
            onClick={() => choose({ code: String(count), label: String(count), modality: 'timer' })}
            className={cn('w-full text-xl', FOCUS)}
          >
            <Check className="size-6" strokeWidth={3} />
            {uiString(locale, 'number_done')}
          </Button>
          <Button type="button" variant="ghost" size="touch-sm" onClick={start} className={cn('self-center text-action', FOCUS)}>
            <RotateCcw />
            {uiString(locale, 'repeat')}
          </Button>
        </>
      )}
      {unsure_option && phase !== 'running' && <OptionCard option={unsure_option} minTarget={min_target_px} variant="unsure" />}
    </Group>
  )
}

// --- soporte ----------------------------------------------------------------------

export function HelpButton({ label, rephrase_text, generated }: P<ComponentOf<'HelpButton'>>) {
  const { locale } = useScreen()
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-col items-center gap-2 pt-1">
      {open && (
        <p
          className="flex w-full items-start gap-2 rounded-2xl bg-action-soft p-3 text-lg leading-snug text-ink animate-in fade-in slide-in-from-bottom-1 duration-200"
          role="status"
        >
          <MessageCircle aria-hidden className="mt-0.5 size-5 shrink-0 text-action" />
          <span>
            {generated && <span className="mb-0.5 block text-sm font-bold uppercase tracking-wide text-action">{uiString(locale, 'rephrased_label')}</span>}
            {rephrase_text}
          </span>
        </p>
      )}
      <Button
        type="button"
        variant="ghost"
        size="touch-sm"
        aria-expanded={open}
        onClick={() => {
          feedback('help')
          setOpen(true)
          if (FEATURES.audio) speak(rephrase_text, locale)
        }}
        className={cn('text-action hover:bg-action-soft hover:text-action', FOCUS)}
      >
        <CircleHelp />
        {label}
      </Button>
    </div>
  )
}

export function ConfirmReadback({ prompt_label, confirm_label, change_label }: P<ComponentOf<'ConfirmReadback'>>) {
  const { pending, confirm, change, locale, disabled } = useScreen()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!pending) return
    if (FEATURES.audio) speak(`${prompt_label} ${pending.label}`, locale)
    ref.current?.focus()
  }, [pending, prompt_label, locale])
  if (!pending) return null
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="group"
      aria-label={prompt_label}
      className={cn('flex flex-col gap-3 rounded-[24px] bg-ink p-4 text-white animate-in fade-in slide-in-from-bottom-2 duration-200', FOCUS)}
    >
      <div className="flex items-center gap-2">
        <p className="flex-1 text-lg leading-snug">
          <span className="opacity-80">{prompt_label}</span> <strong className="block text-2xl">{pending.label}</strong>
        </p>
        <SpeakerButton text={`${prompt_label} ${pending.label}`} label={pending.label} tone="dark" />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" size="touch" disabled={disabled} onClick={confirm} className={cn('bg-white text-ink hover:bg-white/90', FOCUS)}>
          <Check className="size-6" strokeWidth={3} />
          {confirm_label}
        </Button>
        <Button
          type="button"
          size="touch"
          variant="outline"
          onClick={change}
          className={cn('border-white/40 bg-transparent text-white hover:bg-white/10 hover:text-white', FOCUS)}
        >
          <RotateCcw />
          {change_label}
        </Button>
      </div>
    </div>
  )
}

export function ProgressDots() {
  const { progress, locale } = useScreen()
  const label = uiString(locale, 'progress').replace('{current}', String(progress.current)).replace('{total}', String(progress.total))
  return (
    <div className="flex gap-1" role="img" aria-label={label}>
      {Array.from({ length: progress.total }, (_, i) => (
        <span key={i} className={cn('h-1.5 flex-1 rounded-full', i < progress.current - 1 ? 'bg-action' : i === progress.current - 1 ? 'bg-ink' : 'bg-line')} />
      ))}
    </div>
  )
}

export { BodyMap, MultiChoice, ObservationScale, TemperatureInput } from './measureComponents'
