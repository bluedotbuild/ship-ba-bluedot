/**
 * Componentes de medición y selección compuesta: TemperatureInput, MultiChoice, BodyMap.
 *
 * Regla de oro: muestran SOLO lo que manda el nodo. Ninguno pinta rangos "normal/alto",
 * colores de gravedad ni marcas de umbral: eso sería interpretar, y lo decide el árbol.
 */
import { Check, Minus, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { feedback } from '../app/feedback'
import type { BodyOptionSpec, ChoiceOptionSpec, ComponentOf } from '../catalog/components'
import type { Locale } from '../contract/node'
import { getPictogram } from '../pictograms/bank'
import { BODY_REGIONS, getRegion, type BodyRegion } from '../pictograms/bodyRegions'
import { useScreen } from '../renderer/ScreenContext'
import { uiString } from '../uiStrings/uiStrings'
import { FOCUS, OptionCard } from './catalogComponents'

type P<T> = Omit<T, 'type' | 'id'>
const px = (n: number) => Math.max(48, n)

/** Formato local (coma decimal en es-AR) para MOSTRAR; el código que viaja al árbol usa punto. */
const fmt = (v: number, decimals: number, locale: Locale) =>
  v.toLocaleString(locale === 'es-AR' ? 'es-AR' : 'en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
const round = (v: number, decimals: number) => Number(v.toFixed(decimals))

// --- Temperatura -------------------------------------------------------------------

/**
 * Termómetro para cargar una temperatura MEDIDA. Arranca vacío a propósito: un valor
 * inicial (p. ej. 37) ancla la respuesta y sugiere qué es "normal".
 * Se carga arrastrando sobre el termómetro (grueso), con − / + (fino) o tipeando el número.
 */
export function TemperatureInput({ min, max, step, decimals, unit_label, unsure_option, min_target_px }: P<ComponentOf<'TemperatureInput'>>) {
  const { locale, choose, disabled } = useScreen()
  const [value, setValue] = useState<number | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const tube = useRef<SVGRectElement>(null)
  const clamp = (v: number) => round(Math.min(max, Math.max(min, Math.round(v / step) * step)), decimals)
  const mid = clamp((min + max) / 2)
  const bump = (dir: 1 | -1) => setValue((v) => clamp((v ?? mid) + dir * step))
  const frac = value === null ? 0 : (value - min) / (max - min)

  // Arrastrar sobre el tubo: arriba = más.
  const fromPointer = (clientY: number) => {
    const r = tube.current?.getBoundingClientRect()
    if (!r) return
    const f = 1 - (clientY - r.top) / r.height
    setValue(clamp(min + Math.min(1, Math.max(0, f)) * (max - min)))
  }
  const dragging = useRef(false)

  // Mantener apretado − / + repite.
  const hold = useRef<number | undefined>(undefined)
  const press = (dir: 1 | -1) => {
    bump(dir)
    const t0 = Date.now()
    const again = () => {
      bump(dir)
      hold.current = window.setTimeout(again, Date.now() - t0 > 1200 ? 50 : 110)
    }
    hold.current = window.setTimeout(again, 380)
  }
  const release = () => window.clearTimeout(hold.current)
  useEffect(() => release, [])

  const TUBE = { x: 22, y: 10, w: 20, h: 150 }
  const fillH = TUBE.h * frac
  const stepBtn = cn('size-16 rounded-full border-2 border-ink bg-white text-ink hover:bg-action-soft disabled:border-line disabled:text-line', FOCUS)

  return (
    <div role="group" className="flex flex-col gap-3">
      <div className="flex items-stretch gap-3 rounded-[24px] bg-white p-3 ring-2 ring-line">
        {/* Termómetro: neutro, sin zonas de color ni marcas de umbral. */}
        <svg
          viewBox="0 0 64 200"
          className="h-56 w-16 shrink-0 cursor-ns-resize touch-none select-none"
          aria-hidden
          onPointerDown={(e) => {
            if (disabled) return
            dragging.current = true
            e.currentTarget.setPointerCapture(e.pointerId)
            fromPointer(e.clientY)
          }}
          onPointerMove={(e) => dragging.current && fromPointer(e.clientY)}
          onPointerUp={() => (dragging.current = false)}
          onPointerCancel={() => (dragging.current = false)}
        >
          <rect ref={tube} x={TUBE.x} y={TUBE.y} width={TUBE.w} height={TUBE.h} rx={10} fill="var(--paper)" stroke="var(--ink)" strokeWidth={3} />
          {Array.from({ length: 8 }, (_, i) => (
            <line key={i} x1={TUBE.x + TUBE.w + 4} x2={TUBE.x + TUBE.w + (i % 2 ? 8 : 14)} y1={TUBE.y + 8 + (i * (TUBE.h - 16)) / 7} y2={TUBE.y + 8 + (i * (TUBE.h - 16)) / 7} stroke="var(--line)" strokeWidth={2} />
          ))}
          <rect
            x={TUBE.x + 5}
            y={TUBE.y + TUBE.h - fillH}
            width={TUBE.w - 10}
            height={fillH + 12}
            rx={5}
            fill="var(--action)"
            style={{ transition: dragging.current ? 'none' : 'y 220ms ease, height 220ms ease' }}
          />
          <circle cx={TUBE.x + TUBE.w / 2} cy={TUBE.y + TUBE.h + 18} r={18} fill={value === null ? 'var(--paper)' : 'var(--action)'} stroke="var(--ink)" strokeWidth={3} />
        </svg>

        <div className="flex flex-1 flex-col items-center justify-center gap-3">
          <label className="flex items-baseline justify-center gap-1 text-ink">
            <span className="sr-only">{unit_label}</span>
            <input
              inputMode="decimal"
              disabled={disabled}
              value={draft ?? (value === null ? '' : fmt(value, decimals, locale))}
              placeholder={decimals ? (locale === 'es-AR' ? '--,-' : '--.-') : '--'}
              onFocus={() => setDraft(value === null ? '' : fmt(value, decimals, locale))}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => {
                const n = Number((draft ?? '').replace(',', '.'))
                if (draft && Number.isFinite(n)) setValue(clamp(n))
                setDraft(null)
              }}
              className={cn('w-[5.5ch] rounded-xl bg-transparent text-right text-[3.25rem] font-bold tabular-nums leading-none placeholder:text-line', FOCUS)}
            />
            <span className="text-2xl font-bold text-ink-soft">{unit_label}</span>
          </label>
          <div className="flex gap-3">
            <Button type="button" variant="outline" aria-label={uiString(locale, 'number_less')} disabled={disabled || (value !== null && value <= min)} className={stepBtn} onPointerDown={() => press(-1)} onPointerUp={release} onPointerLeave={release} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && bump(-1)}>
              <Minus className="size-7" strokeWidth={3} />
            </Button>
            <Button type="button" variant="outline" aria-label={uiString(locale, 'number_more')} disabled={disabled || (value !== null && value >= max)} className={stepBtn} onPointerDown={() => press(1)} onPointerUp={release} onPointerLeave={release} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && bump(1)}>
              <Plus className="size-7" strokeWidth={3} />
            </Button>
          </div>
        </div>
      </div>
      <Button
        type="button"
        size="touch"
        disabled={disabled || value === null}
        style={{ minHeight: px(min_target_px) }}
        onClick={() => value !== null && choose({ code: value.toFixed(decimals), label: `${fmt(value, decimals, locale)} ${unit_label}`, modality: 'tap' })}
        className={cn('w-full text-xl', FOCUS)}
      >
        <Check className="size-6" strokeWidth={3} />
        {uiString(locale, 'number_done')}
      </Button>
      {unsure_option && <OptionCard option={unsure_option} minTarget={min_target_px} variant="unsure" />}
    </div>
  )
}

