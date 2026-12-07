# Encargo para Devin · P01 tanda 1 · línea base del Runner en dev19

> Lo redacta la sesión de Claude que implementa v2.2 (rama `claude/zealous-mayer-ptvxdx`). Denis lo pasa a Devin.
> Gasto: el tope de **80 € (contado como 80 $) es para todas las tandas del plan**. Esta tanda: **10 $ como máximo** (8 $ parte A + 2 $ parte B).

## Qué quiero recibir

Una línea base del motor **Runner** con el código de la rama `claude/zealous-mayer-ptvxdx` (commit `71e9a9e` o posterior), medida con la batería nueva `evals/v22`. Concretamente, en una rama tuya
`devin/p01-tanda-1` (no toques `claude/*`) y pegado también en el chat:

1. `evals/v22/resultados/tanda-1/report.json` y `report.md` tal como los escribe `evals/v22/run.mjs`.
2. `evals/v22/resultados/tanda-1/model-calls.jsonl`: las líneas de Cloud Logging con `jsonPayload.event="model.call"`
   (y `flag.shadow` si las hay) del servicio desplegado durante la tanda. Sin credenciales ni tokens.
3. `evals/v22/resultados/tanda-1/NOTAS.md` con:
   - commit desplegado, nombres de servicio y job de Cloud Run, región, prefijo de colecciones y variables `NEXO_*` (sin secretos);
   - cómo te autenticaste contra la API (cabecera usada) y si tuviste que cambiar algo de `evals/v22` (en tal caso, el diff);
   - gasto: lo que dice el informe y, si Facturación ya lo muestra, el gasto real de Vertex en la ventana de la tanda;
   - qué modelos respondieron (Opus 5.5, Haiku 5.5, Gemini 4 Carbon en `global`) y cualquier 429/404;
   - para cada caso en rojo, una línea con tu lectura de la causa (mirando eventos de la misión, no suponiendo);
   - 3 capturas (Inicio con la misión M3-a terminada, la de M1-a con su rutina, y una de QA20 que haya fallado), si las puedes sacar con el navegador.
4. Confirmación de que la credencial de la tanda quedó revocada (salida de `gcloud iam service-accounts keys list`).

## Cómo

1. **Credencial efímera.** Con la cuenta de servicio del entorno (`GCP_SA_KEY_B64`) crea una clave nueva solo para esta tanda
   o usa la existente si no tienes permiso para crear; al acabar, **bórrala** (`gcloud iam service-accounts keys delete`) y compruébalo.
2. **No toques** los servicios, jobs ni colecciones de r2/r3/r4 (`nexo-agente*`, `agente_r*_`). Despliega aparte, con tu
   procedimiento habitual de dev19, pero con nombres nuevos:
   - API + job del Runner desde la rama de arriba, `NEXO_ENGINE=runner`, prefijo de colecciones `agente_v22_`, sin `NEXO_FLAGS`
     (todas las banderas apagadas: es la línea base).
   - **Topes del servidor:** `NEXO_RUNNER_MISSION_BUDGET_CENTS=150` y `NEXO_RUNNER_DAILY_BUDGET_CENTS=800`.
   - Modelo del Runner: Opus 5.5 (`global`). No hay cuota de Fable ni Sonnet activado; no los pidas.
   - Email: el buzón de pruebas debe ser el del propio usuario de la tanda; nada a terceros.
3. **Entorno de pruebas** (público, sin datos, coste ~0): `gcloud run deploy nexo-eval-fixtures --source evals/v22/fixtures
   --region europe-west1 --allow-unauthenticated --max-instances 2`. Comprueba
   `GET /healthz`, `GET /caida` → 503 y `GET /hoteles/la-lumbre?entrada=2026-12-12&salida=2026-12-16&personas=3` → «60,50 €».
   Déjalo desplegado (escala a cero) para las tandas siguientes.
   Comprueba también la sonda de modelos (8 llamadas mínimas, coste < 0,01 $): `POST /v1/models/probe` y guarda la
   respuesta en `resultados/tanda-1/models-available.json`. Lo esperado: Opus 5.5, Haiku 5.5, Gemini 4 y 2.5 Flash `ok`,
   Fable `quota`, Sonnet `off`. Si un Gemini 4 sale `error` con 400, dilo: puede ser un parámetro de la sonda.
