# Evals · Graph vs Jev vs Harness vs LLM directo

Benchmark de triage pediátrico (bench3, 13/12/2026). Resultados indicativos: n chico y casos sintéticos, sin significancia estadística.

## Qué hay

- `runner/`: código del runner (TypeScript + `roc.py`). `cases.ts` trae solo los 18 casos sintéticos (`syn-*`).
- `results/`: `metrics.json` (agregados), `common11.json` (11 casos en común a las 4 variantes), `REPORT.md`, `roc.png` + `roc-metrics.json`, `results.jsonl` y `raw-*.jsonl` (solo casos sintéticos, completos).
- Los casos reales del benchmark no están en el repo: se retiraron, junto con su historial, por ser datos de salud (Ley 25.326). Solo quedan agregados en `results/metrics.json` y `results/roc-metrics.json`.

## Cómo correrlo

Desde la raíz del monorepo (`pnpm install`), con `tsx`:

```bash
npx tsx evals/runner/graphjev.ts     # Graph y Jev: core real (triage-core), sin red
npx tsx evals/runner/harness-run.ts  # Harness: loop real contra /api/harness/panel (LLM, ~3-5 min por caso)
npx tsx evals/runner/direct-run.ts   # LLM directo: claude vía CLI local (prompt neutro, tope 8 preguntas)
npx tsx evals/runner/metrics.ts      # results.jsonl + metrics.json
python3 evals/runner/roc.py          # roc.png + roc-metrics.json (requiere numpy y matplotlib)
```

Los scripts escriben en `evals/results/`. Puede que necesites ajustar imports al layout del monorepo.

## Oráculo de cada variante

- **Graph y Jev**: oráculo determinístico que contesta desde los hechos del caso («no sé» si el dato no está).
- **Harness y LLM directo**: hacen preguntas libres, así que responde un cuidador simulado (LLM de prod, `/api/harness/caregiver`) con los mismos hechos redactados como «sabe / no sabe».

## Limitaciones honestas

- n muy chico (11 casos en común, 3 no urgentes): nada es estadísticamente significativo.
- Los casos sintéticos son nuestros, con datos completos y el catálogo cerrado de 6 diagnósticos: favorecen a Graph y Jev.
- El padre simulado no es el mismo mecanismo en todas las variantes (determinístico vs LLM).
- Las etiquetas libres de Harness y del LLM directo se mapean al catálogo por palabras clave (heurístico).
- Harness corrió 11 de 18 sintéticos y ningún caso real.
- Graph/Jev: la latencia es solo cómputo local (sin red ni /api/diagnose).