// --- Selección múltiple -------------------------------------------------------------

export function MultiChoice({ options, layout, exclusive_codes, hint_label, submit_label, min_target_px }: P<ComponentOf<'MultiChoice'>>) {
  const { choose, disabled, profile } = useScreen()
  const [picked, setPicked] = useState<string[]>([])
  const grid = layout === 'grid' && profile !== 'low'
  // "No sé" y los códigos excluyentes del nodo no se combinan con otros.
  const exclusive = new Set([...exclusive_codes, 'unsure'])
  const toggle = (code: string) => {
    feedback('select')
    setPicked((cur) => {
      if (cur.includes(code)) return cur.filter((c) => c !== code)
      if (exclusive.has(code)) return [code]
      return [...cur.filter((c) => !exclusive.has(c)), code]
    })
  }
  const main = options.filter((o) => o.code !== 'unsure')
  const unsure = options.find((o) => o.code === 'unsure')
  const submit = () => {
    const chosen = options.filter((o) => picked.includes(o.code))
    choose({ code: chosen.map((o) => o.code).join(','), codes: chosen.map((o) => o.code), label: chosen.map((o) => o.label).join(', '), modality: 'tap' })
  }
  const card = (o: ChoiceOptionSpec, variant: 'row' | 'tile' | 'unsure') => (
    <OptionCard key={o.code} option={o} minTarget={variant === 'tile' ? Math.max(min_target_px, 148) : min_target_px} variant={variant} checked={picked.includes(o.code)} onToggle={() => toggle(o.code)} />
  )
  return (
    <div role="group" className="flex flex-col gap-3">
      <p className="text-base font-semibold text-ink-soft">{hint_label}</p>
      <div className={grid ? 'grid grid-cols-2 gap-3' : 'flex flex-col gap-3'}>{main.map((o) => card(o, grid ? 'tile' : 'row'))}</div>
      {unsure && card(unsure, 'unsure')}
      <Button type="button" size="touch" disabled={disabled || picked.length === 0} style={{ minHeight: px(min_target_px) }} onClick={submit} className={cn('w-full text-xl', FOCUS)}>
        <Check className="size-6" strokeWidth={3} />
        {submit_label}
        {picked.length > 0 && <span className="ml-1 rounded-full bg-white/20 px-2 py-0.5 text-base tabular-nums">{picked.length}</span>}
      </Button>
    </div>
  )
}

