/*
 * Adaptado de Bencho "Time scrubber" (https://github.com/cabralorenzo/bencho, blocks/time-scrubber).
 * MIT License, Copyright (c) 2026 Lorenzo Cabra. Ver src/vendor/LICENSES.md.
 * Cambios: mide una cantidad (p. ej. cm) en vez de una hora: componente controlado
 * (value/onChange), min/max sin vuelta de 24 h, ticks por unidad (largos cada 5, con número
 * cada 10), unidad visible, ancho fluido, regla más alta para el dedo, marca en el color de
 * acción del tema y teclado completo (flechas, RePág/AvPág, Inicio/Fin).
 */
import { useEffect, useRef, useState } from 'react'

/* Preferencia leída una vez, como en el original. */
const stillness = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/* px por unidad a lo largo de la regla */
const PX = 7
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

/* ── un dígito que rueda, por una ventana que se desvanece (igual que el original) ── */
function Digit({ d }: { d: string }) {
  const prev = useRef(d)
  const flip = useRef<boolean | null>(null)
  if (prev.current !== d) {
    prev.current = d
    flip.current = !flip.current
  }
  return (
    <span className="rsc-col">
      <span className="rsc-strip" data-flip={flip.current === null ? undefined : flip.current ? 'a' : 'b'} style={{ transform: `translateY(${-Number(d) * 1.5}em)` }}>
        {'0123456789'.split('').map((n) => (
          <span key={n}>{n}</span>
        ))}
      </span>
    </span>
  )
}

