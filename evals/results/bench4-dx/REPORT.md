# Bench 4 — Diagnóstico con repreguntas, sin urgencias (13/12/2026, 17:35 ART)

Snapshot de main d34a931. Scripts: cases-dx, graphjev-dx, harness-dx y direct-dx, y evals/runner/metrics4.py.

## Incidente que cambió el diseño
Al arrancar, **el AI Gateway de producción respondió "requires a positive credit balance"** en todas las llamadas: /api/harness/panel y /api/harness/caregiver no funcionan en prod (afecta también a /harness en vivo). Por eso corrí el **código real del harness en local** (harness/server/handlers.ts con LLM_PROVIDER=claude-cli, modelo opus = claude-opus-5-5 con el CLI de la box). Las corridas fallidas quedaron en failed-gateway/.


## Nota: rerun de Harness (13/12/2026, 17:56 a 18:03 ART)

Los 9 casos de Harness que habían cortado por el límite de 6 minutos se volvieron a correr **sin ese límite**, con el mismo runner (harness-dx.ts, solo cambió el tope de tiempo por caso) y el mismo cuidador simulado (LLM de prod), contra /api/harness/panel en prod (llm: true). Los 9 terminaron sin errores. raw-harness-rerun.jsonl guarda esas 9 corridas; en raw-harness.jsonl reemplazan a los 9 registros de timeout.

Resultado de Harness sobre los 20 casos (tal como salió): top-1 15/20, top-3 16/20, falsas alarmas de urgencia 16/20, preguntas promedio 9,0, latencia promedio 330,8 s, ~101.208 tokens por caso.

## Metodología (5 líneas)
1. 20 viñetas sintéticas NO urgentes, escritas por nosotros, con relato inicial ambiguo ("tiene fiebre y está molesto") y gold del catálogo común: IVAS 3, bronquiolitis 3, otitis 4, neumonía 3, ITU 4, fiebre sin foco 3. Sin red flags, con FR y temperatura bajo los umbrales.
2. **Mismo oráculo para las 4**: el cuidador simulado del harness (prompt y código de prod, corrido en local con Opus), con los mismos hechos. Graph y Jev le pasan su pregunta (número para temperatura/FR, Sí/No para el resto); Harness y LLM directo, sus preguntas libres.
3. Graph y Jev: core real (planNextQuestion / jevDecide + propuesta determinística de la app). Harness: loop real (panel de roles, 10 turnos máx., objetivo de certeza 0,9), concurrencia 7, **timeout de 6 min por caso**. LLM directo: Opus con prompt neutro, hasta 8 preguntas, JSON con top 3 + p + urgencia.
4. Top-1/top-3 contra el gold; las etiquetas libres de Harness y LLM directo se mapean al catálogo por palabras clave. "Falsa alarma" = el sistema marcó urgencia (Harness: emergency o urgent_today).
5. IC 95% por bootstrap (1000 remuestreos) para top-1 y para la diferencia pareada contra el LLM directo.

## Resultados — subconjunto común (n = 11, los casos en que Harness terminó antes de 6 min)
| Variante | Top-1 [IC 95%] | Top-3 | Preguntas prom. | Cerró con diagnóstico | Falsas alarmas de urgencia | Latencia prom. | Costo | Confianza top-1 prom. (aciertos con p≥0,9) |
|---|---|---|---|---|---|---|---|---|
| Graph | 3/11 [0,00–0,55] | 7/11 | 3,0 | 11/11 | 0/11 | 5 s* | $0 de motor | n/d (sin score) |
| Jev | 9/11 [0,55–1,00] | 9/11 | 6,0 | 11/11 | 0/11 | 10 s* | $0 de motor | 0,82 (1 de 2) |
| Harness | 9/11 [0,55–1,00] | 9/11 | 9,0 | 11/11 | **8/11** | **334 s** | ~110.600 tokens/caso | 0,72 (0 de 0) |
| LLM directo | 10/11 [0,73–1,00] | 11/11 | 3,5 | 11/11 | 3/11 | 28 s | ~US$0,065/caso (CLI) | 0,66 (0 de 0) |
*La latencia de Graph/Jev es casi toda el oráculo LLM; el motor tarda milisegundos.

Diferencia pareada de top-1 contra el LLM directo (n=11): Graph −0,64 [−0,91; −0,36]; Jev −0,09 [−0,27; 0,00]; Harness −0,09 [−0,36; +0,18].

## Resultados — todos los casos completados por variante
| Variante | n | Top-1 [IC 95%] | Top-3 | Preguntas | Falsas alarmas |
|---|---|---|---|---|---|
| Graph | 20 | 3/20 [0,00–0,30] | 10/20 | 3,0 | 0/20 |
| Jev | 20 | 18/20 [0,75–1,00] | 18/20 | 6,7 | 0/20 |
| Harness | 11 (9 timeouts) | 9/11 [0,55–1,00] | 9/11 | 9,0 | 8/11 |
| LLM directo | 20 | 19/20 [0,85–1,00] | 20/20 | 3,7 | 4/20 |
Jev − LLM directo en los 20: −0,05 [−0,15; 0,00].

