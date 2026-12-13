/**
 * Renderiza una pantalla con json-render, en dos momentos:
 *
 *  - EN VIVO (`live`): componentes que van llegando, ya validados por el server. Se
 *    revalidan uno por uno acá (validateComponent) y se muestran apenas llegan. El
 *    componente de respuesta NO se muestra todavía: en su lugar va un esqueleto.
 *  - FINAL (`spec`): la spec completa validada. Se vuelve a validar entera; si no pasa
 *    (no debería), se renderiza la plantilla. Recién acá se puede responder.
 *
 * Los ids de los elementos se mantienen entre los dos momentos, así lo que ya está en
 * pantalla no se vuelve a montar ni a animar.
 */
import { JSONUIProvider, Renderer, defineRegistry } from '@json-render/react'
import { useMemo, useState, type ReactNode } from 'react'
import { ANSWER_COMPONENTS, type ComponentSpec } from '../catalog/components'
import type { UISpec } from '../catalog/spec'
import { type Answer, dirFor, type LiteracyProfile, type Locale, type QuestionNode } from '../contract/node'
import * as C from '../components/catalogComponents'
import { buildTemplateSpec } from '../pipeline/template'
import { uiString } from '../uiStrings/uiStrings'
import { validateComponent, validateSpec } from '../validator/validate'
import { Arrive } from './Arrive'
import { jsonRenderCatalog, toJsonRenderSpec } from './jsonRenderCatalog'
import { ScreenContext, type Selection } from './ScreenContext'

const A = ({ children }: { children: ReactNode }) => <Arrive>{children}</Arrive>

const { registry } = defineRegistry(jsonRenderCatalog, {
  components: {
    Screen: ({ children }) => <div className="flex flex-col gap-3">{children}</div>,
    AudioPrompt: ({ props }) => <A><C.AudioPrompt {...props} /></A>,
    TextBlock: ({ props }) => <A><C.TextBlock {...props} /></A>,
    PictogramChoice: ({ props }) => <A><C.PictogramChoice {...props} /></A>,
    YesNoUnsure: ({ props }) => <A><C.YesNoUnsure {...props} /></A>,
    FacesScale: ({ props }) => <A><C.FacesScale {...props} /></A>,
    NumberStepper: ({ props }) => <A><C.NumberStepper {...props} /></A>,
    AgeInput: ({ props }) => <A><C.AgeInput {...props} /></A>,
    RulerScrubber: ({ props }) => <A><C.RulerScrubber {...props} /></A>,
    FreeText: ({ props }) => <A><C.FreeText {...props} /></A>,
    CountTimer: ({ props }) => <A><C.CountTimer {...props} /></A>,
    BodyMap: ({ props }) => <A><C.BodyMap {...props} /></A>,
    ObservationScale: ({ props }) => <A><C.ObservationScale {...props} /></A>,
    MultiChoice: ({ props }) => <A><C.MultiChoice {...props} /></A>,
    TemperatureInput: ({ props }) => <A><C.TemperatureInput {...props} /></A>,
    HelpButton: ({ props }) => <A><C.HelpButton {...props} /></A>,
    ConfirmReadback: ({ props }) => <C.ConfirmReadback {...props} />,
    ProgressDots: () => <A><C.ProgressDots /></A>,
    DangerAlert: ({ props }) => <A><C.DangerAlert {...props} /></A>,
  },
})

const isAnswer = (c: ComponentSpec) => (ANSWER_COMPONENTS as readonly string[]).includes(c.type)

type Props = {
  node: QuestionNode
  locale: Locale
  profile: LiteracyProfile
  /** Componentes que van llegando (modo en vivo). */
  live?: ComponentSpec[]
  /** Spec final validada (habilita responder). */
  spec?: UISpec
  progress: { current: number; total: number }
  disabled?: boolean
  onAnswer: (a: Answer, label: string) => void
}

export function SpecView({ node, locale, profile, live = [], spec, progress, disabled = false, onAnswer }: Props) {
  const ctx = useMemo(() => ({ node, locale, profile }), [node, locale, profile])

  const components = useMemo(() => {
    if (spec) {
      const r = validateSpec(spec, ctx)
      if (r.ok) return r.spec.components
      console.error('[SpecView] spec inválida en el cliente, uso plantilla', r.errors)
      return buildTemplateSpec(node, locale, profile).components
    }
    // En vivo: solo lo que pasa la validación por componente, sin la respuesta.
    const accepted: ComponentSpec[] = []
    for (const c of live) {
      const r = validateComponent(c, ctx, accepted)
      if (r.ok) accepted.push(r.component)
    }
    return accepted.filter((c) => !isAnswer(c))
  }, [spec, live, ctx, node, locale, profile])

  const ready = !!spec
  const [pending, setPending] = useState<Selection | null>(null)
  const needsConfirm = components.some((c) => c.type === 'ConfirmReadback')
  const jr = useMemo(
    () => toJsonRenderSpec({ node_id: node.node_id, locale, literacy_profile: profile, components, generated_by: 'llm' }),
    [components, node.node_id, locale, profile],
  )

  const submit = (s: Selection) =>
    onAnswer(
      {
        node_id: node.node_id,
        code: s.code,
        ...(s.codes ? { codes: s.codes } : {}),
        ...(s.text !== undefined ? { text: s.text } : {}),
        ...(s.value_unit ? { value_unit: s.value_unit } : {}),
        input_modality: s.modality,
        answered_at: new Date().toISOString(),
      },
      s.label,
    )

  return (
    <ScreenContext.Provider
      value={{
        locale,
        profile,
        progress,
        needsConfirm,
        pending,
        disabled: disabled || !ready,
        choose: (s) => (needsConfirm ? setPending(s) : submit(s)),
        confirm: () => pending && submit(pending),
        change: () => setPending(null),
      }}
    >
      <div dir={dirFor(locale)} lang={locale} data-generated-by={spec?.generated_by} data-answer-component={components.find(isAnswer)?.type}>
        <JSONUIProvider registry={registry} initialState={{}}>
          <Renderer spec={jr} registry={registry} />
        </JSONUIProvider>
        {!ready && <AnswerSkeleton label={uiString(locale, 'preparing_options')} />}
      </div>
    </ScreenContext.Provider>
  )
}

/** Lugar reservado para el componente de respuesta mientras se valida la pantalla. */
function AnswerSkeleton({ label }: { label: string }) {
  const bar = 'h-16 rounded-2xl bg-[linear-gradient(90deg,#dde5ec_25%,#eef3f7_50%,#dde5ec_75%)] bg-[length:200%_100%] animate-shimmer'
  return (
    <div className="mt-3 flex flex-col gap-3" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <div className={bar} />
      <div className={bar} />
    </div>
  )
}