// --- Mapa del cuerpo ------------------------------------------------------------------

/** Silueta PLACEHOLDER (viewBox 120x260). Reemplazar por una ilustración validada. */
function Silhouette() {
  return (
    <g fill="var(--paper)" stroke="var(--ink-soft)" strokeWidth={2}>
      <ellipse cx={60} cy={30} rx={22} ry={24} />
      <rect x={50} y={52} width={20} height={20} rx={6} />
      <rect x={32} y={70} width={56} height={98} rx={20} />
      <rect x={8} y={76} width={22} height={84} rx={11} />
      <rect x={90} y={76} width={22} height={84} rx={11} />
      <rect x={36} y={164} width={22} height={90} rx={11} />
      <rect x={62} y={164} width={22} height={90} rx={11} />
    </g>
  )
}

function RegionShape({ zone, className, ...rest }: { zone: BodyRegion; className?: string } & Omit<React.SVGProps<SVGElement>, 'r'>) {
  const s = zone.shape
  return s.kind === 'ellipse' ? (
    <ellipse cx={s.cx} cy={s.cy} rx={s.rx} ry={s.ry} className={className} {...(rest as React.SVGProps<SVGEllipseElement>)} />
  ) : (
    <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={s.r} className={className} {...(rest as React.SVGProps<SVGRectElement>)} />
  )
}

/** Mini silueta con una región marcada: el "pictograma" de cada fila de la lista. */
function MiniBody({ region, on }: { region: string; on: boolean }) {
  const r = getRegion(region)
  return (
    <svg viewBox="0 0 120 260" className="h-14 w-7 shrink-0" aria-hidden>
      <Silhouette />
      {r && <RegionShape zone={r} fill={on ? 'var(--action)' : 'var(--ink)'} />}
    </svg>
  )
}

