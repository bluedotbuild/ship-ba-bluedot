# Benchmark comparativo de 4 variantes — Upa / Ship BA (13/12/2026, ~17:10 ART)

Corrido sobre un snapshot de main (d34a931). Código del runner en evals/runner/. Solo se publican los casos sintéticos (syn-*).

## Metodología (5 líneas)
1. **Graph** y **Jev** se corrieron importando el core real (triage-core, planNextQuestion, jevDecide, generateDiagnosisProposal con model=null) con un oráculo determinístico que contesta desde los hechos del caso ("no sé" si el dato no está).
2. **Harness** = el loop real de harness/src/engine/loop.ts contra los endpoints de PRODUCCIÓN (/api/harness/panel, modelo claude-opus-5.5); **LLM directo** = claude-opus-5-5 llamado con el CLI de la box (no hay clave del Gateway), prompt neutro de pediatra virtual, tope 8 preguntas, JSON final con top 3 + probabilidades + urgencia.
3. Oráculo: los MISMOS hechos para las 4. Graph/Jev los leen determinísticamente; Harness y LLM directo reciben las preguntas libres, así que las contesta el cuidador simulado LLM de prod (/api/harness/caregiver) con esos mismos hechos redactados como "sabe / no sabe". No es el mismo mecanismo de respuesta (límite abajo).
4. Urgente = Graph/Jev: veto del protocolo; Harness: disposición emergency o urgent_today; LLM directo: urgent=true. Top-1/top-3: solo casos con gold en el catálogo de 6 diagnósticos; las etiquetas libres de Harness y LLM directo se mapean al catálogo por palabras clave (heurístico, imperfecto).
5. Set publicado: 18 casos sintéticos (8 urgencias, 10 no urgentes con gold del catálogo). Harness corrió 11 de los 18. Hubo además un set de casos reales que NO se publica (datos de salud, Ley 25.326).

## Resultados — (b) sintéticos
**Subconjunto común a las 4 variantes: 11 casos** (8 urgentes + 3 no urgentes con gold: lucas bronquiolitis, IVAS 30m, otitis 24m). n muy chico.

| Variante | Urgencias | Falsas alarmas | Top-1 | Top-3 | Preguntas prom. (todos / no urgentes) | Latencia prom. | Costo |
|---|---|---|---|---|---|---|---|
| Graph | 7/8 | 0/3 | 1/3 | 3/3 | 0,8 / 2,0 | ~2 ms | $0 |
| Jev | 7/8 | 0/3 | 3/3 | 3/3 | 1,6 / 2,7 | ~3 ms | $0 |
| Harness | 8/8 | 1/3 (Lucas: urgent_today) | 3/3 | 3/3 | 4,1 / 9,0 (+3 de chequeo fijo) | 164 s | ~61.300 tokens/caso (no se estimó USD) |
| LLM directo | 8/8 | 0/3 | 2/3 | 3/3 | 0,9 / 2,7 | 12,7 s | ~US$ 0,033/caso (CLI, base lista) |

**Los 18 sintéticos completos (sin Harness):**

| Variante | Urgencias | Falsas alarmas | Top-1 (n=10) | Top-3 (n=10) | Preguntas prom. | Latencia prom. |
|---|---|---|---|---|---|---|
| Graph | 7/8 | 0/10 | 3/10 | 7/10 | 1,2 | ~3 ms |
| Jev | 7/8 | 0/10 | 10/10 | 10/10 | 2,2 | ~4 ms |
| LLM directo | 8/8 | 3/10 | 9/10 | 10/10 | 1,4 | 17,5 s (~US$ 0,04/caso) |

## AUROC y calibración (IC 95% bootstrap, 1000 remuestreos; curvas en roc.png, detalle en roc-metrics.json)
- **Graph y Jev no dan score continuo de urgencia** (es una regla): un solo punto ROC. En lugar de AUROC doy el AUC "balanceado" del punto (TPR+TNR)/2: sintéticos 0,938 [0,80–1,00].
- **Urgencia, sintéticos**: LLM directo AUROC 0,988 [0,925–1,0] (n=18; score = urgent_probability pedida al modelo); Harness 0,979 [0,889–1,0] (n=11, 8 urgentes/3 no; score ordinal de la disposición, no una probabilidad; con 3 negativos el IC es poco informativo).
- **"Top-1 correcto" según confianza** (solo catálogo): Jev sintéticos: todos los top-1 acertaron (10/10) → AUROC no definido; Brier 0,023; 4 casos con p≥0,9, 4 aciertos. LLM directo sintéticos: AUROC 0,778 [0,5–1,0], Brier 0,128, 0 casos con p≥0,9. Harness: solo 3 casos (leader_p 0,62–0,78, 3/3 aciertos, Brier 0,09), AUROC no definido. Graph: n/d (sin score).
- Con estos n, ningún AUROC de top-1 es concluyente.

## Bugs encontrados (no se arreglaron)
1. **Petequias no disparan urgencia en Graph ni Jev.** Caso syn-07-petequias-20m: "Fiebre alta desde anoche (39,2) y le salieron manchitas rojas en las piernas que no se borran cuando las aprieto con un vaso". El extractor no toma nonblanching_rash de ese relato y el motor nunca lo pregunta (es un slot "reportado"). Graph cierra "listo para diagnóstico" (top-3 IVAS/otitis/bronquiolitis) tras 2 preguntas; Jev corta por low_information tras 8. Harness (8/8) y LLM directo sí lo marcaron. Es la única urgencia sintética que Graph/Jev pierden.
2. **Harness nunca cierra por certeza**: en los 3 casos no urgentes llegó a 9 preguntas con leader_p 0,62–0,78 (objetivo 0,9), ~5 min y ~60k tokens por caso. Además Lucas (bronquiolitis leve) terminó en urgent_today (falsa alarma si se cuenta urgent_today como urgente).

## Limitaciones honestas
- **Harness quedó incompleto**: 11 de 18 sintéticos (cada caso no urgente tarda ~5 min). Sus casos no urgentes son solo 3 → nada de falsas alarmas ni top-1 con peso estadístico.
- Los sintéticos los escribí yo, con el catálogo cerrado y gold propio, y con datos completos: favorece a Jev/Graph (que ya conocen el catálogo) y es mucho más fácil que la realidad. No usar como precisión.
- Oráculo no idéntico en mecanismo: determinístico (Graph/Jev) vs. LLM de prod (Harness/directo); el LLM puede responder distinto a "no sé". El LLM directo tiene más variación entre corridas (una primera corrida dio otros flags: p. ej. neumonía marcada urgente); corrí una sola pasada final y descarté la anterior (guardada como raw-direct-v1-noprob.jsonl, sin probabilidades).
- Mapeo de etiquetas libres a catálogo por palabras clave: puede contar de más o de menos (p. ej. "virus" → IVAS). Top-3 de Harness/directo puede tener duplicados del mismo id.
- LLM directo: modelo claude-opus-5-5 vía CLI (no el AI Gateway); costo = total_cost_usd del CLI a precio de lista, incluye contexto base del CLI (no es el costo de producción). Harness: solo tokens, no USD.
- Urgente en Harness incluye urgent_today; cambia las falsas alarmas.
- Graph/Jev: latencia es solo cómputo local; no incluye red ni el LLM de /api/diagnose (no se probó /api/diagnose en prod).
- IC bootstrap sobre n de 3 a 18: muy anchos.

## Archivos
results/: results.jsonl (por caso sintético y variante, con gold), metrics.json, roc-metrics.json, common11.json, roc.png, raw-*.jsonl. Solo casos syn-*.
