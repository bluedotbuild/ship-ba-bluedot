/**
 * Catálogo CERRADO de componentes. Es la única superficie que el LLM puede usar.
 *
 * - Cada componente es un objeto Zod estricto (props extra = spec inválida).
 * - Las descripciones (`.describe`) van al JSON schema que recibe el LLM: escribirlas
 *   pensando en el modelo, no en el equipo.
 * - Las restricciones de valor (>=48px, textos aprobados, etc.) las chequea el
 *   validador, no el schema: así el error vuelve al LLM con un mensaje claro.
 */
import { z } from 'zod'

const MinTarget = z
  .number()
  .describe('Tamaño mínimo del área táctil en px. Debe ser >= 48. Usá 64 o más para literacy_profile "low".')

const AudioText = z
  .string()
  .describe(
    'Texto que se lee en voz alta (TTS) para esta opción. Copiá EXACTAMENTE la etiqueta de la opción.',
  )

/** Una opción de respuesta: el código es clínico y la UI no puede alterarlo. */
const ChoiceOption = z
  .object({
    code: z
      .string()
      .describe('Código clínico de la opción, copiado tal cual del nodo, o "unsure" para "no sé".'),
    label: z
      .string()
      .describe('Etiqueta visible. Copiá EXACTAMENTE el texto aprobado para ese código (i18n del nodo o textos de UI).'),
    pictogram_id: z.string().describe('ID de un pictograma del banco aprobado.'),
    audio_text: AudioText.optional(),
  })
  .strict()

const UnsureOption = z
  .object({
    code: z.literal('unsure'),
    label: z.string().describe('Texto aprobado de UI para "no sé".'),
    pictogram_id: z.string(),
    audio_text: AudioText.optional(),
  })
  .strict()
  .describe('Opción "no sé" para respuestas numéricas. Obligatoria si allow_unsure=true.')

export const AudioPromptSchema = z
  .object({
    type: z.literal('AudioPrompt'),
    id: z.string(),
    text: z.string().describe('Texto de la pregunta que se lee en voz alta. Copiá EXACTAMENTE el texto i18n del nodo.'),
  })
  .strict()
  .describe('Botón para escuchar la pregunta (TTS). Sin autoplay. Obligatorio si critical=true o literacy_profile="low".')

export const TextBlockSchema = z
  .object({
    type: z.literal('TextBlock'),
    id: z.string(),
    role: z.enum(['question', 'instruction']),
    text: z.string().describe('Texto visible. Copiá EXACTAMENTE el texto i18n del nodo. No resumas ni reformules.'),
  })
  .strict()
  .describe('Texto de la pregunta en la burbuja del chat.')

export const PictogramChoiceSchema = z
  .object({
    type: z.literal('PictogramChoice'),
    id: z.string(),
    layout: z
      .enum(['list', 'grid', 'scroll'])
      .describe('"list" = una columna (mejor para "low"); "grid" = dos columnas; "scroll" = lista con scroll (más de 8 opciones). Usá uno de layouts_permitidos.'),
    options: z.array(ChoiceOption).describe('Una entrada por código del nodo, más "unsure" si allow_unsure=true. Podés elegir el orden.'),
    min_target_px: MinTarget,
  })
  .strict()
  .describe('Opciones con pictograma + texto. Para single_choice de más de 2 opciones, o escalas que responde el cuidador.')

export const YesNoUnsureSchema = z
  .object({
    type: z.literal('YesNoUnsure'),
    id: z.string(),
    options: z.array(ChoiceOption).describe('Opciones "yes", "no" y, si allow_unsure=true, "unsure".'),
    min_target_px: MinTarget,
  })
  .strict()
  .describe('Sí / No / No sé, con pictogramas. Para single_choice con códigos exactamente "yes" y "no".')

