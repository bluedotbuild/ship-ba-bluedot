/**
 * Puente con json-render (@json-render/core + react, versión fija 0.24.0).
 *
 * La fuente de verdad del catálogo es src/catalog/components.ts. Acá se registra el
 * mismo set en json-render (props = schema del componente sin `type`/`id`) y se
 * convierte la UISpec (lista plana) al formato de json-render (mapa de elementos con
 * una raíz `Screen` interna, que NO es parte del catálogo que ve el LLM).
 */
import { defineCatalog, type Spec } from '@json-render/core'
import { schema } from '@json-render/react/schema'
import { z } from 'zod'
import { COMPONENT_SCHEMAS, type ComponentType } from '../catalog/components'
import type { UISpec } from '../catalog/spec'

// Props de json-render = schema del catálogo sin `type`/`id` (los maneja el elemento).
const propsOf = <T extends ComponentType>(t: T) =>
  (COMPONENT_SCHEMAS[t] as unknown as z.ZodObject).omit({ type: true, id: true }) as unknown as z.ZodType<
    Omit<z.infer<(typeof COMPONENT_SCHEMAS)[T]>, 'type' | 'id'>
  >

const entry = <T extends ComponentType>(t: T) => ({ props: propsOf(t), description: COMPONENT_SCHEMAS[t].description ?? t })

export const jsonRenderCatalog = defineCatalog(schema, {
  components: {
    Screen: { props: z.object({}), slots: ['default'], description: 'Raíz interna de la pantalla (no la usa el LLM)' },
    AudioPrompt: entry('AudioPrompt'),
    TextBlock: entry('TextBlock'),
    PictogramChoice: entry('PictogramChoice'),
    YesNoUnsure: entry('YesNoUnsure'),
    FacesScale: entry('FacesScale'),
    NumberStepper: entry('NumberStepper'),
    AgeInput: entry('AgeInput'),
    RulerScrubber: entry('RulerScrubber'),
    FreeText: entry('FreeText'),
    CountTimer: entry('CountTimer'),
    TemperatureInput: entry('TemperatureInput'),
    MultiChoice: entry('MultiChoice'),
    BodyMap: entry('BodyMap'),
    ObservationScale: entry('ObservationScale'),
    HelpButton: entry('HelpButton'),
    ConfirmReadback: entry('ConfirmReadback'),
    ProgressDots: entry('ProgressDots'),
    DangerAlert: entry('DangerAlert'),
  },
  actions: {},
})

export function toJsonRenderSpec(spec: UISpec): Spec {
  const elements: Spec['elements'] = {
    __screen: { type: 'Screen', props: {}, children: spec.components.map((c) => c.id) },
  }
  for (const c of spec.components) {
    const { type, id, ...props } = c
    elements[id] = { type, props, children: [] }
  }
  return { root: '__screen', elements }
}
