# Upa Harness · ship-ba-bluedot

Proyecto de Blue Dot Build presentado en **Ship BA 2026** (13/12/2026), hoy archivado como pieza de portfolio. Demo online: https://shipba.bluedot.build

Upa Harness aplica tres técnicas en secuencia sobre el protocolo del médico: (1) **Graph**, un grafo determinístico, el protocolo del médico; (2) **Jev**, que elige la siguiente pregunta por inferencia bayesiana (ganancia de información); (3) **LLM**, que cuando ya no quedan preguntas del protocolo hace preguntas nuevas hasta que corta y da el diagnóstico. Las tres están conectadas en [/pipeline](https://shipba.bluedot.build/pipeline).

Demo archivada: el LLM del proyecto está apagado (modo simulado, sin gasto de créditos). Quien quiera ver el LLM real puede pegar su propia key (BYOK).

## Pipeline conectado · /pipeline

Las tres técnicas del pitch, conectadas en un solo flujo:

1. **Graph**: el protocolo determinístico del médico hace sus preguntas y aplica el veto de urgencias por reglas.
2. **Jev**: cuando al protocolo no le quedan preguntas, elige la siguiente por inferencia bayesiana (ganancia de información).
3. **LLM**: recién ahí hace preguntas nuevas (hasta 3) y da el diagnóstico. Sin key corre en modo simulado; con la key propia del visitante usa el LLM real.

Invariantes: el veto se revisa en cada turno y ninguna etapa lo puede anular; todos los turnos van a la misma cadena SHA-256 y el `turnId` dice qué etapa preguntó; al final el médico firma con HMAC (`/api/diagnose` + `/api/sign`).

## Cómo probarlo

### Probar online

Demo en https://shipba.bluedot.build con casos sintéticos (simulados). No es un dispositivo médico y no reemplaza la consulta con un profesional.

**Pipeline conectado · /pipeline**

1. Abrí /pipeline, elegí «Tos con respiración rápida, 2 años» y tocá «Empezar pipeline» y «Enviar relato».
2. Etapa 1 · Graph: respondé frecuencia respiratoria 32, tiraje «Sin tiraje» y temperatura 38,2.
3. Etapa 2 · Jev: respondé las preguntas que elige Jev hasta que corte.
4. Etapa 3 · LLM: respondé las preguntas nuevas (sin key, en modo simulado). Al final elegí un diagnóstico y firmá.

- Para ver el veto: elegí «Recién nacido · 21 días», o en la etapa LLM respondé «sí, y tuvo convulsiones».

**Graph · preguntas fijas — /graph**

1. Abrí /graph. Ya está cargado el caso «Tos con respiración rápida, 2 años (mismo caso que Harness)». Tocá «Enviar relato».
2. Respondé: frecuencia respiratoria 32 (escribila y tocá «Enviar»), tiraje «No», temperatura 38,2.
3. Urgencia: en «Caso» elegí «Bebé 2m fiebre neonatal» y tocá «Enviar relato».

**Jev · ganancia de información — /jev**

1. Abrí /jev, elegí «★ Tos con respiración rápida, 2 años», tocá «Empezar consulta» y después «Enviar consulta» (el relato viene precargado).
2. Respondé las preguntas de seguridad (32, «No», 38,2) y las que elige Jev.
3. Tocá «Nuevo caso», repetí el mismo caso y cambiá una respuesta de Jev (por ejemplo, la primera).
4. Cuando Jev corta, en la vista médico elegí uno de los 3 diagnósticos y tocá «Enviar tratamiento».

**Harness · el LLM elige — /harness**

1. Abrí /harness y elegí la viñeta «Tos con respiración rápida, 2 años».
2. Elegí el motor y el modo Manual: Mock es guionado, sin red, y muestra el flujo al instante. Panel (el LLM real) está desactivado en la demo archivada. Tocá «Empezar caso».
3. Respondé el chequeo de seguridad y después las preguntas del panel.

### Modo simulado vs. key propia (BYOK)

- **Modo simulado (sin key):** es el modo por defecto. El LLM del proyecto está apagado, así que la etapa 3 de /pipeline sigue un guion fijo y /triage usa solo reglas. El indicador dice «⚙ Modo simulado (sin key)».
- **LLM real con tu key:** en /triage o /pipeline, en «🔑 Traé tu propia key», pegá tu key y tocá «Usar mi key». El indicador pasa a «🔑 LLM real con tu key». «✕ Borrar mi key» vuelve al modo simulado.
- **Dónde conseguir una key:** Vercel AI Gateway, en https://vercel.com/dashboard → AI Gateway → API Keys; o Anthropic, en https://console.anthropic.com → API Keys (empieza con `sk-ant-`). El consumo se cobra a tu cuenta.
- **Privacidad:** la key queda solo en tu navegador (sessionStorage, se borra al cerrar la pestaña), viaja en el header `x-upa-llm-key` y el servidor no la guarda ni la escribe en logs. /harness y /ui siguen en Mock aunque pongas una key.

### Correrlo local

Requisitos: Node.js 20 o superior y pnpm 9 (`corepack enable` lo activa).

```bash
git clone https://github.com/bluedotbuild/ship-ba-bluedot.git
cd ship-ba-bluedot
pnpm install
cp apps/web/.env.example apps/web/.env.local   # opcional: completá UPA_AUDIT_SECRET
pnpm dev        # http://localhost:3000
pnpm typecheck
pnpm test
pnpm build
```

Variables de `apps/web/.env.example`:

- `UPA_AUDIT_SECRET`: secreto HMAC de los sellos de auditoría y de la firma. Poné uno propio de 32 caracteres o más. Sin él, `next start` (modo producción) usa un secreto efímero y la firma puede fallar con 409.
- `LLM_DISABLED`: el LLM del proyecto está apagado por defecto. Solo `LLM_DISABLED=0` lo reactiva con una credencial del servidor (`AI_GATEWAY_API_KEY`). La key propia del visitante funciona igual, sin esta variable.
- `API_RATE_LIMIT` y `API_RATE_WINDOW_MS`: límite de pedidos por IP en /api (por defecto 120 por minuto).

### Correr los evals

Desde `apps/web`, con `tsx`:

```bash
cd apps/web
npx tsx ../../evals/runner/graphjev.ts      # Graph y Jev, 18 casos sintéticos
npx tsx ../../evals/runner/graphjev-dx.ts   # Graph y Jev, 20 casos sintéticos dx-*
```

Los 60 casos sintéticos (simulados) están en `evals/runner/cases-synth60.ts` y el runner es `evals/runner/graphjev-synth60.ts`; como vive fuera de `apps/web`, hay que copiarlo junto con `cases-synth60.ts` y `oracle.ts` a una carpeta dentro de `apps/web` para que resuelva las dependencias. Resultados en `evals/results/synth60/`. La variante LLM de los evals necesita una key o el CLI de Claude y no se corrió en el cierre. Detalle en `evals/README.md`.

## BYOK, límites y licencia

- BYOK: ver «Modo simulado vs. key propia» en «Cómo probarlo».
- Límite de pedidos por IP en todas las rutas `/api` (120 por minuto por instancia).
- Descargo médico visible en todas las páginas: no es un dispositivo médico y no reemplaza la consulta con un profesional.
- Licencia MIT (`LICENSE`).

## Estructura

- `apps/web` — Next.js (App Router) para Vercel, Root Directory `apps/web` (dominio futuro `upa.bluedot.build`)
- `packages/contracts` — `@upa/contracts`: contrato TypeScript + Zod entre frontend y backend, con fixtures del caso Lucas (8 meses)
- `packages/triage-core` — `@upa/triage-core`: motor determinístico de triage pediátrico (circuit breaker, contrafactuales, SHA-256 canónico, replay de 200 casos). Isomórfico: corre igual en Vercel y offline en el browser
- `docs/` — documentación y material del evento
- `ui-generativa/` — `@upa/ui-generativa`: prototipo de UI generativa para el chat de triage. `apps/web` lo publica en **`/ui`** (chat) y **`/ui?galeria`** (galería), con la API en `/api/ui/*`. Ver `ui-generativa/README.md`
- `harness/` — `@upa/harness`: demo experimental de un orquestador de preguntas estilo MAI-DxO (panel de 7 roles que elige la próxima pregunta para el cuidador, con chequeo de seguridad determinístico). `apps/web` lo publica en **`/harness`**, con la API en `/api/harness/*` (AI Gateway por OIDC en Vercel; sin credencial corre con el motor Mock). Ver `harness/README.md`

## Comandos

```bash
pnpm install
pnpm typecheck   # tsc en todos los paquetes
pnpm test        # vitest (contrato + fixtures)
pnpm build       # next build
pnpm dev         # web en http://localhost:3000
```

Variables de entorno: copiá `apps/web/.env.example` a `apps/web/.env.local`.

## Contrato

Todo cambio en `packages/contracts` va por PR con OK de Fede y Miguel. Para desarrollar la UI sin backend,
importá los mocks desde `@upa/contracts/fixtures` (caso Lucas, 8 meses).

## Motor de triage (`@upa/triage-core`)

*La IA pregunta. El protocolo decide. El pediatra firma.*

| Función | Qué hace |
| --- | --- |
| `evaluateTriage(input)` | Circuit breaker en cada turno → `TriageVerdict` + `Completeness` del contrato. Entre turnos gana el dato **más reciente** (`observedAt` del servidor); en el **mismo turno**, valores distintos = conflicto que exige confirmación (nunca decide el orden ni la confianza). El modelo **nunca** apaga una alerta ya disparada. Devuelve `isTerminal` y `canProceedToDiagnosis` (único permiso para pedir diagnóstico: `ready` + `C_READY_FOR_DX` + completo + 0 conflictos). |
| `evaluateWithCounterfactuals(input)` | Además: `counterfactuals` por slot en estados `decisive` / `conditional` / `pruned` / `not_asked` («No interrogados», nunca «descartados») / `required_missing`, `decisionGraph` para el Split-Screen y `evaluationMs` (&lt; 5 ms). |
| `computeDecisionHash(payload)` | SHA-256 en TypeScript puro sobre el JSON canónico de `DecisionPayloadV2` (SHA del protocolo completo, estado, rama, hechos aceptados y pendientes, conflictos, faltantes, flippables, reglas, umbral, versión del motor): nube y local dan el mismo hash; `collecting` ≠ `confirming`. |
| `reduceTurn(state, input)` | Reducer puro de un turno: sella evidencia → merge → consolidación → breaker → contrafactuales → `DecisionPayloadV2` → `traceHash` encadenado. Lo corren igual el API server y el browser offline. |
| `verifyCaseAuditChain(turns, { protocol })` | Botón «Verificar caso»: recalcula `inputHash`, `decisionHash` y `traceHash` (génesis = 64 ceros), re-ejecuta el motor y marca el índice exacto alterado. |
| `calculatePediatricDose({ drug, weightKg, ageMonths })` | Dosis mg/kg en aritmética entera, redondeo hacia abajo, topes por toma y diarios, bloqueo por edad/peso/alergia (paracetamol 15 mg/kg; ibuprofeno 10 mg/kg desde 6 meses). Borrador sin aprobación clínica. |
| `runProtocolReplay({ thresholds })` | Replay de `PEDIATRIC_REPLAY_CASES` (200 casos sintéticos) contra el protocolo con umbrales cambiados en caliente (&lt; 150 ms). |
| `mergeRuleAndModelFacts(rules, model)` | Suma hechos del extractor por reglas y del modelo (nube o WebLLM) sin borrar nunca los de reglas; un duplicado del modelo no sube la confianza. |

El protocolo es un **borrador pendiente de validación clínica** (Dr. Pablo Alfaro). `src/` se chequea sin tipos de Node ni del DOM para garantizar que corre en el browser.
