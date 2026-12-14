# Evals ampliados · 60 casos sintéticos (simulados)

Todos los casos son **sintéticos (simulados)**, inventados para el benchmark. No son pacientes reales.

- 18 `syn-*` (bench3) + 20 `dx-*` (bench4, relatos ambiguos) + 22 `sim-*` nuevos = 60.
- Corren Graph y Jev con el core real y el oráculo determinístico de `evals/runner/oracle.ts`.
- La variante LLM no se corrió: no hay key local del AI Gateway ni de Anthropic. Para correrla haría falta una key y el runner `direct-run.ts` adaptado a este set.
- La landing no se modificó (sigue mostrando los números de bench3/bench4).

Correr: copiar `graphjev-synth60.ts`, `cases-synth60.ts` y `oracle.ts` a `apps/web/.evaltmp/` (para resolver `@upa/*` y `@/`), el runner importa `./cases-synth60.ts` y `./oracle.ts`; ejecutar con `tsx` desde `apps/web`.

Archivos: `cases.json` (ids y gold), `raw-graphjev.jsonl` (una fila por caso y variante), `metrics.json`.
