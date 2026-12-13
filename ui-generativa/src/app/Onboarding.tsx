/**
 * Onboarding (V2): las preguntas base del niño, una por pantalla, con atrás y corrección.
 *
 * Cada pregunta es un QuestionNode (src/wizard/onboarding.json) que se renderiza con el
 * mismo SpecView + plantilla que el chat y la galería: pasa por el catálogo y el validador.
 * Las preguntas son fijas, así que no se piden al LLM. Todo vive en memoria; no se pide
 * el nombre del niño.
 */
import { ArrowLeft, Check, Copy, PencilLine, RotateCcw } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '../components/ui/button'
import { cn } from '../lib/utils'
import { FOCUS } from '../components/catalogComponents'
import { isAgeSuspicious, isHeightSuspicious, isWeightSuspicious } from '../config/typoGuard'
import { type Answer, type LiteracyProfile, UNSURE_CODE } from '../contract/node'
import type { ChildProfile } from '../contract/profile'
import { buildTemplateSpec } from '../pipeline/template'
import { SpecView } from '../renderer/SpecView'
import { APP } from '../uiStrings/appStrings'
import { buildProfile } from '../wizard/buildProfile'
import { answer, back, compileWizard, currentStep, initialState, start, visibleNodes, type WizardState } from '../wizard/engine'
import { ONBOARDING, ONBOARDING_LOCALE, WELCOME_TEXT } from '../wizard/onboarding'

const WIZARD = compileWizard(ONBOARDING)
const LOCALE = ONBOARDING_LOCALE

/** Typo guard: texto a confirmar si el valor parece un error de tipeo (no es un umbral clínico). */
function typoReadback(nodeId: string, a: Answer, label: string): string | null {
  if (a.code === UNSURE_CODE) return null
  const n = Number(a.code)
  if (nodeId === 'w02_height' && isHeightSuspicious(n)) return label
  if (nodeId === 'w03_weight' && isWeightSuspicious(n)) return label
  if (nodeId === 'w01_age' && a.value_unit === 'months' && isAgeSuspicious(n)) return label
  return null
}

type Pending = { nodeId: string; answer: Answer; label: string }

export function Onboarding({ profile, onDone }: { profile: LiteracyProfile; onDone: (p: ChildProfile) => void }) {
  const [state, setState] = useState<WizardState>(initialState)
  const [labels, setLabels] = useState<Record<string, string>>({})
  const [pending, setPending] = useState<Pending | null>(null)
  const step = currentStep(state)
  const visible = useMemo(() => visibleNodes(WIZARD, state.answers), [state.answers])

  const commit = (p: Pending) => {
    setLabels((l) => ({ ...l, [p.nodeId]: p.label }))
    setState((s) => answer(WIZARD, s, p.nodeId, p.answer))
    setPending(null)
  }
  const onAnswer = (nodeId: string) => (a: Answer, label: string) => {
    const p = { nodeId, answer: a, label }
    if (typoReadback(nodeId, a, label)) setPending(p)
    else commit(p)
  }

  if (step.type === 'welcome') {
    return (
      <Card>
        <p className="text-base font-bold uppercase tracking-wide text-ink-soft">{APP.welcomeTitle}</p>
        <h1 className="text-balance text-[1.75rem] font-bold leading-[1.2] text-ink">{WELCOME_TEXT}</h1>
        <Button type="button" size="touch" onClick={() => setState((s) => start(WIZARD, s))} className={cn('w-full text-xl', FOCUS)}>
          <Check className="size-6" strokeWidth={3} />
          {APP.start}
        </Button>
      </Card>
    )
  }

  const backButton = (
    <Button type="button" variant="ghost" size="touch-sm" onClick={() => (pending ? setPending(null) : setState(back))} className={cn('w-fit text-action', FOCUS)}>
      <ArrowLeft />
      {APP.back}
    </Button>
  )

  if (step.type === 'summary') {
    const p = buildProfile(WIZARD, state.answers)
    return (
      <div className="flex flex-col gap-3">
        {backButton}
        <Summary profile={p} onDone={() => onDone(p)} onRestart={() => setState(initialState())} />
      </div>
    )
  }

  const item = WIZARD.items.find((i) => i.node.node_id === step.nodeId)
  if (!item) return null
  const { node } = item
  const index = visible.findIndex((i) => i.node.node_id === node.node_id) + 1
  const previous = labels[node.node_id] && state.answers[node.node_id] ? labels[node.node_id] : undefined

  return (
    <div className="flex flex-col gap-3">
      {backButton}
      <Card>
        {pending ? (
          <Readback label={pending.label} onConfirm={() => commit(pending)} onFix={() => setPending(null)} />
        ) : (
          <>
            {previous && (
              <p className="flex items-center gap-2 rounded-2xl bg-action-soft px-3 py-2 text-lg text-ink">
                <PencilLine aria-hidden className="size-5 shrink-0 text-action" />
                <span>
                  {APP.previous} <strong>{previous}</strong>
                </span>
              </p>
            )}
            <SpecView
              key={node.node_id}
              node={node}
              locale={LOCALE}
              profile={profile}
              spec={buildTemplateSpec(node, LOCALE, profile)}
              progress={{ current: index, total: visible.length }}
              onAnswer={onAnswer(node.node_id)}
            />
          </>
        )}
      </Card>
    </div>
  )
}

