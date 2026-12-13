# ship-ba-bluedot

Monorepo de Blue Dot Build para **Ship BA 2026**.

## Cómo probarlo

Demo con casos sintéticos en https://shipba.bluedot.build. No reemplaza la consulta con un profesional.

1. Abrí /graph. El caso «Tos con respiración rápida, 2 años (mismo caso que Harness)» ya está elegido. Tocá «Enviar relato».
   Resultado esperado: El grafo marca lo que entendió del relato y pide la frecuencia respiratoria.
2. En /graph respondé: frecuencia respiratoria 32 (escribila y «Enviar»), tiraje «No», temperatura 38,2.
   Resultado esperado: Las ramas se podan en vivo y aparece «✓ Triage completo · Listo para diagnóstico y firma». Siempre las mismas preguntas, en el mismo orden.
3. Abrí /jev, elegí «★ Tos con respiración rápida, 2 años», tocá «Empezar consulta» y después «Enviar consulta» (el relato viene precargado).
   Resultado esperado: A la derecha, «Jev en vivo» muestra el % de cada diagnóstico y la pregunta que eligió (★) con cuántos bits aporta.
4. Respondé las preguntas de seguridad (32, «No», 38,2) y las de Jev. Después tocá «Nuevo caso» y repetí el mismo caso respondiendo distinto (por ejemplo, silbido en el pecho «Sí» en vez de «No»).
   Resultado esperado: La siguiente pregunta cambia según la respuesta y los % se recalculan con ▲/▼.
5. Cuando Jev corta, pasá a la vista médico: elegí uno de los 3 diagnósticos y tocá «Enviar tratamiento».
   Resultado esperado: Top 3 con %, tratamiento y firma sellada; a la izquierda la familia ve «Pablo te envió el plan».
6. Abrí /harness, elegí la viñeta «Tos con respiración rápida, 2 años», motor Panel y modo Manual, y respondé.
   Resultado esperado: Primero el chequeo de seguridad; después el LLM propone cada pregunta y a la derecha se ve qué pensó cada rol y cómo evoluciona el diferencial.
7. Urgencia: en /graph y en /jev elegí «Bebé 2m fiebre neonatal» y enviá el relato precargado.
   Resultado esperado: Veto de urgencia en el primer turno (fiebre en menor de 3 meses): el caso se cierra y no sigue preguntando.
8. Abrí /api/health.
   Resultado esperado: JSON con "ok": true y la versión del contrato.
9. Código y guía para agentes: github.com/bluedotbuild/ship-ba-bluedot (AGENTS.md) y /llms.txt.
   Resultado esperado: Variantes, rutas, API y stack explicados en texto plano.

Guía para agentes: [AGENTS.md](AGENTS.md) · índice en https://shipba.bluedot.build/llms.txt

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
