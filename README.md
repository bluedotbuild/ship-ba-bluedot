# ship-ba-bluedot

Monorepo de Blue Dot Build para **Ship BA 2026**.

## Estructura

- `apps/web` — Next.js (App Router) para Vercel, Root Directory `apps/web` (dominio futuro `upa.bluedot.build`)
- `packages/contracts` — `@upa/contracts`: contrato TypeScript + Zod entre frontend y backend, con fixtures del caso Lucas (8 meses)
- `packages/triage-core` — `@upa/triage-core`: motor determinístico de triage pediátrico (circuit breaker, contrafactuales, SHA-256 canónico, replay de 200 casos). Isomórfico: corre igual en Vercel y offline en el browser
- `docs/` — documentación y material del evento
- `ui-generativa/` — prototipo de UI generativa para el chat de triage (proyecto npm independiente, **fuera del workspace de pnpm**; se integra después con `@upa/contracts` y `@upa/triage-core`). Ver `ui-generativa/README.md`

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
| `evaluateTriage(input)` | Circuit breaker en cada turno → `TriageVerdict` + `Completeness` del contrato. Para cada slot gana el dato **más reciente** (empate → mayor confianza). |
| `evaluateWithCounterfactuals(input)` | Además: `flippableSlots` (qué dato faltante todavía puede escalar a `B_URGENT` y por qué regla), `prunedSlots` con razón, `decisionGraph` para el Split-Screen y `evaluationMs` (&lt; 5 ms). |
| `computeDecisionHash(...)` | SHA-256 en TypeScript puro sobre JSON canónico de `{ protocolVersion, normalizedFacts, branch, triggeredRuleIds, isComplete }`: nube y local dan el mismo hash. |
| `runProtocolReplay({ thresholds })` | Replay de `PEDIATRIC_REPLAY_CASES` (200 casos sintéticos) contra el protocolo con umbrales cambiados en caliente (&lt; 150 ms). |
| `mergeRuleAndModelFacts(rules, model)` | Suma hechos del extractor por reglas y del modelo (nube o WebLLM) sin borrar nunca los de reglas. |

El protocolo es un **borrador pendiente de validación clínica** (Dr. Pablo Alfaro). `src/` se chequea sin tipos de Node ni del DOM para garantizar que corre en el browser.