const Card = ({ children }: { children: React.ReactNode }) => (
  <section className="flex flex-col gap-4 rounded-[28px] bg-white p-4 shadow-sm ring-1 ring-line">{children}</section>
)

function Readback({ label, onConfirm, onFix }: { label: string; onConfirm: () => void; onFix: () => void }) {
  return (
    <div className="flex flex-col gap-4" role="group" aria-label={APP.readbackTitle}>
      <p className="text-base font-bold uppercase tracking-wide text-ink-soft">{APP.readbackTitle}</p>
      <h2 className="text-balance text-[1.6rem] font-bold leading-[1.2] text-ink">{APP.readback(label)}</h2>
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" size="touch" onClick={onConfirm} className={cn(FOCUS)}>
          <Check className="size-6" strokeWidth={3} />
          {APP.readbackYes}
        </Button>
        <Button type="button" variant="outline" size="touch" onClick={onFix} className={cn(FOCUS)}>
          <PencilLine />
          {APP.readbackFix}
        </Button>
      </div>
    </div>
  )
}

function Summary({ profile, onDone, onRestart }: { profile: ChildProfile; onDone: () => void; onRestart: () => void }) {
  const json = JSON.stringify(profile, null, 2)
  const [copied, setCopied] = useState(false)
  return (
    <Card>
      <h1 className="text-[1.75rem] font-bold text-ink">{APP.summaryTitle}</h1>
      <p className="text-lg text-ink-soft">{APP.summaryIntro}</p>
      <div className="flex flex-col gap-2">
        <h2 className="text-xl font-bold text-ink">{APP.flagsTitle}</h2>
        {profile.consistency_flags.length === 0 ? (
          <p className="text-lg text-ink-soft">{APP.flagsNone}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {profile.consistency_flags.map((f) => (
              <li key={f} className="rounded-2xl border-l-[6px] border-amber-500 bg-amber-50 px-3 py-2 text-lg text-ink">
                <code className="block text-xs font-bold text-ink-soft">{f}</code>
                {APP.flags[f] ?? f}
              </li>
            ))}
          </ul>
        )}
      </div>
      <pre data-testid="profile-json" className="max-h-80 overflow-auto rounded-2xl bg-ink p-3 font-mono text-xs leading-relaxed text-white" dir="ltr">
        {json}
      </pre>
      <Button
        type="button"
        variant="outline"
        size="touch"
        onClick={() => void navigator.clipboard?.writeText(json).then(() => setCopied(true))}
        className={cn('w-full', FOCUS)}
      >
        <Copy />
        {copied ? APP.copied : APP.copy}
      </Button>
      <Button type="button" size="touch" onClick={onDone} className={cn('w-full text-xl', FOCUS)}>
        <Check className="size-6" strokeWidth={3} />
        {APP.goOn}
      </Button>
      <Button type="button" variant="ghost" size="touch-sm" onClick={onRestart} className={cn('self-center text-action', FOCUS)}>
        <RotateCcw />
        {APP.restart}
      </Button>
    </Card>
  )
}
