# Demo: orquestador de preguntas estilo MAI-DxO para cuidadores

> ⚠️ **Demo experimental — no es consejo médico.** Es un experimento de hackathon, no un producto médico. No usar con niños reales ni para tomar decisiones de salud.

Un LLM hace de **panel virtual de 5 roles** (inspirado en MAI-DxO de Microsoft) y en cada turno decide la **próxima pregunta** para el cuidador de un niño:

| Rol | Qué hace |
| --- | --- |
| Dr. Hipótesis | Top 3 de hipótesis con probabilidades (interno, nunca se muestra al cuidador) |
| Dr. Selector de preguntas | Hasta 3 candidatas; elige la que mejor separa las hipótesis líderes |
| Dr. Abogado del diablo | Evidencia en contra, anclaje, banderas rojas a descartar |
| Dr. Carga | Costo de responder para el cuidador; prefiere la pregunta más fácil |
| Dr. Checklist | Valida esquema, no repetición, opciones únicas, coherencia con el perfil |

La pantalla tiene dos columnas: **vista del cuidador** (izquierda, solo la pregunta y botones) y **vista del panel** (derecha, lo que "piensa" cada rol por turno, la evolución del diferencial y los toggles de ablación).

## En el monorepo (`/harness`)

- Producción: `apps/web` sirve la SPA en **`/harness`** y la API en **`/api/harness/{health,panel,caregiver}`** (route handlers de Next que llaman a `server/handlers.ts`). En Vercel el modelo va por AI Gateway con OIDC (no hace falta clave); el modelo se cambia con `LLM_MODEL` (por defecto `anthropic/claude-opus-5.5`).
- `apps/web/scripts/copy-ui-assets.mjs` construye este paquete (Vite, base `/harness/`) y copia el build a `apps/web/public/harness` antes de `next dev` / `next build`.
- Desarrollo local standalone: `pnpm --filter @upa/harness dev` (o `dev:sub` para usar tu suscripción con el CLI `claude`).
- Si editás un prompt en `prompts/*.md`, corré `pnpm --filter @upa/harness gen:prompts` (un test verifica que estén sincronizados).

## Cómo correrla

```bash
pnpm install
pnpm dev           # API en :8797 + web en http://localhost:5180
```

Sin clave funciona completa **offline** con `MockPanelEngine` (guionado, sin red).

### Con un LLM real usando tu suscripción local (sin API key)

```bash
npm run dev:sub            # usa el CLI `claude` instalado y tu sesión
npm run compare:sub        # comparación con el mismo proveedor
```

`LLM_PROVIDER=claude-cli` hace que el servidor llame a `claude -p` con `--json-schema` (salida estructurada), sin herramientas, sin MCP, sin settings del proyecto y sin guardar sesiones. Modelo con `CLAUDE_CLI_MODEL` (`sonnet` por defecto; `opus`, `haiku` o un id completo). Cada turno tarda unos 10–15 s. Tiene que estar instalado `claude` y con la sesión iniciada.

### Con un LLM real vía AI Gateway

```bash
cp .env.example .env
# completar AI_GATEWAY_API_KEY y, si querés, LLM_MODEL
npm run dev
```

- `AI_GATEWAY_API_KEY`: clave del Vercel AI Gateway. Vive **solo en el servidor** (`server/`); el navegador habla con `/api/*` y la clave nunca entra al bundle.
- `LLM_MODEL`: modelo en formato `proveedor/modelo` del AI Gateway (ej. `anthropic/claude-sonnet-4.5`, `openai/gpt-5`). Para cambiar de modelo, cambiá esta variable y reiniciá `npm run dev`. Revisá en el gateway que el id exista.
- `MAX_TURNS` (default 10) y `API_PORT` (default 8797) son opcionales.

### Otros comandos

```bash
npm test           # Vitest
npm run typecheck  # tsc estricto
npm run compare    # Panel vs Baseline sobre los 3 escenarios con cuidador simulado
```

`npm run compare` imprime una tabla con turnos, preguntas repetidas, rechazos del validador, disposición, tiempo y tokens. **Con cuidador simulado los resultados NO sirven como evidencia de calidad.** Sin clave corre solo el Mock. `--out traces/compare.json` guarda las trazas.

## Pantallas

