# ship-ba-bluedot

Monorepo de Blue Dot Build para **Ship BA 2026**.

## Estructura

- `apps/web` — Next.js (App Router) para Vercel, Root Directory `apps/web` (dominio futuro `upa.bluedot.build`)
- `packages/contracts` — `@upa/contracts`: contrato TypeScript + Zod entre frontend y backend, con fixtures del caso Lucas (8 meses)
- `docs/` — documentación y material del evento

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