export const FacesScaleSchema = z
  .object({
    type: z.literal('FacesScale'),
    id: z.string(),
    options: z.array(ChoiceOption).describe('Una cara por código, ordenadas de menor a mayor intensidad, más "unsure" si corresponde.'),
    min_target_px: MinTarget,
  })
  .strict()
  .describe('Escala de caras. SOLO si la familia elegida es FacesScale (lo responde el niño/a de 5 años o más).')

export const NumberStepperSchema = z
  .object({
    type: z.literal('NumberStepper'),
    id: z.string(),
    min: z.number(),
    max: z.number(),
    step: z.number(),
    decimals: z.number().optional().describe('Decimales: copiá answer_config.decimals del nodo (si no hay, omitilo).'),
    unit_label: z.string().optional().describe('Unidad visible (p. ej. "días"): copiá EXACTO el texto aprobado de la unidad del nodo. Obligatoria si el nodo tiene unit.'),
    unsure_option: UnsureOption.optional(),
    min_target_px: MinTarget,
  })
  .strict()
  .describe('Contador con botones - / + para un número, con su unidad. min/max/step: copiá los del nodo (answer_config).')

export const TemperatureInputSchema = z
  .object({
    type: z.literal('TemperatureInput'),
    id: z.string(),
    min: z.number(),
    max: z.number(),
    step: z.number(),
    decimals: z.number(),
    unit_label: z.string().describe('Copiá EXACTO el texto aprobado de la unidad (°C).'),
    unsure_option: UnsureOption.optional(),
    min_target_px: MinTarget,
  })
  .strict()
  .describe('Termómetro para cargar una temperatura medida, con decimales. Solo muestra el valor: NO marca rangos normales ni altos. Para number con unit=celsius.')

export const MultiChoiceSchema = z
  .object({
    type: z.literal('MultiChoice'),
    id: z.string(),
    layout: z.enum(['list', 'grid']),
    options: z.array(ChoiceOption).describe('Una entrada por código del nodo (incluidos los excluyentes como "none"), más "unsure" si allow_unsure=true.'),
    exclusive_codes: z.array(z.string()).describe('Copiá answer_config.exclusive_codes del nodo (o lista vacía).'),
    hint_label: z.string().describe('Texto aprobado de UI que indica que se puede marcar más de una.'),
    submit_label: z.string().describe('Texto aprobado de UI para enviar la selección.'),
    min_target_px: MinTarget,
  })
  .strict()
  .describe('Tarjetas tildables: "marcá todo lo que pase". Para multi_choice. Los códigos excluyentes desmarcan a los demás.')

const ScaleItem = z
  .object({
    item_id: z.string().describe('ID del ítem, copiado del nodo (answer_config.items), en el mismo orden.'),
    label: z.string().describe('Título del ítem: copiá EXACTO i18n.options[item_id].'),
    pictogram_id: z.string().describe('Pictograma del banco para el ítem.'),
    options: z
      .array(
        z
          .object({
            code: z.string(),
            label: z.string(),
            pictogram_id: z.string().optional().describe('Pictograma del banco para esta opción, si hay uno aprobado para ese código. Si no hay, omitilo.'),
          })
          .strict(),
      )
      .describe('Los códigos de ESE ítem, con su etiqueta aprobada exacta, en el orden del nodo.'),
  })
  .strict()

export const ObservationScaleSchema = z
  .object({
    type: z.literal('ObservationScale'),
    id: z.string(),
    presentation: z.enum(['stepper', 'all']).describe('"stepper" = un ítem por vez (mejor para "low"); "all" = todos los ítems en la misma pantalla.'),
    items: z.array(ScaleItem),
    next_label: z.string().describe('Texto aprobado de UI para pasar al ítem siguiente.'),
    back_label: z.string().describe('Texto aprobado de UI para volver al ítem anterior.'),
    submit_label: z.string().describe('Texto aprobado de UI para terminar.'),
    unsure_option: z
      .object({ code: z.literal('unsure'), label: z.string(), pictogram_id: z.string(), audio_text: z.string().optional() })
      .strict()
      .optional(),
    min_target_px: MinTarget,
  })
  .strict()
  .describe('Escala observacional de varios ítems (p. ej. FLACC): se elige UNA opción por ítem. NO muestra puntajes ni los suma: eso lo hace el árbol.')