1. **Inicio**: escenario (3 viñetas ficticias), motor (Panel / Baseline de un solo prompt / Mock), modo **Manual** (vos respondés como cuidador, modo principal) o **Cuidador simulado** (un LLM responde según los hechos ocultos de la viñeta; *solo para pruebas rápidas: un paciente simulado no predice a una persona real*).
2. **Caso**: chequeo de seguridad + preguntas del panel a la izquierda; tarjetas por turno con los 5 roles, barras de probabilidad, línea de tiempo del diferencial y toggles de ablación a la derecha. Se resalta cuando el Abogado o el Dr. Carga cambian la pregunta elegida respecto de la elección inicial del Selector.
3. **Resumen**: disposición (placeholder), resumen para el clínico, turnos, tiempo, "no sé", rechazos del validador y **Exportar traza** (JSON sin datos personales).

## Arquitectura

```
prompts/                 panel.system.md (prompt del panel, usado tal cual), baseline, cuidador simulado
src/core/                contratos (types.ts), Zod (schemas.ts), validador semántico (validate.ts)
src/safety/redFlags.ts   capa de seguridad determinística (no depende del LLM)
src/engine/loop.ts       reglas de corte, reintentos, fallback, traza
src/engine/              MockPanelEngine, RemotePanelEngine (panel/baseline vía proxy), cuidadores, prompt.ts
src/fixtures/            3 viñetas ficticias
src/i18n/es-AR.ts        textos de UI centralizados
src/ui/                  React
server/                  proxy Hono → AI SDK (generateText + Output.object con Zod)
scripts/compare.ts       comparación Panel vs Baseline
tests/                   Vitest
```

Contrato reutilizable: `interface PanelEngine { next(state: CaseState, ctx?): Promise<PanelOutput> }`, implementado por `RemotePanelEngine("panel")` (LLMPanelEngine), `RemotePanelEngine("baseline")` (BaselineEngine) y `MockPanelEngine`. El segundo argumento opcional lleva los toggles de roles y los errores del validador para reintentar.

### Reglas del loop

El caso corta cuando: (a) hay una emergencia determinística, (b) el panel devuelve `final` con checklist válido (o `emergency`), (c) se llega al máximo de turnos. **La certeza autoinformada nunca corta por sí sola**; se muestra rotulada "autoinformada, poco confiable".

Cada `PanelOutput` se valida con Zod y reglas semánticas (pregunta repetida, opciones duplicadas, más de 6 opciones, p fuera de rango o que suman > 1, más de 2 candidatas idénticas, `chosen_id` inexistente, `final` sin checklist válido). Si falla se reintenta hasta 2 veces pasando los errores al modelo; si sigue fallando se muestra el fallback fijo "Te recomiendo consultar a un profesional de salud" y queda registrado en la traza.

**"Cambio respecto del baseline"**: se le pide al panel que `candidates[0]` sea la elección inicial del Selector antes de la revisión del Abogado y del Dr. Carga. Si `chosen_id` difiere, la UI lo resalta. Para comparar contra el motor Baseline completo, usá `npm run compare` o corré el mismo escenario con el otro motor.

### Ablación

Los toggles Abogado / Carga / Checklist cambian la composición del prompt del sistema: con todos activos se usa `prompts/panel.system.md` sin modificar; al desactivar un rol se quita su viñeta y se le indica al modelo que complete esos campos con valores neutros.

## Advertencias (leer antes de mostrar la demo)

- **Las disposiciones son placeholders de demo.** `emergency`, `urgent_today`, `see_doctor_soon`, `home_care_watch` y la `reference_disposition` de cada viñeta (`"PLACEHOLDER requiere revisión pediátrica"`) **requieren definición clínica**. No hay umbrales clínicos en el código.
- **Chequeo inicial de seguridad (`src/safety/redFlags.ts`)**: 3 preguntas —aspecto general, trabajo respiratorio y color— con una opción normal y opciones negativas. Cualquier opción negativa muestra la pantalla de emergencia sin llamar al LLM. Las preguntas las definió el equipo para la demo y deben validarse con pediatría antes de cualquier uso real. El botón "Es una emergencia" está siempre visible.
- Las 3 viñetas son ficticias. No hay datos reales ni personales, no hay analytics y no se guarda nada salvo la exportación manual de la traza. Si escribís texto libre en modo manual, no pongas datos personales.
- El diferencial nunca se le muestra al cuidador; solo aparece en la vista del panel.
- El cuidador simulado no predice el comportamiento de una persona real.
