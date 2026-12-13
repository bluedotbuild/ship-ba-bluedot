# ship-ba-bluedot

Monorepo de Blue Dot Build para **Ship BA 2026**.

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