export function BodyMap({ options, hint_label, unsure_option, min_target_px }: P<ComponentOf<'BodyMap'>>) {
  const { choose, pending, disabled } = useScreen()
  const pick = (o: BodyOptionSpec) => {
    feedback('select')
    choose({ code: o.code, label: o.label, modality: 'tap' })
  }
  const byRegion = new Map(options.map((o) => [o.region, o]))
  return (
    <div role="group" className="flex flex-col gap-3">
      <p className="text-base font-semibold text-ink-soft">{hint_label}</p>
      <div className="flex justify-center rounded-[24px] bg-white py-3 ring-2 ring-line">
        <svg viewBox="0 0 120 260" className="h-72 w-auto" role="img" aria-label={hint_label}>
          <Silhouette />
          {BODY_REGIONS.filter((r) => byRegion.has(r.id)).map((r) => {
            const o = byRegion.get(r.id)!
            const on = pending?.code === o.code
            return (
              <RegionShape
                key={r.id}
                zone={r}
                role="button"
                tabIndex={disabled ? -1 : 0}
                aria-label={o.label}
                aria-pressed={on}
                onClick={() => !disabled && pick(o)}
                onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && !disabled && pick(o)}
                className={cn(
                  'cursor-pointer outline-none transition-[fill,opacity] duration-150 focus-visible:stroke-focus focus-visible:[stroke-width:5]',
                  on ? 'fill-action stroke-ink [stroke-width:3]' : 'fill-action/25 stroke-action [stroke-width:2] hover:fill-action/45',
                )}
              />
            )
          })}
        </svg>
      </div>
      <div className="flex flex-col gap-2">
        {options.map((o) => {
          const on = pending?.code === o.code
          return (
            <button
              key={o.code}
              type="button"
              disabled={disabled}
              aria-pressed={on}
              onClick={() => pick(o)}
              style={{ minHeight: px(min_target_px) }}
              className={cn(
                'flex items-center gap-3 rounded-[20px] border-2 bg-white px-3 text-left text-xl font-bold text-ink disabled:opacity-50',
                on ? 'border-action bg-action-soft ring-2 ring-action' : 'border-line hover:border-ink-soft',
                FOCUS,
              )}
            >
              <MiniBody region={o.region} on={on} />
              {o.label}
            </button>
          )
        })}
      </div>
      {unsure_option && <OptionCard option={unsure_option} minTarget={min_target_px} variant="unsure" />}
    </div>
  )
}

// --- Escala observacional (p. ej. FLACC) ----------------------------------------------

/**
 * Una opción por ítem. "stepper": un ítem por vez, avanza solo al elegir y al final
 * muestra el resumen para revisar. "all": todos los ítems en la misma pantalla.
 * NO muestra puntajes ni los suma: devuelve un código por ítem y el árbol interpreta.
 */