const BodyOption = z
  .object({
    code: z.string().describe('Código clínico del nodo, copiado tal cual.'),
    label: z.string().describe('Copiá EXACTO el texto aprobado para ese código.'),
    region: z.string().describe('ID de una región del mapa del cuerpo aprobado.'),
    audio_text: AudioText.optional(),
  })
  .strict()

export const BodyMapSchema = z
  .object({
    type: z.literal('BodyMap'),
    id: z.string(),
    options: z.array(BodyOption).describe('Una entrada por código del nodo, con su región.'),
    hint_label: z.string().describe('Texto aprobado de UI que explica que se puede tocar el dibujo o la lista.'),
    unsure_option: UnsureOption.optional(),
    min_target_px: MinTarget,
  })
  .strict()
  .describe('Silueta del cuerpo para tocar DÓNDE, más la lista de las mismas opciones. Para body_location.')

export const RulerScrubberSchema = z
  .object({
    type: z.literal('RulerScrubber'),
    id: z.string(),
    min: z.number(),
    max: z.number(),
    step: z.number(),
    unit_label: z.string().optional().describe('Unidad visible (cm): copiá EXACTO el texto aprobado de la unidad del nodo.'),
    unsure_option: UnsureOption.optional(),
    min_target_px: MinTarget,
  })
  .strict()
  .describe('Regla que se arrastra para medir (altura en cm). Solo si el nodo tiene answer_config.unit="cm". min/max/step: copiá los del nodo.')

export const AgeInputSchema = z
  .object({
    type: z.literal('AgeInput'),
    id: z.string(),
    mode: z
      .enum(['years_months', 'days', 'years_months_or_days'])
      .describe('Copiá answer_config.age_mode del nodo.'),
    unsure_option: UnsureOption.optional(),
    min_target_px: MinTarget,
  })
  .strict()
  .describe('Edad en años y meses, o en días para menores de 1 mes. Solo si el nodo tiene answer_config.age_mode.')

export const FreeTextSchema = z
  .object({
    type: z.literal('FreeText'),
    id: z.string(),
    voice: z.boolean().describe('true = ofrecer dictado por voz además del teclado (si el navegador lo permite).'),
    unsure_option: UnsureOption.optional(),
    min_target_px: MinTarget,
  })
  .strict()
  .describe('Texto libre con teclado o voz. La respuesta se guarda cruda: la UI NO la interpreta.')

export const CountTimerSchema = z
  .object({
    type: z.literal('CountTimer'),
    id: z.string(),
    duration_s: z.number().describe('Duración fija del conteo. Copiá answer_config.duration_s del nodo.'),
    unsure_option: UnsureOption.optional(),
    min_target_px: MinTarget,
  })
  .strict()
  .describe('El cuidador toca una vez por cada evento durante un tiempo fijo. Solo captura el número: NO interpreta.')

export const HelpButtonSchema = z
  .object({
    type: z.literal('HelpButton'),
    id: z.string(),
    action: z.literal('rephrase'),
    label: z.string().describe('Texto aprobado de UI para "no entiendo".'),
    rephrase_text: z
      .string()
      .describe(
        'Reformulación simple de la pregunta, en el idioma del locale, usando SOLO rephrase_seed y el texto canónico. Una o dos frases cortas. Sin agregar síntomas, umbrales ni consejos.',
      ),
    generated: z
      .boolean()
      .describe('true si rephrase_text lo escribiste vos; false si copiaste el texto i18n.'),
  })
  .strict()
  .describe('Botón "no entiendo", siempre visible. Muestra y lee rephrase_text.')

