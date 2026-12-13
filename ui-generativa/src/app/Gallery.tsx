/**
 * Galería de DEMO (/?galeria): una pregunta por cada componente del catálogo, todas a la
 * vez, renderizadas con el mismo SpecView que el chat (spec de plantilla, ya validada).
 * Sirve para revisar el diseño de cada componente sin recorrer el árbol.
 */
import { useState } from 'react'
import type { ComponentType } from '../catalog/components'
import { type Answer, type LiteracyProfile, type Locale, nodeLocales, type QuestionNode } from '../contract/node'
import { getFixture } from '../fixtures/questions'
import { ONBOARDING } from '../wizard/onboarding'
import { buildTemplateSpec } from '../pipeline/template'
import { SpecView } from '../renderer/SpecView'
import { selectComponentFamily } from '../rules/selectComponentFamily'
import { getNode } from '../tree/tree'
import { FOCUS } from '../components/catalogComponents'

type Scenario = { title: string; why: string; nodeId?: string; node?: QuestionNode; age?: number; profile?: LiteracyProfile }

/** Nodos de DEMO solo para la galería (no están en el árbol). */
const demoNumber = (node_id: string, es: string, en: string, unit: 'times' | 'kg', max: number): QuestionNode => ({
  node_id,
  protocol_ref: `DEMO.gallery.${node_id}`,
  canonical_text: en,
  i18n: { 'es-AR': { text: es, options: {} }, en: { text: en, options: {} } },
  answer_type: 'number',
  options: [],
  allow_unsure: true,
  critical: false,
  respondent: 'caregiver',
  child_age_months: 24,
  help: {},
  answer_config: { min: 0, max, step: 1, unit },
})

/** Preguntas del onboarding (V2), solo en es-AR. */
const onboarding = (id: string) => ONBOARDING.find((i) => i.node.node_id === id)!.node

const SCENARIOS: Scenario[] = [
  { title: 'NumberStepper', why: 'answer_type number. Contador tipo odómetro (Bencho Rolling counter).', nodeId: 'q_age' },
  { title: 'TemperatureInput', why: 'number con unit=celsius y 1 decimal. Arrastrá en el termómetro o usá − / +. Sin zonas de color ni umbrales.', nodeId: 'q_temp' },
  { title: 'NumberStepper con unidad (días)', why: 'number con unit=days.', nodeId: 'q_fever_days' },
  { title: 'NumberStepper con unidad (veces)', why: 'number con unit=times. Nodo de DEMO solo para la galería.', node: demoNumber('demo_times', '¿Cuántas veces vomitó hoy?', 'How many times did your child throw up today?', 'times', 30) },
  { title: 'NumberStepper con unidad (kg)', why: 'number con unit=kg. Nodo de DEMO solo para la galería.', node: demoNumber('demo_weight', '¿Cuánto pesa, más o menos?', 'About how much does your child weigh?', 'kg', 60) },
  { title: 'MultiChoice', why: 'multi_choice: marcar varias. "Nada de esto" es excluyente (lo define el nodo).', nodeId: 'q_other_symptoms', profile: 'standard' },
  { title: 'BodyMap', why: 'body_location: tocar en la silueta o en la lista. Cada código tiene su región aprobada.', nodeId: 'q_pain_where' },
  { title: 'ObservationScale (FLACC, de a un ítem)', why: 'observation_scale: una opción por ítem; no suma ni muestra puntaje. Perfil low: un ítem por vez con resumen final. Textos de DEMO.', nodeId: 'q_flacc', profile: 'low' },
  { title: 'ObservationScale (FLACC, todo junto)', why: 'Mismo nodo, perfil estándar: todos los ítems en una pantalla.', nodeId: 'q_flacc', profile: 'standard' },
  { title: 'YesNoUnsure', why: 'single_choice con códigos yes/no.', nodeId: 'q_fever' },
  { title: 'CountTimer', why: 'count_timer: el cuidador toca una vez por respiración durante 60 s. Solo captura el número.', nodeId: 'q_fast_breathing' },
  { title: 'DangerAlert + ConfirmReadback', why: 'critical=true: pregunta marcada, audio por opción y confirmación antes de enviar.', nodeId: 'q_unable_drink' },
  { title: 'PictogramChoice (lista)', why: 'single_choice de 3 opciones, perfil de baja alfabetización: una columna.', nodeId: 'q_lethargic', profile: 'low' },
  { title: 'PictogramChoice (grilla)', why: 'scale respondida por el cuidador (niño/a de 2 años): opciones con pictograma, perfil estándar.', nodeId: 'q_pain', age: 24, profile: 'standard' },
  { title: 'FacesScale', why: 'scale respondida por el niño/a de 6 años: escala de caras.', nodeId: 'q_pain', age: 72 },
  // V2: componentes nuevos (preguntas del onboarding y fixtures del renderer universal).
  { title: 'RulerScrubber (altura)', why: 'number con unidad cm: regla que se arrastra (Bencho Time scrubber). Pregunta del onboarding.', node: onboarding('w02_height') },
  { title: 'AgeInput (edad)', why: 'number con age_mode: años y meses, o días si es menor de 1 mes. Pregunta del onboarding.', node: onboarding('w01_age') },
  { title: 'FreeText', why: 'free_text: teclado o voz; se guarda crudo, sin interpretar. "No sé / saltear" propio del nodo.', node: onboarding('w05b_meds_which') },
  { title: 'PictogramChoice (scroll)', why: 'single_choice con 12 opciones de etiqueta larga: lista con scroll.', node: getFixture('fx04_twelve_long')!.node },
  { title: 'RTL (árabe)', why: 'Pregunta en árabe: la pantalla se arma de derecha a izquierda.', node: getFixture('fx12_arabic')!.node },
]

