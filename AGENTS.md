# AGENTS.md · Upa · Ship BA 2026

Guía para agentes que trabajan con este repo o con https://shipba.bluedot.build. La misma información se sirve en /llms.txt.

> Traé tu LLM. Upa pone el protocolo, la urgencia y la firma. El harness clínico para healthtechs: tres formas de elegir las preguntas de un triage pediátrico sobre el mismo protocolo, con veto de urgencias determinístico y firma del pediatra. Demo con casos sintéticos: no es consejo médico ni reemplaza la consulta con un profesional.

## Variantes (tres formas de elegir las preguntas)

- [Graph](https://shipba.bluedot.build/graph): árbol de decisión fijo del protocolo pediátrico. Mismas preguntas en el mismo orden; reglas determinísticas de urgencia (@upa/triage-core) que cortan el caso. Se ve el árbol como grafo (SVG o React Flow) y la poda en vivo.
- [Jev](https://shipba.bluedot.build/jev): política determinística (jev-policy-v1). En cada turno elige la pregunta del banco con mayor ganancia de información esperada (bits) usando P(respuesta | diagnóstico) y priors por edad; actualiza la posterior bayesiana. Las reglas de urgencia siempre fuerzan "urgente" (Jev puede escalar, nunca bajar). Corta por urgencia, ganancia < 0,1 bits, top ≥ 85 % o tope de 8 preguntas; recién ahí el LLM (Vercel AI Gateway) arma el top 3 de diferenciales con plan. Pantalla dividida familia / médico. Hash de decisión (jevHash) con paridad navegador/servidor.
- [Harness](https://shipba.bluedot.build/harness): entrega final. Chequeo inicial determinístico de seguridad (aspecto general, trabajo respiratorio, color) que declara emergencia sin consultar al modelo; después un LLM actúa como panel de cinco roles (hipótesis, selector de preguntas, abogado del diablo, carga para el cuidador, checklist) y propone la próxima pregunta en cada turno; un validador revisa cada pregunta y hay reglas de corte y un resumen para el clínico.

## Pipeline conectado · [/pipeline](https://shipba.bluedot.build/pipeline)

Las tres técnicas del pitch, conectadas en un solo flujo (como se presentó en Ship BA 2026):

1. **Graph**: el protocolo determinístico del médico hace sus preguntas y aplica el veto de urgencias por reglas.
2. **Jev**: cuando al protocolo no le quedan preguntas, elige la siguiente por inferencia bayesiana (ganancia de información) hasta que la ganancia baja del umbral o se alcanza la confianza objetivo.
3. **LLM**: recién ahí hace preguntas nuevas (hasta 3) y da el diagnóstico. En la demo archivada el LLM está desactivado, así que esta etapa corre en **modo simulado** (determinístico, sin red) y la pantalla lo dice.

Invariantes: el veto de urgencias se revisa en cada turno de cualquier etapa y ninguna etapa lo puede anular; todos los turnos van a la misma cadena SHA-256 y el identificador de cada turno dice qué etapa lo preguntó (`p06-jev-…`); al final, el médico firma con el mismo HMAC de /jev y /triage (`/api/diagnose` + `/api/sign`).

Cómo probarlo: abrí `/pipeline`, elegí un caso simulado, tocá «Empezar pipeline» y «Enviar relato». Respondé frecuencia respiratoria 32, tiraje «Sin tiraje» y temperatura 38,2; seguí con las preguntas de Jev y las del LLM. Al final elegí un diagnóstico y firmá. Para ver el veto, elegí «Recién nacido · 21 días», o en la etapa LLM respondé «sí, y tuvo convulsiones».

Código: `apps/web/src/lib/pipeline/` (servidor y etapa LLM), `apps/web/src/app/api/pipeline/run`, `apps/web/src/components/pipeline/PipelineDemo.tsx`. Las preguntas de Jev se pintan con la UI generativa de Fede (`@upa/ui-generativa`, `SpecView`), igual que en /jev. No se tocó la lógica de `harness/`.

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

### Graph · preguntas fijas — [/graph](https://shipba.bluedot.build/graph)

1. Abrí /graph. Ya está cargado el caso «Tos con respiración rápida, 2 años (mismo caso que Harness)». Tocá «Enviar relato».
2. Respondé: frecuencia respiratoria 32 (escribila y tocá «Enviar»), tiraje «No», temperatura 38,2.
3. Urgencia: en «Caso» elegí «Bebé 2m fiebre neonatal» y tocá «Enviar relato».

- Qué mirar: Las preguntas son siempre las mismas y en el mismo orden: las fija el árbol del protocolo. El grafo poda ramas con cada respuesta y el veto de urgencia no consulta a ningún modelo.
- Resultado esperado: En el caso compartido aparece «✓ Triage completo · Listo para diagnóstico y firma». En el neonatal se dispara la urgencia en el primer turno (fiebre en menor de 3 meses) y el caso se cierra.

### Jev · ganancia de información — [/jev](https://shipba.bluedot.build/jev)

1. Abrí /jev, elegí «★ Tos con respiración rápida, 2 años», tocá «Empezar consulta» y después «Enviar consulta» (el relato viene precargado).
2. Respondé las preguntas de seguridad (32, «No», 38,2) y las que elige Jev.
3. Tocá «Nuevo caso», repetí el mismo caso y cambiá una respuesta de Jev (por ejemplo, la primera).
4. Cuando Jev corta, en la vista médico elegí uno de los 3 diagnósticos y tocá «Enviar tratamiento».

- Qué mirar: En «Jev en vivo»: la pregunta elegida (★) con los bits de información que aporta, las que descarta (✂) y el % de cada diagnóstico que sube (▲) o baja (▼) con cada respuesta.
- Resultado esperado: La siguiente pregunta cambia según lo que respondés. Al cortar ves el top 3 con %, el tratamiento y la firma sellada; del lado de la familia aparece «Pablo te envió el plan». El caso neonatal también dispara la urgencia.

### Harness · el LLM elige — [/harness](https://shipba.bluedot.build/harness)

1. Abrí /harness y elegí la viñeta «Tos con respiración rápida, 2 años».
2. Elegí el motor y el modo Manual: Panel usa el LLM real y tarda unos 2–3 minutos por caso; Mock es guionado, sin red, y muestra el flujo al instante. Tocá «Empezar caso».
3. Respondé el chequeo de seguridad y después las preguntas del panel.

- Qué mirar: El chequeo inicial de seguridad no consulta al modelo. Después, a la derecha, qué pensó cada rol del panel en cada turno y cómo evoluciona el diferencial.
- Resultado esperado: Con Panel, preguntas propuestas por el LLM turno a turno; con Mock, el mismo flujo con un guion fijo. En los dos, al final, un resumen para el clínico.

Extra: `/api/health` devuelve JSON con `"ok": true`. Código: https://github.com/bluedotbuild/ship-ba-bluedot · índice para agentes: /llms.txt

## Benchmark

Urgencias — 11 casos sintéticos en común (8 urgentes):

| Versión | Urgencias detectadas | Falsas alarmas (3 no urgentes) | Top-1 dx (3 no urgentes) | Latencia | Costo/caso |
|---|---|---|---|---|---|
| Graph | 7/8 | 0/3 | 1/3 | ~2 ms | $0 |
| Jev | 7/8 | 0/3 | 3/3 | ~3 ms | $0 |
| Harness (panel LLM) | 8/8 | 1/3 | 3/3 | ~164 s | ~61k tokens |
| LLM directo (sin harness) | 8/8 | 0/3 | 2/3 | ~12.7 s | ~$0.033 |

- Casos sintéticos y n chico: resultados indicativos, sin significancia estadística.
- En Harness y en el LLM directo el padre simulado es un LLM; Graph y Jev responden con un oráculo determinístico a partir de los mismos hechos.
- Evals completos (runner, resultados de los casos sintéticos): https://github.com/bluedotbuild/ship-ba-bluedot/tree/main/evals

## Reglas del repo

- Escribí siempre "triage" (nunca "triaje").
- Estados con ícono + texto: nunca distinguir solo por rojo o verde.
- Gates antes de mergear: pnpm typecheck, pnpm test, pnpm build y E2E desktop 1440 / mobile 390.
- El paquete harness/ tiene su propio dueño: no lo modifiques desde otras tareas.
