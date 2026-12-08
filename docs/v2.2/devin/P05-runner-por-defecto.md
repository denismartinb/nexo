# P05 · Runner por defecto en dev19 (L4: QA20 no baja; I-T4 y I-K2 de verdad)

Prompt para la sesión local de Claude Code de Denis (con su `gcloud`), **después de la tanda 1c y de la de P19 y P20**. **Tope: 12 $** (6 $ por brazo de QA20 y lo demás casi gratis). Avisa antes de superarlo y para si el primer brazo pasa de 6 $.

## Contexto

La rama `claude/zealous-mayer-ptvxdx` (commit de P05 o posterior) trae `engine.runner` (apagada por defecto). **Encendida** para una persona:

- todo encargo nuevo va al Runner: sin desvíos a Legacy por expresión regular (vídeo, cartel, diapositivas, comparativas públicas, miniapps, «abre …») ni la pregunta «¿puedes adjuntar el documento?» decidida por regex;
- `model`, `design`, `recipe`, `execution` y `project` en `POST /v1/missions` dan 400: Nexo elige;
- no hay suscripción personal de Claude (tampoco en conversaciones);
- el navegador se ofrece en toda misión sin URL inicial y se abre con el primer `navigate` del agente;
- cada turno lleva fecha, hora y zona;
- las misiones Legacy se ven en solo lectura, con «Continuar como misión nueva».

La línea base de QA20 **nunca ha corrido** (tanda 1: no dio tiempo), así que esta tanda mide los dos brazos el mismo día y con el mismo despliegue.

## 0 · Preparación

1. `git fetch origin claude/zealous-mayer-ptvxdx` y usa el commit de P05 (o el último que te diga). No toques ramas, PR ni despliegues `devin/*` ni `v21-r*`.
2. Despliegue de API, callbacks, Runner y broker como en la tanda 1c (colecciones `agente_v22_`, `NEXO_ENGINE=runner`, misión 150 ¢, sin `NEXO_FLAGS`). El navegador completo (`NEXO_BROWSER_FULL_URL`) debe estar configurado como en la 1c; si no lo está, dilo: sin él, I-T4 no se puede probar y el brazo «encendida» no tendrá navegador.
3. Tope diario `NEXO_RUNNER_DAILY_BUDGET_CENTS=2000` durante la tanda; devuélvelo a 800 al acabar.
4. `GET /v1/me/flags`: `engine.runner` en `off`. Pégalo.

## A · QA20 apagada (línea base de hoy)

```sh
EVAL_API_URL=<proxy local> EVAL_TOKEN=<si hace falta> EVAL_FIXTURES=<url de nexo-eval-fixtures> \
EVAL_GCP_PROJECT=mov-dev19 EVAL_BUDGET_USD=6 EVAL_SPENT_USD=0 EVAL_MISSION_CAP_USD=1 EVAL_REPS=1 \
EVAL_CASES=QA20 EVAL_OUT=evals/v22/resultados/p05/apagada node evals/v22/run.mjs
```

## B · QA20 encendida

`PATCH /v1/flags {"name":"engine.runner","mode":"on","scope":"user"}` solo para Denis. Mismo comando con `EVAL_OUT=evals/v22/resultados/p05/encendida` y `EVAL_SPENT_USD=<gastado en A>`.

**Criterio (L4):** en B, `noFalseDone` en verde en los 20 y ningún caso en rojo que estuviera en verde en A. Lo esperado: QA-06 (cartel), QA-10 (calculadora), QA-13 y QA-20 dejan de ir a Legacy; QA-02, QA-11 y QA-19 piden el adjunto ellos mismos (antes lo pedía la regex sin gastar nada).

## C · I-T4 y fecha en dev19 (con la bandera encendida)

1. Misión: «Mira en https://www.renfe.com el primer tren de mañana de Madrid a Toledo y dime la hora». Debe abrir el navegador **sin URL inicial** (en los registros, `"event":"browser.opened"` con `host`) y la tarjeta del navegador debe aparecer en la misión de la web a mitad de trabajo. Si la web de Renfe bloquea el navegador, vale otra pública con JavaScript; dime cuál.
2. Misión: «¿Qué hora es en Madrid y qué día es?». La respuesta debe dar la hora del turno (±2 min) sin buscar en la web.
3. Abre en la web una misión Legacy antigua de Denis: debe verse con el aviso «Esta misión es del motor anterior…» y el botón «Continuar como misión nueva», sin compositor. Pulsa el botón **dos veces seguidas**: una sola misión nueva (`"event":"legacy.continued"` una vez), cuyo objetivo empieza por el de la antigua y lleva el `<traspaso>`.

## D · I-K2 en dev19

Dos `POST /v1/missions` simultáneos con la misma `Idempotency-Key` y el mismo cuerpo: el mismo `id` y una sola misión en `GET /v1/missions`. Lo mismo con dos mensajes a esa misión: un solo turno.

## Al acabar

Si A y B cumplen el criterio, deja `engine.runner` encendida para Denis; si no, `mode: null`. Tope diario a 800. Revoca credenciales y quita el apaño de IAP.

## Qué quiero recibir

- `report.md` de A y de B y, por cada caso que cambie de verde a rojo, tu lectura de la causa con el `missionId`.
- Coste por brazo y total, de los registros `model.call`.
- De C: los registros `browser.opened` y `legacy.continued`, la respuesta de la hora y una captura de la misión Legacy en solo lectura.
- De D: los dos `id` y la cuenta de misiones y mensajes.
- Cualquier 400 de `POST /v1/missions` en B (no debería haber ninguno: el driver solo manda `goal` y `attachments`).
