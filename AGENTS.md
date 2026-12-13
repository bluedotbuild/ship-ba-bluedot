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

## Benchmark

- Resultados en curso: Graph vs Jev vs Harness. No hay cifras publicadas todavía.

## Reglas del repo

- Escribí siempre "triage" (nunca "triaje").
- Estados con ícono + texto: nunca distinguir solo por rojo o verde.
- Gates antes de mergear: pnpm typecheck, pnpm test, pnpm build y E2E desktop 1440 / mobile 390.
- El paquete harness/ tiene su propio dueño: no lo modifiques desde otras tareas.
