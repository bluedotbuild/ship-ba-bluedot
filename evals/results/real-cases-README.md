# Casos reales · datos estructurados desidentificados

`real-cases-anon.jsonl` (y `.csv`) tiene los 39 casos reales del benchmark como **datos estructurados desidentificados**:

- `case_id`: identificador aleatorio (`real-01`…`real-39`), asignado en orden mezclado. No se guarda ni se puede derivar la correspondencia con el caso original.
- `edad_franja`: <1m / 1-3m / 3-12m / 1-3a / >3a.
- `gold_urgente` y `gold_categoria` (id del catálogo de 6 diagnósticos o `fuera_de_catalogo`).
- Por variante (graph, jev; direct en los 17 que corrió; Harness no corrió casos reales): `urgencia_detectada`, `falsa_alarma`, `top1_ok`, `top3_ok` (null si el gold está fuera del catálogo), `n_preguntas`, `disposicion`.

**No hay texto libre**: ni relatos, ni respuestas, ni transcripciones, ni salidas del LLM; tampoco nombres, fechas, lugares, ids originales ni signos vitales. Son datos de salud (Ley 25.326 de Protección de Datos Personales): publicamos solo lo necesario para verificar los agregados.

Agregados recalculados desde este archivo (coinciden con `metrics.json`):

| Variante | n | Urgencias | Falsas alarmas | Top-1 (13 del catálogo) | Top-3 |
|---|---|---|---|---|---|
| Graph | 39 | 0/5 | 3/34 | 0/13 | 0/13 |
| Jev | 39 | 0/5 | 3/34 | 0/13 | 0/13 |
| LLM directo | 17 | 4/5 | 0/12 | 10/13 | 10/13 |