4. **Ejecuta** (Node 24, `npm ci --prefix evals`):
   ```sh
   EVAL_API_URL=<url de la API v22> EVAL_TOKEN=<token del usuario de pruebas> EVAL_FIXTURES=<url de fixtures> \
   EVAL_GCP_PROJECT=mov-dev19 EVAL_BUDGET_USD=8 EVAL_SPENT_USD=0 EVAL_MISSION_CAP_USD=1.5 EVAL_REPS=1 \
   EVAL_CASES=M3,M1,QA20 EVAL_OUT=evals/v22/resultados/tanda-1 node evals/v22/run.mjs
   ```
   - El orden importa: M3 y M1 primero; QA20 se corta solo si se acaba el presupuesto (el informe dice dónde).
   - **M2 no entra en esta tanda** (su tope es 15 $).
   - El juez es Gemini 4 Carbon en `global` con la misma credencial; si da 404/429, repite con `EVAL_JUDGE=off` y dilo.
   - Si la autenticación de la API no es `Authorization: Bearer`, adapta solo `httpApi` en `evals/v22/run.mjs` y pon el diff en NOTAS.
5. **Avisa antes de pasar de 8 $** (el driver ya corta; si por lo que sea vas a relanzar, suma lo gastado en `EVAL_SPENT_USD`).
   Si algo impide medir (despliegue roto, 5xx sistemáticos), para, no gastes más y cuéntalo.
6. Al acabar: el driver ya cancela misiones vivas y apaga las rutinas creadas; comprueba que no queda ninguna rutina activa en
   `agente_v22_`. Revoca la credencial (paso 1).

## Parte B · broker multimodelo (P06/P07), después de la parte A · tope 2 $

En el mismo despliegue, sin redeplegar código:
1. `PATCH /v1/flags {"name":"broker.multi","mode":"shadow","scope":"global"}` (solo dueño). Ejecuta
   `EVAL_CASES=M3-a,QA-01,QA-05 EVAL_REPS=1 EVAL_SPENT_USD=<gasto de A> EVAL_BUDGET_USD=9.5 EVAL_OUT=evals/v22/resultados/tanda-1b-sombra`.
   Entrega las líneas `broker.choice` de Cloud Logging. Esperado: el modelo usado es siempre el de la misión.
2. Cambia a `"mode":"on"` y repite con `EVAL_BUDGET_USD=10 EVAL_OUT=evals/v22/resultados/tanda-1b-on`. Entrega las líneas
   `broker.choice`, `model.call` (mira `effort`: debe venir explícito, no `default`), `model.retry`, `model.throttled`,
   `model.refusal`, `runner.model_fallback` y cualquier 400 de Vertex (sospechosos: beta de gestión de contexto, `output_config.effort`).
3. Con la bandera en `on`, prueba una llamada a Gemini por el broker si tienes forma de lanzarla desde un job; si no, dilo y sáltalo.
   Lo que interesa: si Gemini 4 acepta `thinkingLevel` o aparece `gemini.param_rejected`.
4. Vuelve a dejar la bandera apagada: `PATCH /v1/flags {"name":"broker.multi","mode":null,"scope":"global"}` y compruébalo con `GET /v1/me/flags`.

En `NOTAS.md`, una sección «Parte B» con: aprobados de A frente a B-on en los 3 casos, coste de cada uno, y cualquier error nuevo.

## Qué no hacer

- No abrir PR ni tocar `claude/*`, `main` ni los despliegues r2–r4.
- No cambiar el código del producto para «hacer pasar» casos: la línea base es lo que hay.
- No reintentar casos en rojo para mejorar la cifra.
