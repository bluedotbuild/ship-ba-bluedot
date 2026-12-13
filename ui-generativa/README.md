# Prototipo de UI generativa: chat de triage pediátrico

> **En este monorepo:** es el paquete `@upa/ui-generativa` del workspace de pnpm.
> - **Publicado:** `apps/web` lo monta en **`/ui`** (chat) y **`/ui?galeria`** (galería), con la API en `/api/ui/*`.
> - **Standalone:** con Vite, `pnpm install` en la raíz y después `cd ui-generativa && pnpm dev`.
> - **Proveedor en Vercel:** Claude Code no corre ahí. Se usa `LLM_PROVIDER=gateway` + `AI_GATEWAY_API_KEY`, o mock si no hay variables.


Capa de UI para un chat de triage pediátrico pensado para personas con baja alfabetización. Recibe un **nodo de pregunta** del árbol clínico, que arma otro equipo, y muestra **una pregunta por pantalla**. La interfaz la elige una IA, pero solo dentro de un **catálogo cerrado** de componentes.

> **Qué NO hace:** no decide urgencia, no interpreta síntomas y no genera contenido clínico. El significado clínico vive en el nodo; la IA solo cambia la presentación. Además, no genera HTML/CSS/JS ni imágenes: el LLM emite una **spec JSON** que valida un validador estricto.
>
> El árbol de `src/tree/tree.json` es **contenido de DEMO**, no una guía clínica. Los pictogramas son de **Health Icons** (CC0), pendientes del test de comprensión.

## Cómo correrlo