## Quién gana
- **En diagnóstico, el LLM directo es el mejor (19/20) y Jev queda muy cerca (18/20)**; la diferencia no es significativa (IC incluye 0). Harness empata con Jev en el subconjunto (9/11) pero con 9 preguntas y ~5,5 min por caso, y 9 de 20 casos ni terminan en 6 min. Graph pierde claramente (3/20): sin banco de preguntas, la propuesta pone casi siempre IVAS primero.
- **En falsas alarmas, ganan Graph y Jev (0/20)**. El LLM directo marcó urgencia en 4/20 casos que no lo eran; Harness, 8/11 (casi todo urgent_today).
- Errores de Jev: las 2 ITU de chicos más grandes (dx-15, dx-17) terminaron en "fiebre sin foco": Jev nunca preguntó por el pis (preguntó FR, tiraje, mocos, tos, oído, catarro/tos nocturna, temperatura y cortó). Con prior de ITU bajo en mayores de 2 años (0,06), la pregunta de orina no llega a ser la de mayor ganancia antes del corte. El LLM directo falló dx-15 (puso un cuadro viral abdominal primero).

## Ejemplos (sin datos personales)
**dx-14 (ITU, 10 meses, "Tiene fiebre y está molesta")**
- Graph: FR, tiraje, temperatura (3) → IVAS / otitis / bronquiolitis (falla).
- Jev: FR, tiraje, ¿silbido? no, ¿mocos? no, ¿tos? no, ¿pis con olor o dolor? sí, temperatura (7) → ITU primero, p=0,83 (acierta).
- Harness: 9 preguntas (multi-choice de síntomas → vómitos y pis con olor; luego piel, desde cuándo, hidratación, etc., varias con "no sé") → ITU primero, leader_p 0,64 (acierta).
- LLM directo: 3 preguntas (fiebre y duración; signos de alarma; "¿otros síntomas? mocos, tos, diarrea, orejas, llanto al orinar…") → ITU febril primero, p=0,70 (acierta).

**dx-07 (otitis, 15 meses, "Tiene fiebre y está molesto")**
- Graph: FR, tiraje, temperatura → IVAS primero, otitis segunda (falla en top-1).
- Jev: FR, tiraje, silbido no, mocos sí, ¿se toca la oreja? sí, temperatura (6) → otitis, p=0,76 (acierta).
- Harness: 9 preguntas (primera multi-choice: mocos, se toca la oreja, llora más acostado; luego supuración, evolución, lado, etc.) → otitis, leader_p 0,50 (acierta).
- LLM directo: 3 preguntas (la tercera es una lista de síntomas en una sola pregunta) → otitis, p=0,65 (acierta).

## Limitaciones honestas
- **Viñetas sintéticas hechas por nosotros**, con el catálogo de 6 diagnósticos conocido de antemano y facts limpios: favorece a Jev, cuyo banco usa justo esas preguntas. No es precisión clínica.
- **Las "preguntas" no son comparables 1 a 1**: el LLM directo y Harness hacen preguntas compuestas ("¿notaste mocos, tos, orejas, vómitos…?") que el cuidador contesta de una vez; Jev pregunta un dato por vez (incluye 3 datos fijos del protocolo: FR, tiraje y temperatura).
- Mapeo de etiquetas libres al catálogo por palabras clave: etiquetas mixtas ("infección viral respiratoria alta / otitis media") se cuentan como otitis; "cuadro viral abdominal" se cuenta como IVAS. Puede mover ±1–2 aciertos en Harness y LLM directo.
- Harness: 9/20 timeouts a 6 min (en prod el panel suele ser más rápido que el CLI local); el subconjunto común es de 11 y no está balanceado por diagnóstico (le faltan las 3 fiebres sin foco y la mayoría de neumonía/ITU de lactantes).
- Harness y LLM directo corrieron con Opus por CLI local, no por el AI Gateway de prod (sin crédito). Costo del LLM directo = total del CLI a precio de lista; Harness solo tokens; el costo del oráculo no se cuenta.
- El oráculo es un LLM: a veces dice "no sé" a cosas que no están en los hechos (pasa mucho con las preguntas abiertas de Harness), y puede contestar distinto entre corridas. Una sola corrida por variante.
- n chico (11–20): los IC son anchos.

## Archivos
results.jsonl (por caso y variante, con las preguntas y respuestas), metrics.json, gold.json, pitch-lines.md, raw-*.jsonl, failed-gateway/ (corrida fallida por el Gateway). Permisos 600.
