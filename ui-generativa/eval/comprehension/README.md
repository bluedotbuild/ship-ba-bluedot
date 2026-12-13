# Test de comprensión de pictogramas (esqueleto)

Objetivo: verificar que cada pictograma del banco se entiende sin texto antes de usarlo con personas reales.

**Criterio:** ≥ 66,7% de interpretación correcta por pictograma (criterio de ISO 9186-1).

## Protocolo sugerido (a completar con el equipo de investigación)

1. Participantes: cuidadores del perfil objetivo (baja alfabetización), reclutados con consentimiento informado. Sin datos personales en los archivos: código anónimo `P01`, `P02`, …
2. Mostrar un pictograma por vez, **sin texto**, y preguntar: "¿Qué te parece que quiere decir este dibujo?"
3. Anotar la respuesta textual en `response_text`.
4. Dos evaluadores codifican `correct` (1/0) de forma independiente contra el concepto del manifiesto. Las diferencias se resuelven por consenso.
5. Correr `npm run comprehension -- score eval/comprehension/<archivo>.csv`.
6. Un pictograma que no pasa se rediseña y se vuelve a testear. Mientras tanto no se usa en preguntas `critical`.

## Archivos

- `npm run comprehension -- template` genera `responses.template.csv` con una fila por pictograma.
- `example.csv` tiene **datos inventados de ejemplo** para probar el script. No son resultados.

> Los pictogramas actuales son los definitivos (Health Icons, CC0). Este test los valida antes de un piloto.
