# Upa Harness · ship-ba-bluedot

Monorepo de Blue Dot Build para **Ship BA 2026**.

## BYOK · traé tu propia key

La demo archivada corre con el LLM del proyecto apagado (modo simulado). Si querés ver el LLM real, en `/triage` y en `/pipeline` hay un campo «🔑 Traé tu propia key»: pegá una key de **Vercel AI Gateway** o de **Anthropic** (empieza con `sk-ant-`).

- La key queda solo en tu navegador (`sessionStorage`; se borra al cerrar la pestaña). Nunca va en la URL ni en el cuerpo del pedido.
- Viaja en el header `x-upa-llm-key` de cada pedido a `/api` de este sitio. El servidor la usa solo durante ese pedido, **no la guarda ni la escribe en logs** (se oculta de errores y logs) y solo la manda al proveedor elegido (AI Gateway o Anthropic).
- Sin key: modo simulado. El indicador muestra con ícono y texto el modo: «⚙ Modo simulado (sin key)» o «🔑 LLM real con tu key».
- Con tu key, `/triage` usa el LLM para extraer datos del relato y ordenar el diagnóstico, y la etapa 3 de `/pipeline` hace preguntas con el LLM. `/harness` y `/ui` siguen en Mock.

Otras protecciones: límite de pedidos por IP en todas las rutas `/api` (120 por minuto por instancia; `API_RATE_LIMIT` y `API_RATE_WINDOW_MS`), descargo médico visible en todas las páginas y licencia MIT (`LICENSE`).

## Cómo probarlo

Demo con casos sintéticos en https://shipba.bluedot.build. No es un dispositivo médico y no reemplaza la consulta con un profesional.

- 🔑 BYOK: en /triage y /pipeline podés pegar tu propia key de AI Gateway o Anthropic para usar el LLM real. Sin key, modo simulado. Detalle en «BYOK · traé tu propia key».

### Graph · preguntas fijas — [/graph](https://shipba.bluedot.build/graph)

1. Abrí /graph. Ya está cargado el caso «Tos con respiración rápida, 2 años (mismo caso que Harness)». Tocá «Enviar relato».
2. Respondé: frecuencia respiratoria 32 (escribila y tocá «Enviar»), tiraje «No», temperatura 38,2.
3. Urgencia: en «Caso» elegí «Bebé 2m fiebre neonatal» y tocá «Enviar relato».

- Qué mirar: Las preguntas son siempre las mismas y en el mismo orden: las fija el árbol del protocolo. El grafo poda ramas con cada respuesta y el veto de urgencia no consulta a ningún modelo.
- Resultado esperado: En el caso compartido aparece «✓ Triage completo · Listo para diagnóstico y firma». En el neonatal se dispara la urgencia en el primer turno (fiebre en menor de 3 meses) y el caso se cierra.

### Jev · ganancia de información — [/jev](https://shipba.bluedot.build/jev)

1. Abrí /jev, elegí «★ Tos con respiración rápida, 2 años», tocá «Empezar consulta» y después «Enviar consulta» (el relato viene precargado).
2. Respondé las preguntas de seguridad (32, «No», 38,2) y las que elige Jev.
3. Tocá «Nuevo caso», repetí el mismo caso y cambiá una respuesta de Jev (por ejemplo, la primera).
4. Cuando Jev corta, en la vista médico elegí uno de los 3 diagnósticos y tocá «Enviar tratamiento».

- Qué mirar: En «Jev en vivo»: la pregunta elegida (★) con los bits de información que aporta, las que descarta (✂) y el % de cada diagnóstico que sube (▲) o baja (▼) con cada respuesta.
- Resultado esperado: La siguiente pregunta cambia según lo que respondés. Al cortar ves el top 3 con %, el tratamiento y la firma sellada; del lado de la familia aparece «Pablo te envió el plan». El caso neonatal también dispara la urgencia.

### Harness · el LLM elige — [/harness](https://shipba.bluedot.build/harness)

1. Abrí /harness y elegí la viñeta «Tos con respiración rápida, 2 años».
2. Elegí el motor y el modo Manual: Panel usa el LLM real y tarda unos 2–3 minutos por caso; Mock es guionado, sin red, y muestra el flujo al instante. Tocá «Empezar caso».
3. Respondé el chequeo de seguridad y después las preguntas del panel.

- Qué mirar: El chequeo inicial de seguridad no consulta al modelo. Después, a la derecha, qué pensó cada rol del panel en cada turno y cómo evoluciona el diferencial.
- Resultado esperado: Con Panel, preguntas propuestas por el LLM turno a turno; con Mock, el mismo flujo con un guion fijo. En los dos, al final, un resumen para el clínico.

Extra: `/api/health` devuelve JSON con `"ok": true`. Código: https://github.com/bluedotbuild/ship-ba-bluedot · índice para agentes: /llms.txt

Guía para agentes: [AGENTS.md](AGENTS.md) · índice en https://shipba.bluedot.build/llms.txt

## Pipeline conectado · [/pipeline](https://shipba.bluedot.build/pipeline)

Las tres técnicas del pitch, conectadas en un solo flujo (como se presentó en Ship BA 2026):

1. **Graph**: el protocolo determinístico del médico hace sus preguntas y aplica el veto de urgencias por reglas.
2. **Jev**: cuando al protocolo no le quedan preguntas, elige la siguiente por inferencia bayesiana (ganancia de información) hasta que la ganancia baja del umbral o se alcanza la confianza objetivo.
3. **LLM**: recién ahí hace preguntas nuevas (hasta 3) y da el diagnóstico. En la demo archivada el LLM está desactivado, así que esta etapa corre en **modo simulado** (determinístico, sin red) y la pantalla lo dice.

Invariantes: el veto de urgencias se revisa en cada turno de cualquier etapa y ninguna etapa lo puede anular; todos los turnos van a la misma cadena SHA-256 y el identificador de cada turno dice qué etapa lo preguntó (`p06-jev-…`); al final, el médico firma con el mismo HMAC de /jev y /triage (`/api/diagnose` + `/api/sign`).

Cómo probarlo: abrí `/pipeline`, elegí un caso simulado, tocá «Empezar pipeline» y «Enviar relato». Respondé frecuencia respiratoria 32, tiraje «Sin tiraje» y temperatura 38,2; seguí con las preguntas de Jev y las del LLM. Al final elegí un diagnóstico y firmá. Para ver el veto, elegí «Recién nacido · 21 días», o en la etapa LLM respondé «sí, y tuvo convulsiones».

Código: `apps/web/src/lib/pipeline/` (servidor y etapa LLM), `apps/web/src/app/api/pipeline/run`, `apps/web/src/components/pipeline/PipelineDemo.tsx`. Las preguntas de Jev se pintan con la UI generativa de Fede (`@upa/ui-generativa`, `SpecView`), igual que en /jev. No se tocó la lógica de `harness/`.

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