export function Gallery() {
  const [locale, setLocale] = useState<Locale>('es-AR')
  const [profile, setProfile] = useState<LiteracyProfile>('low')
  const [last, setLast] = useState<Answer | null>(null)
  const sel = `min-h-10 rounded-lg border border-white/30 bg-white/10 px-2 text-sm text-white ${FOCUS}`
  return (
    <div className="min-h-dvh bg-paper">
      <header className="sticky top-0 z-10 flex flex-wrap items-center gap-2 bg-ink px-3 py-2 text-white">
        <a href="?chat" className={`mr-auto rounded-md text-sm font-bold underline-offset-4 hover:underline ${FOCUS}`}>
          ← Volver al chat
        </a>
        <select aria-label="Idioma" className={sel} value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
          <option value="es-AR">Español</option>
          <option value="en">English</option>
        </select>
        <select aria-label="Perfil" className={sel} value={profile} onChange={(e) => setProfile(e.target.value as LiteracyProfile)}>
          <option value="low">Alfab. baja</option>
          <option value="standard">Estándar</option>
        </select>
      </header>
      <main className="mx-auto flex max-w-xl flex-col gap-8 px-3 py-6">
        <div>
          <h1 className="text-2xl font-bold text-ink">Galería de componentes</h1>
          <p className="mt-1 text-base text-ink-soft">
            Una pregunta por cada componente del catálogo. TextBlock, AudioPrompt, HelpButton y ProgressDots aparecen en todas. Contenido de DEMO.
          </p>
        </div>
        {SCENARIOS.map((s) => (
          <ScenarioCard key={s.title} s={s} locale={locale} profile={s.profile ?? profile} onAnswer={setLast} />
        ))}
      </main>
      {last && (
        <p role="status" className="fixed inset-x-3 bottom-3 mx-auto max-w-xl rounded-2xl bg-ink px-4 py-3 font-mono text-sm text-white shadow-lg">
          → árbol: {JSON.stringify({ node_id: last.node_id, code: last.code, input_modality: last.input_modality })}
        </p>
      )}
    </div>
  )
}

function ScenarioCard({ s, locale, profile, onAnswer }: { s: Scenario; locale: Locale; profile: LiteracyProfile; onAnswer: (a: Answer) => void }) {
  const base = s.node ?? getNode(s.nodeId!)!
  const node: QuestionNode = s.age ? { ...base, child_age_months: s.age } : base
  // Si el nodo no trae el idioma elegido (p. ej. el onboarding es solo es-AR), usa el suyo.
  const available = nodeLocales(node)
  const loc = available.includes(locale) ? locale : available[0]!
  const spec = buildTemplateSpec(node, loc, profile)
  const family = selectComponentFamily(node, profile)
  const types = [...new Set(spec.components.map((c) => c.type))] as ComponentType[]
  return (
    <section aria-label={s.title} className="flex flex-col gap-2">
      <div className="px-1">
        <h2 className="text-lg font-bold text-ink">{s.title}</h2>
        <p className="text-sm text-ink-soft">{s.why}</p>
        <p className="mt-1 text-xs text-ink-soft">
          Familia: <strong>{family.answer_component}</strong> · Componentes: {types.join(', ')}
          {loc !== locale && <> · solo en {loc}</>}
        </p>
      </div>
      <div className="rounded-[28px] bg-white p-4 shadow-sm ring-1 ring-line">
        <SpecView
          key={`${s.title}-${loc}-${profile}`}
          node={node}
          locale={loc}
          profile={profile}
          spec={spec}
          progress={{ current: 3, total: 9 }}
          onAnswer={(a) => onAnswer(a)}
        />
      </div>
    </section>
  )
}