Requisitos: Node 20.19 o superior. Para el modo con LLM real vía suscripción, tener [Claude Code](https://claude.com/claude-code) instalado y logueado (`claude`).

```bash
npm install
npm test               # validador, reglas, pipeline (Vitest)
npm run dev            # http://localhost:5173 (modo mock por defecto)
```

### Modo mock (sin red)

Es el default. No llama a ningún servicio externo: `MockClient` arma las specs con plantillas y las varía de forma determinística.

```bash
npm run dev                                   # mock
LLM_PROVIDER=mock:faults npm run dev          # mock con errores inyectados: se ven reintentos y fallback
```

### Modo LLM real

La configuración va por variables de entorno. Podés copiar `.env.example` a `.env.local`; las variables se leen solo del lado server y nunca llegan al navegador.

| `LLM_PROVIDER` | Qué usa | Credenciales |
|---|---|---|
| `claude-code` | Tu sesión local de Claude Code (suscripción), vía `ai-sdk-provider-claude-code` | `claude` logueado |
| `anthropic` | API de Anthropic vía `@ai-sdk/anthropic` | `API_KEY` o `ANTHROPIC_API_KEY` |
| `gateway` | Vercel AI Gateway vía `@ai-sdk/gateway`, para comparar modelos | `AI_GATEWAY_API_KEY` |

```bash
LLM_PROVIDER=claude-code npm run dev                               # alias "opus" (hoy Opus 5.5)
LLM_PROVIDER=claude-code LLM_MODEL=claude-haiku-5-5 npm run dev     # más rápido
```

Para la demo conviene **precompilar** primero. Así el chat sale del cache y no espera al modelo:

```bash
LLM_PROVIDER=claude-code npm run precompile     # genera public/specs/claude-code_opus/
LLM_PROVIDER=claude-code npm run dev
```

El chip de la barra de demo, arriba a la derecha, muestra qué cliente está activo. El botón **"Detalle técnico"** muestra, para la pantalla actual:
- `generated_by` (`llm`, `cache` o `template`);
- cada intento con las reglas que fallaron;
- la latencia;
- la spec JSON;
- las respuestas que se devuelven al árbol.

### Scripts

| Script | Qué hace |
|---|---|
| `npm run precompile [-- --client <id>] [--force]` | Genera nodos × {es-AR, en} × {low, standard} (y las variantes de edad que cambian la familia) y las guarda en `public/specs/<cliente>/`, con un `index.json`. |
| `npm run eval [-- --clients a,b,c]` | Genera todo **sin cache** con cada cliente y mide validez de esquema, fidelidad, reintentos, fallback, latencia y specs inválidas al render. Imprime una tabla y guarda un JSON en `eval/results/`. |
| `npm run comprehension -- template \| score <csv>` | Esqueleto del test de comprensión de pictogramas con personas (criterio ≥ 66,7%). Ver `eval/comprehension/`. |

Para comparar modelos vía AI Gateway:

```bash
npm run eval -- --clients mock,claude-code:opus,gateway:anthropic/claude-sonnet-5-5
```

## Arquitectura

```
nodo (tree.json) ──► selectComponentFamily (reglas, sin LLM)
                          │  familia: componente de respuesta, obligatorios, permitidos
                          ▼
     cache ──► LLM (AI SDK, JSON schema del catálogo) ──► validador ──► ok ──► spec
                    ▲                                        │ falla
                    └──── reintento con los errores (×2) ◄───┘
                                                             │ sigue fallando
                                                             ▼
                                                 plantilla determinística
```

```
src/
  contract/node.ts            Contrato de entrada (QuestionNode, Answer) en Zod
  catalog/components.ts       Catálogo CERRADO: 11 componentes, props Zod + descripciones para el LLM
  catalog/spec.ts             UISpec + JSON schema derivado para salida estructurada
  rules/selectComponentFamily Reglas determinísticas (PARA REVISIÓN CLÍNICA) + tests
  validator/validate.ts       El validador (R1–R7 + SCHEMA/CONTEXT/FAMILY/PARAMS) + tests
  pipeline/generateSpec.ts    cache → LLM → validar → reintentos → plantilla, con log por intento
  pipeline/template.ts        Plantilla determinística (siempre válida)
  llm/                        Interfaz LLMClient, MockClient, prompt
  pictograms/                 Banco aprobado: manifest.json (id, concepto, licencia, fuente)
  uiStrings/                  Textos de interfaz aprobados (no clínicos)
  renderer/                   json-render: catálogo, registry, SpecView (revalida en el cliente)
  components/                 Implementaciones React accesibles de cada componente
  app/                        Chat shell (useChat), TTS, panel técnico
  tree/                       Árbol de DEMO + nextNode()
server/
  specApiPlugin.ts            API local dentro de Vite: POST /api/chat, GET /api/info
  chatHandler.ts              nextNode → pipeline → stream de UI messages (data-question)
  llm/                        AiSdkClient + factory de proveedores
  specStore.ts                Cache en disco por cliente + logs/pipeline.jsonl
scripts/                      precompile, eval, comprehension
public/pictograms/healthicons/ SVG de Health Icons (CC0), ver scripts/sync-pictograms.ts
public/specs/<cliente>/       Specs precompiladas
```

### Stack (versiones fijas)

- Vite 8, React 19, TypeScript, Tailwind 4, Zod 4 y Vitest 4.
- **AI SDK 7** (`ai@7.1.5`, `@ai-sdk/react@4.0.201`):
  - `useChat` + `DefaultChatTransport` para el chat;
  - `createUIMessageStream` con partes `data-question` y `data-status` (estas últimas transitorias, con los intentos en vivo);
  - `generateText` + `Output.object` para la salida estructurada.
- Proveedores: `ai-sdk-provider-claude-code@4.6.1`, `@ai-sdk/anthropic@4.0.120` y `@ai-sdk/gateway@4.0.167`.
- **json-render** `@json-render/core` y `@json-render/react` **0.24.0** (pre-1.0, fijada). La fuente de verdad del catálogo es `src/catalog/components.ts`; `renderer/jsonRenderCatalog.ts` registra esos mismos schemas en json-render.

## Modo conversacional con render en vivo

El chat es conversacional y la UI se genera en vivo en cada turno (`server/conversation/turn.ts`):

1. **Conector en streaming.** El asistente escribe una frase corta de transición, que se valida palabra por palabra con `src/validator/connector.ts`. Si aparece un término bloqueado (consejo, remedio, urgencia, médico, "no te preocupes"…), un número o una pregunta propia, se corta y se reemplaza por un texto aprobado. La lista de términos está marcada ⚠️ REVISAR.
2. **Componentes uno por uno.** Sigue el patrón [Generative UI del AI SDK](https://ai-sdk.dev/docs/ai-sdk-ui/generative-user-interfaces):
   - El modelo llama a la herramienta `show_component` y su `execute` valida el componente. El **output** de la herramienta es el componente ya validado.
   - El stream de `streamText` pasa por un filtro y sigue a `toUIMessageStream`.
   - El cliente renderiza las partes canónicas `tool-show_component` cuando llegan a `state === 'output-available'` con `output.ok`.
   - Si el componente no pasa, el error vuelve al modelo como output, y el modelo lo corrige en el mismo turno.
   - El filtro hace tres cosas: saca el texto crudo, que va validado como `data-connector`; descarta el input parcial (`tool-input-*`); y renombra las herramientas MCP de Claude Code (`mcp__screen__x` → `x`), así todos los proveedores dan las mismas partes.
3. **Pantalla final.** `finish_screen` valida la spec completa con `validateSpec`. Recién entonces aparecen las opciones de respuesta; hasta ese momento se muestra un esqueleto.
4. **Fallback.** Si se agota el presupuesto de errores, se cae la red o se pasa el timeout, la pantalla sale del cache de specs válidas (las precompiladas) o de la plantilla.

**Dudas escritas.** La persona puede escribir si algo no se entiende. El asistente solo reformula la pregunta actual (`server/conversation/doubt.ts`), con el mismo validador de texto libre. Nunca convierte el texto en una respuesta clínica, y las dudas no se guardan en los logs.

**Herramientas por proveedor:**

| Proveedor | Cómo llegan las herramientas |
|---|---|
| Claude Code (suscripción) | Por MCP en proceso (`createAiSdkMcpServer`) |
| `anthropic` y `gateway` | Herramientas nativas del AI SDK |
| mock | `MockLanguageModelV4` con streaming simulado. `MOCK_SPEED=0` lo hace instantáneo |

**UI:**

- Patrones de movimiento tomados de la skill **Stageshow**: el conector que entra palabra por palabra, y los componentes que "caen" con `Collapse`, vendorizado.
- Feedback sonoro al tocar con los sonidos sintetizados de **Bencho** (`sounds.ts`, vendorizado). Se silencia desde la barra de demo.
- Licencias en `src/vendor/LICENSES.md`.

## Diseño de la UI

- **Componentes:** shadcn/ui (`Button` con tamaños táctiles de 48px o más) y lucide, sobre Tailwind v4.
- **Tipografía:** *Atkinson Hyperlegible Next*, pensada para máxima legibilidad (OFL, autoalojada).
- **Paleta "libreta de salud":** papel frío, tinta azul y acción petróleo. Sí y No **no** usan verde y rojo: la UI no sugiere que una respuesta sea buena o mala.
- **Contador de edad:** es el *Rolling counter* de Bencho, adaptado como componente controlado (`src/vendor/bencho/RollingCounter.tsx`).
- **Galería:** **`/?galeria`** muestra una pregunta por cada componente del catálogo, todas a la vez.

### Componentes de medición y escalas

| Componente | `answer_type` / config | Qué captura |
|---|---|---|
| `TemperatureInput` | `number` + `unit: celsius`, `decimals: 1` | Una temperatura medida. Termómetro sin zonas ni umbrales; arranca vacío para no sugerir un valor. |
| `NumberStepper` con unidad | `number` + `unit: days \| times \| kg \| months` | Un número con su unidad aprobada. |
| `MultiChoice` | `multi_choice` + `exclusive_codes` | Varios códigos (`codes`). Los excluyentes ("Nada de esto") los define el nodo. |
| `BodyMap` | `body_location` | Dónde: se elige en la silueta o en la lista. Cada código tiene su región aprobada (`src/pictograms/bodyRegions.ts`). |
| `ObservationScale` | `observation_scale` + `items` | Una opción por ítem (p. ej. **FLACC**). **No suma ni muestra puntaje**: devuelve los códigos y el árbol calcula e interpreta. |

**FLACC:** el nodo de DEMO `q_flacc` usa textos **parafraseados** del original en inglés (Merkel et al., 1997; © 2002 Regents of the University of Michigan). Antes de usarlo hace falta la versión en español validada y verificar la licencia para uso comercial o gubernamental. La escala está validada para observación por personal de salud (`respondent: health_worker`); si se usa con otro respondent, `selectComponentFamily` lo marca con ⚠️.

## El validador

Rechaza la spec si:

| Regla | Qué valida |
|---|---|
| **R1** | Los códigos de respuesta no son **exactamente** los del nodo: sobran, faltan, están duplicados o alterados. |
| **R2** | `allow_unsure=true` y falta "no sé" (código reservado `unsure`). |
| **R3** | Hay un `pictogram_id` que no está en el banco aprobado. |
| **R4** | `critical=true` y falta `AudioPrompt`, o falta `audio_text` en alguna opción. |
| **R5** | Hay texto visible que no sale de `i18n` del nodo ni de los textos de UI aprobados. La etiqueta tiene que ser **la de ese código**: no vale intercambiar "Sí" y "No". Única excepción: `HelpButton.rephrase_text` con `generated: true`. |
| **R6** | Hay un componente fuera del catálogo, o HTML, markdown, URLs o dominios en cualquier prop. |
| **R7** | Hay un área táctil menor a 48px, o falta la alternativa de audio en el perfil `low`. |
| **FAMILY** | Hay componentes fuera de la familia que eligieron las reglas (por ejemplo `FacesScale` para un nene de 2 años, o `DangerAlert` en una pregunta no crítica), falta un obligatorio, o hay más de un componente de respuesta. |
| **PARAMS** | `min`/`max`/`step` o la duración del conteo son distintos de los del nodo. |
| **SCHEMA / CONTEXT** | La spec no cumple el schema estricto, o `node_id`, `locale` o `perfil` no coinciden. |

Las specs se validan **dos veces**: en el server, dentro del pipeline, y de nuevo en el cliente antes de renderizar. Si en el cliente fallara, se renderiza la plantilla. Por eso **ninguna spec inválida llega al render**, sin importar el proveedor.

## Decisiones y supuestos (a revisar)

- **Contrato:** la única extensión es `answer_config?: { duration_s, min, max, step }`, que es opcional y se acordó. `count_timer` **exige** `duration_s`: la UI no inventa duraciones.
- **"No sé":** es el código reservado `unsure`, que agrega la UI. Su etiqueta y los demás textos de interfaz ("No entiendo", "Elegiste:", etc.) salen de `src/uiStrings/uiStrings.ts`. Esos textos son aprobados y no clínicos.
- **Cómo nombrar al niño o niña:** quedó fuera de alcance. Los textos son exactamente los de `i18n`.
- **`selectComponentFamily`:** el umbral de autorreporte es `SELF_REPORT_MIN_AGE_MONTHS = 60`, marcado ⚠️ REVISAR. Es un supuesto de UX, no un umbral clínico. `ConfirmReadback` y el audio por opción son obligatorios en preguntas `critical`; `AudioPrompt` también es obligatorio en el perfil `low`.
- **Temperatura 0:** se manda cuando el modelo la acepta. Los Claude actuales (Opus 5.5, Sonnet 5.5, etc.) rechazan `temperature`, y en Claude Code no aplica. Ahí el determinismo lo dan la salida estructurada, el validador y el **cache**: cada spec se genera una vez y se reusa.
- **Cache:** la clave es nodo + locale + perfil + familia + hash del contenido del nodo. Si el árbol cambia un texto, se regenera la spec. Hay un directorio por cliente, para que las specs del mock y las del LLM no se mezclen. Lo que termina en plantilla no se cachea.
- **Audio:** **apagado** por decisión de producto, con `FEATURES.audio = false` en `src/config/features.ts`. Sin audio no hay botones "Escuchar" ni parlantes por opción, el validador no exige R4 (audio en preguntas críticas) ni la parte de audio de R7, y ni el LLM ni la plantilla generan audio. Si se vuelve a `true` se reactiva todo, incluidas las reglas: TTS del navegador sin autoplay, que en producción se reemplazaría por audio pregrabado.
- **Offline / PWA:** quedó fuera de alcance por ahora. El modo mock sí funciona sin red externa.
- **Privacidad:** no hay analítica ni datos personales. Los logs (`logs/pipeline.jsonl`) guardan solo ids de nodo, reglas y latencias.

## Pictogramas

Todos los pictogramas son **definitivos** y salen de un solo banco, con un estilo coherente: [Health Icons](https://healthicons.org), paquete `healthicons@3.1.0`, variante *filled*, licencia **CC0-1.0** (dominio público: uso comercial y gubernamental sin atribución obligatoria; igual lo citamos en el pie de la app y en `src/vendor/LICENSES.md`). Los diseñaron personas, no modelos de imagen. Se usan sin cambios desde `public/pictograms/healthicons/`.

- **Sí y No** van en el mismo negro: la UI no sugiere que una respuesta sea "buena" o "mala".
- **Fallback:** una opción sin concepto propio muestra un punto neutro (`pg.option`), no el signo de pregunta, que significa "no sé".
- **Huecos a ilustrar** (ningún ícono los representa bien): convulsión, reloj, y las opciones de **piernas** y **actividad** de FLACC, que quedan solo con texto.
- **A revisar en el test de comprensión:** "mocos" (es solo una nariz) y, en general, todos (criterio ≥ 66,7%) antes de un piloto.
- **Evaluados y descartados:** Mulberry (CC BY-SA): tiene posturas útiles, pero su estilo no combina con Health Icons y su "kick" muestra a alguien pateando a otra persona. OpenMoji (CC BY-SA): cubre casi todo, pero es otro estilo (emoji a color) y pide "compartir igual". **No usar ARASAAC** (CC BY-NC-SA, no comercial).

`scripts/sync-pictograms.ts` baja cada SVG de la versión fijada, rechaza cualquiera con scripts o referencias externas y escribe `src/pictograms/manifest.json` (concepto en es-AR, en y ar, origen, licencia y códigos por defecto). Para cambiar un pictograma se edita la lista del script y se vuelve a correr: `npx tsx scripts/sync-pictograms.ts`.

## Resultados de referencia

Ver la sección "Resultados de eval" al final, que se actualiza al correr `npm run eval`.

## Resultados de eval

Corrida del 2026-12-13 con 40 specs: 9 nodos × 2 locales × 2 perfiles, más las variantes de edad.

| cliente | esquema válido | fidelidad | 1er intento | reintentos/spec | fallback | lat. p50 | p95 | inválidas al render |
|---|---|---|---|---|---|---|---|---|
| `mock` | 100% | 100% | 100% | 0,00 | 0% | ~0 ms | ~0 ms | 0 |
| `mock:faults` | 100% | 82,5% | 57,5% | 0,57 | 15% | ~0 ms | ~0 ms | 0 |
| `claude-code:opus` (Opus 5.5) | 100% | 100% | 100% | 0,00 | 0% | 6,1 s | 7,7 s | 0 |