export const ConfirmReadbackSchema = z
  .object({
    type: z.literal('ConfirmReadback'),
    id: z.string(),
    prompt_label: z.string().describe('Texto aprobado de UI que introduce la opción elegida ("Elegiste:").'),
    confirm_label: z.string().describe('Texto aprobado de UI para confirmar.'),
    change_label: z.string().describe('Texto aprobado de UI para cambiar la respuesta.'),
  })
  .strict()
  .describe('Después de responder, repite la opción elegida (texto + voz) y pide confirmar. Obligatorio si critical=true.')

export const ProgressDotsSchema = z
  .object({ type: z.literal('ProgressDots'), id: z.string() })
  .strict()
  .describe('Puntos de progreso. El chat completa la posición; no lleva texto.')

export const DangerAlertSchema = z
  .object({
    type: z.literal('DangerAlert'),
    id: z.string(),
    text: z.string().describe('Copiá EXACTAMENTE el texto i18n de la pregunta. Nunca escribas texto propio.'),
  })
  .strict()
  .describe('Resalta una pregunta de signo de peligro. Solo si critical=true. Reemplaza al TextBlock de la pregunta.')

export const COMPONENT_SCHEMAS = {
  AudioPrompt: AudioPromptSchema,
  TextBlock: TextBlockSchema,
  PictogramChoice: PictogramChoiceSchema,
  YesNoUnsure: YesNoUnsureSchema,
  FacesScale: FacesScaleSchema,
  NumberStepper: NumberStepperSchema,
  AgeInput: AgeInputSchema,
  RulerScrubber: RulerScrubberSchema,
  FreeText: FreeTextSchema,
  CountTimer: CountTimerSchema,
  TemperatureInput: TemperatureInputSchema,
  MultiChoice: MultiChoiceSchema,
  BodyMap: BodyMapSchema,
  ObservationScale: ObservationScaleSchema,
  HelpButton: HelpButtonSchema,
  ConfirmReadback: ConfirmReadbackSchema,
  ProgressDots: ProgressDotsSchema,
  DangerAlert: DangerAlertSchema,
} as const

export type ComponentType = keyof typeof COMPONENT_SCHEMAS
export const COMPONENT_TYPES = Object.keys(COMPONENT_SCHEMAS) as ComponentType[]

/** Componentes que capturan la respuesta (exactamente uno por spec). */
export const ANSWER_COMPONENTS = [
  'YesNoUnsure',
  'PictogramChoice',
  'FacesScale',
  'NumberStepper',
  'CountTimer',
  'TemperatureInput',
  'MultiChoice',
  'BodyMap',
  'ObservationScale',
  'AgeInput',
  'RulerScrubber',
  'FreeText',
] as const
export type AnswerComponentType = (typeof ANSWER_COMPONENTS)[number]

export const ComponentSpecSchema = z.discriminatedUnion('type', [
  AudioPromptSchema,
  TextBlockSchema,
  PictogramChoiceSchema,
  YesNoUnsureSchema,
  FacesScaleSchema,
  NumberStepperSchema,
  AgeInputSchema,
  RulerScrubberSchema,
  FreeTextSchema,
  CountTimerSchema,
  TemperatureInputSchema,
  MultiChoiceSchema,
  BodyMapSchema,
  ObservationScaleSchema,
  HelpButtonSchema,
  ConfirmReadbackSchema,
  ProgressDotsSchema,
  DangerAlertSchema,
])
export type PictogramLayout = ComponentOf<'PictogramChoice'>['layout']
export type ComponentSpec = z.infer<typeof ComponentSpecSchema>
export type ComponentOf<T extends ComponentType> = Extract<ComponentSpec, { type: T }>
export type ChoiceOptionSpec = z.infer<typeof ChoiceOption>
export type BodyOptionSpec = z.infer<typeof BodyOption>