export function ObservationScale({ presentation, items, next_label, back_label, submit_label, unsure_option, min_target_px }: P<ComponentOf<'ObservationScale'>>) {
  const { choose, disabled, profile } = useScreen()
  const [picked, setPicked] = useState<Record<string, string>>({})
  const [step, setStep] = useState(0)
  const stepper = presentation === 'stepper'
  const complete = items.every((it) => picked[it.item_id])
  const reviewing = stepper && step >= items.length

  const pick = (itemId: string, code: string, index: number) => {
    feedback('select')
    setPicked((p) => ({ ...p, [itemId]: code }))
    // En modo de a uno, avanza solo después de un instante (se ve la elección).
    if (stepper) window.setTimeout(() => setStep(index + 1), 260)
  }
  const submit = () => {
    const codes = items.map((it) => picked[it.item_id]!)
    const label = items.map((it) => `${it.label}: ${it.options.find((o) => o.code === picked[it.item_id])?.label ?? ''}`).join(' · ')
    choose({ code: codes.join(','), codes, label, modality: 'tap' })
  }

  const ItemBlock = ({ it, index }: { it: (typeof items)[number]; index: number }) => (
    <section aria-label={it.label} className="flex flex-col gap-2">
      <header className="flex items-center gap-3">
        <img src={getPictogram(it.pictogram_id)?.file} alt="" width={profile === 'low' ? 52 : 44} height={profile === 'low' ? 52 : 44} />
        <h3 className="flex-1 text-xl font-bold text-ink">{it.label}</h3>
        <span className="text-sm font-semibold tabular-nums text-ink-soft">
          {index + 1}/{items.length}
        </span>
      </header>
      <div role="radiogroup" aria-label={it.label} className="flex flex-col gap-2">
        {it.options.map((o) => {
          const on = picked[it.item_id] === o.code
          return (
            <button
              key={o.code}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={disabled}
              onClick={() => pick(it.item_id, o.code, index)}
              style={{ minHeight: px(min_target_px) }}
              className={cn(
                'flex items-center gap-3 rounded-[18px] border-2 bg-white px-3 py-2 text-left text-lg leading-snug text-ink disabled:opacity-50',
                on ? 'border-action bg-action-soft ring-2 ring-action' : 'border-line hover:border-ink-soft',
                FOCUS,
              )}
            >
              <span aria-hidden className={cn('flex size-6 shrink-0 items-center justify-center rounded-full border-2', on ? 'border-action bg-action text-white' : 'border-ink-soft')}>
                {on && <Check className="size-4" strokeWidth={3} />}
              </span>
              <span className="flex-1">{o.label}</span>
              {o.pictogram_id && getPictogram(o.pictogram_id) && (
                <img src={getPictogram(o.pictogram_id)!.file} alt="" width={40} height={40} className="shrink-0" />
              )}
            </button>
          )
        })}
      </div>
    </section>
  )

  return (
    <div role="group" className="flex flex-col gap-4">
      {stepper && (
        <div className="flex gap-1" aria-hidden>
          {items.map((it, i) => (
            <span key={it.item_id} className={cn('h-1.5 flex-1 rounded-full', picked[it.item_id] ? 'bg-action' : i === step ? 'bg-ink' : 'bg-line')} />
          ))}
        </div>
      )}

      {stepper && !reviewing && items[step] && <ItemBlock key={items[step]!.item_id} it={items[step]!} index={step} />}

      {stepper && reviewing && (
        // Resumen para revisar antes de enviar: tocar un ítem vuelve a ese ítem.
        <ul className="flex flex-col gap-2">
          {items.map((it, i) => (
            <li key={it.item_id}>
              <button type="button" onClick={() => setStep(i)} className={cn('flex w-full items-center gap-3 rounded-[18px] bg-paper px-3 py-2 text-left', FOCUS)} style={{ minHeight: 48 }}>
                <img src={getPictogram(it.pictogram_id)?.file} alt="" width={36} height={36} />
                <span className="flex-1">
                  <span className="block text-sm font-semibold text-ink-soft">{it.label}</span>
                  <span className="block text-base font-semibold text-ink">{it.options.find((o) => o.code === picked[it.item_id])?.label}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {!stepper && items.map((it, i) => <ItemBlock key={it.item_id} it={it} index={i} />)}

      <div className="flex gap-2">
        {stepper && step > 0 && (
          <Button type="button" variant="outline" size="touch" onClick={() => setStep((s) => Math.max(0, Math.min(s, items.length) - 1))} className={cn('border-2 border-line', FOCUS)}>
            {back_label}
          </Button>
        )}
        {stepper && !reviewing && picked[items[step]?.item_id ?? ''] && (
          <Button type="button" variant="outline" size="touch" onClick={() => setStep((s) => s + 1)} className={cn('flex-1 border-2 border-line', FOCUS)}>
            {next_label}
          </Button>
        )}
        {(!stepper || reviewing) && (
          <Button type="button" size="touch" disabled={disabled || !complete} onClick={submit} style={{ minHeight: px(min_target_px) }} className={cn('flex-1 text-xl', FOCUS)}>
            <Check className="size-6" strokeWidth={3} />
            {submit_label}
          </Button>
        )}
      </div>
      {unsure_option && <OptionCard option={unsure_option} minTarget={min_target_px} variant="unsure" />}
    </div>
  )
}
