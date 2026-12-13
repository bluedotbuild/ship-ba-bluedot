# AGENTS.md · Upa · Ship BA 2026

Guía para agentes que trabajan con este repo o con https://shipba.bluedot.build. La misma información se sirve en /llms.txt.

> Traé tu LLM. Upa pone el protocolo, la urgencia y la firma. El harness clínico para healthtechs: tres formas de elegir las preguntas de un triage pediátrico sobre el mismo protocolo, con veto de urgencias determinístico y firma del pediatra. Demo con casos sintéticos: no es consejo médico ni reemplaza la consulta con un profesional.

## Variantes (tres formas de elegir las preguntas)

- [Graph](https://shipba.bluedot.build/graph): árbol de decisión fijo del protocolo pediátrico. Mismas preguntas en el mismo orden; reglas determinísticas de urgencia (@upa/triage-core) que cortan el caso. Se ve el árbol como grafo (SVG o React Flow) y la poda en vivo.
- [Jev](https://shipba.bluedot.build/jev): política determinística (jev-policy-v1). En cada turno elige la pregunta del banco con mayor ganancia de información esperada (bits) usando P(respuesta | diagnóstico) y priors por edad; actualiza la posterior bayesiana. Las reglas de urgencia siempre fuerzan "urgente" (Jev puede escalar, nunca bajar). Corta por urgencia, ganancia < 0,1 bits, top ≥ 85 % o tope de 8 preguntas; recién ahí el LLM (Vercel AI Gateway) arma el top 3 de diferenciales con plan. Pantalla dividida familia / médico. Hash de decisión (jevHash) con paridad navegador/servidor.
- [Harness](https://shipba.bluedot.build/harness): entrega final. Chequeo inicial determinístico de seguridad (aspecto general, trabajo respiratorio, color) que declara emergencia sin consultar al modelo; después un LLM actúa como panel de cinco roles (hipótesis, selector de preguntas, abogado del diablo, carga para el cuidador, checklist) y propone la próxima pregunta en cada turno; un validador revisa cada pregunta y hay reglas de corte y un resumen para el clínico.

## Rutas

- [/](https://shipba.bluedot.build/): índice entregable con las tres variantes y el benchmark.
- [/graph](https://shipba.bluedot.build/graph): variante Graph.
- [/jev](https://shipba.bluedot.build/jev): variante Jev.
- [/harness](https://shipba.bluedot.build/harness): variante Harness.
- [/status](https://shipba.bluedot.build/status): estado del sistema (contrato, protocolo y hash del motor).
- /demo redirige a /. /triage es la demo original completa (guiada, consulta + grafo, auditoría, replay de 200 casos).

## API (JSON)

- POST /api/consult: caso base + texto libre del cuidador → turno del motor de triage (hechos verificados, estado, próxima pregunta o urgencia) con sello HMAC y cadena de auditoría.
- POST /api/diagnose: hechos verificados + respuestas del banco de Jev → propuesta con top 3 de diferenciales y plan, diagnósticos "a descartar" y evidencia de Jev (proposalHash). Si el LLM falla o tarda, cae a un ranking determinístico y lo avisa.
- POST /api/sign: selección del médico (diagnóstico y tratamiento) sobre una propuesta → firma HMAC.
- GET /api/health: salud del servicio.
- POST /api/harness/panel, POST /api/harness/caregiver, GET /api/harness/health: API de la variante Harness (panel del LLM, cuidador simulado y salud).

## Stack

- Next.js 16 en Vercel, monorepo pnpm: apps/web, packages/triage-core (motor determinístico, reglas de urgencia, info-gain de Jev), packages/contracts, ui-generativa (componentes de UI generativa), harness (variante Harness, Vite).
- LLM vía Vercel AI Gateway. Sellos HMAC y SHA-256 para auditoría.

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

## Benchmark

- Resultados en curso: Graph vs Jev vs Harness. No hay cifras publicadas todavía.

## Reglas del repo

- Escribí siempre "triage" (nunca "triaje").
- Estados con ícono + texto: nunca distinguir solo por rojo o verde.
- Gates antes de mergear: pnpm typecheck, pnpm test, pnpm build y E2E desktop 1440 / mobile 390.
- El paquete harness/ tiene su propio dueño: no lo modifiques desde otras tareas.