export function RulerScrubber({
  value,
  onChange,
  min,
  max,
  step = 1,
  unit,
  label,
  momentum = 50,
  corner = 22,
  disabled = false,
}: {
  value: number
  onChange: (v: number) => void
  min: number
  max: number
  step?: number
  unit?: string
  /** Nombre accesible del control (la pregunta). */
  label: string
  momentum?: number
  corner?: number
  disabled?: boolean
}) {
  const still = stillness()
  const [pos, setPos] = useState(value)
  const p = useRef({ x: value, v: 0, to: value })
  const raf = useRef(0)
  const ruler = useRef<HTMLDivElement>(null)
  const [half, setHalf] = useState(130)
  const cb = useRef(onChange)
  cb.current = onChange
  const lim = useRef({ min, max, step, momentum })
  lim.current = { min, max, step, momentum }

  /* el ancho es fluido: la mitad visible sale de medir la regla */
  useEffect(() => {
    const el = ruler.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => e && setHalf(Math.max(60, e.contentRect.width / 2)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const snap = (x: number) => clamp(Math.round(x / lim.current.step) * lim.current.step, lim.current.min, lim.current.max)

  const set = (x: number) => {
    p.current.x = x
    setPos(x)
  }
  /* el valor que ve el resto de la app: siempre un paso válido */
  const emit = (x: number) => cb.current(Number(snap(x).toFixed(6)))

  const run = () => {
    if (raf.current) return
    let prev = 0
    const tick = (t: number) => {
      const dt = prev ? clamp((t - prev) / 16.67, 0, 2.5) : 1
      prev = t
      const c = p.current
      c.v += ((c.to - c.x) * 0.022 - c.v * 0.26) * dt
      const x = c.x + c.v * dt
      if (Math.abs(c.to - x) < 0.01 && Math.abs(c.v) < 0.01) {
        c.v = 0
        set(c.to)
        emit(c.to)
        raf.current = 0
        return
      }
      set(x)
      raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
  }
  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current)
      raf.current = 0
    },
    [],
  )

  /* si el valor cambia desde afuera (p. ej. otra pregunta), la regla va ahí */
  useEffect(() => {
    if (Math.abs(value - p.current.to) > 1e-6 && !drag.current) goTo(value, 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  const goTo = (to: number, v = p.current.v) => {
    const target = snap(to)
    p.current.to = target
    p.current.v = v
    if (still) {
      p.current.v = 0
      set(target)
      emit(target)
      return
    }
    run()
  }

  /* ── el arrastre ── */
  const drag = useRef<null | { x: number; t: number; v: number; k: number }>(null)

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* puntero simulado */
    }
    cancelAnimationFrame(raf.current)
    raf.current = 0
    const k = e.currentTarget.getBoundingClientRect().width / e.currentTarget.offsetWidth || 1
    drag.current = { x: e.clientX, t: performance.now(), v: 0, k }
    p.current.v = 0
  }

  const onMove = (e: React.PointerEvent) => {
    const g = drag.current
    if (!g) return
    const now = performance.now()
    /* a la izquierda es más: la regla se mueve debajo de una marca fija */
    const dm = -(e.clientX - g.x) / g.k / PX
    const dt = Math.max(1, now - g.t) / 16.67
    g.v = g.v * 0.5 + (dm / dt) * 0.5
    g.x = e.clientX
    g.t = now
    /* en los extremos ofrece resistencia en vez de pasarse */
    const { min: a, max: b } = lim.current
    const nx = p.current.x + dm
    set(nx < a ? a - (a - nx) * 0.3 : nx > b ? b + (nx - b) * 0.3 : nx)
  }

  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = drag.current
    drag.current = null
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* nunca capturado */
    }
    if (!g) return
    const v = performance.now() - g.t > 80 ? 0 : clamp(g.v, -14, 14)
    const carry = 6 + (clamp(lim.current.momentum, 0, 100) / 100) * 30
    goTo(p.current.x + v * carry, v * 0.6)
  }

  /* ── los ticks visibles ── */
  const ticks: { m: number; x: number; f: number; kind: 'major' | 'mid' | 'minor' }[] = []
  const span = half / PX + 4
  for (let m = Math.ceil(Math.max(min, pos - span)); m <= Math.min(max, pos + span); m += 1) {
    const x = (m - pos) * PX
    const f = clamp(1 - Math.pow(Math.abs(x) / half, 2), 0, 1)
    ticks.push({ m, x, f, kind: m % 10 === 0 ? 'major' : m % 5 === 0 ? 'mid' : 'minor' })
  }

  const shown = snap(pos)
  const text = String(Math.round(shown))
  const valuetext = unit ? `${text} ${unit}` : text

  return (
    <div className="rsc" data-disabled={disabled || undefined} style={{ '--rsc-r': `${Math.max(0, corner)}px` } as React.CSSProperties}>
      <div className="rsc-read" aria-hidden="true">
        <span className="rsc-num">
          {text.split('').map((c, i) => (
            <Digit key={text.length - i} d={c} />
          ))}
        </span>
        {unit && <span className="rsc-unit">{unit}</span>}
      </div>
      <div
        ref={ruler}
        className="rsc-ruler"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuetext={valuetext}
        aria-valuenow={shown}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-disabled={disabled || undefined}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onKeyDown={(e) => {
          if (disabled) return
          const s = lim.current.step
          const base = p.current.to
          const to =
            e.key === 'ArrowRight' || e.key === 'ArrowUp'
              ? base + s
              : e.key === 'ArrowLeft' || e.key === 'ArrowDown'
                ? base - s
                : e.key === 'PageUp'
                  ? base + 10 * s
                  : e.key === 'PageDown'
                    ? base - 10 * s
                    : e.key === 'Home'
                      ? min
                      : e.key === 'End'
                        ? max
                        : null
          if (to === null) return
          e.preventDefault()
          goTo(to, 0)
        }}
      >
        <div className="rsc-track">
          {ticks.map((t) => (
            <span
              key={t.m}
              className="rsc-tick"
              data-kind={t.kind}
              style={{ transform: `translateX(${t.x.toFixed(2)}px) scaleY(${(0.55 + 0.45 * t.f).toFixed(3)})`, opacity: 0.18 + 0.82 * t.f }}
            />
          ))}
          {ticks
            .filter((t) => t.kind === 'major')
            .map((t) => (
              <span key={`l${t.m}`} className="rsc-label" style={{ transform: `translateX(${t.x.toFixed(2)}px) translateX(-50%)`, opacity: 0.15 + 0.85 * t.f }}>
                {t.m}
              </span>
            ))}
        </div>
        <span className="rsc-mark" aria-hidden="true" />
      </div>
    </div>
  )
}
