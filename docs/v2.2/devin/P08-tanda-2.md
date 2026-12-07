# Encargo para Devin · tanda 2 · verificador (P08) y broker en dev19

> Lánzala **cuando termine la tanda 1** y reutiliza su despliegue `agente_v22_`. Tope de esta tanda: **8 $**
> (el total de 80 € —contado como 80 $— es de todas las tandas; la 1 tenía 10 $). Mismas reglas que la tanda 1
> (`docs/v2.2/devin/P01-tanda-1.md`): no tocar r2–r4 ni `claude/*` ni `main`, no abrir PR, no cambiar código del
> producto, no reintentar casos en rojo, clave efímera borrada al final.

## 0 · Redespliegue

Redespliega API, job del Runner y broker desde `claude/zealous-mayer-ptvxdx` en el commit que te diga Denis (o el
último), con la misma configuración de la tanda 1. Apunta en NOTAS el commit.

## Parte A · verificador aislado, V-D1/V-D2 (≤ 2 $)

```sh
npm ci --prefix services/runner && npm ci --prefix evals
GCP_SA_KEY_B64=<clave efímera> EVAL_GCP_PROJECT=mov-dev19 EVAL_BUDGET_USD=2 \
  node evals/v22/verifier-run.mjs evals/v22/resultados/tanda-2/verificador
```
20 entregas sintéticas (10 correctas, 10 con defecto sembrado: suma mal hecha, fecha equivocada, restricción
incumplida, fuente inventada, acción no hecha). Objetivo del plan: detecta ≥ 90 % y rechaza ≤ 10 % de las correctas.
Usa el verificador de verdad (Opus 5.5 + segunda opinión de Gemini 4 Carbon en `global`). Si Gemini da 400/404,
dilo y mira si aparece `gemini.param_rejected`.

## Parte B · verificador en sombra (≤ 3 $)

1. Banderas globales: `PATCH /v1/flags {"name":"broker.multi","mode":"on","scope":"global"}` (la segunda opinión lo
   necesita) y `{"name":"verify.block","mode":"shadow","scope":"global"}`.
2. Ejecuta, con lo gastado hasta aquí en `EVAL_SPENT_USD` (incluida la tanda 1):
   `EVAL_CASES=M1-literal,M1-a,M3-a,QA-01,QA-13,QA-16,QA-20 EVAL_REPS=1 EVAL_MISSION_CAP_USD=1.5
   EVAL_BUDGET_USD=<gastado + 3> EVAL_OUT=evals/v22/resultados/tanda-2/sombra node evals/v22/run.mjs`
3. Recoge de Cloud Logging las líneas `verify.shadow` (qué habría decidido), `broker.choice` y `model.call`.

## Parte C · verificador encendido (≤ 3 $)

1. `{"name":"verify.block","mode":"on","scope":"global"}`.
2. Los mismos casos con `EVAL_BUDGET_USD=<gastado + 3> EVAL_OUT=evals/v22/resultados/tanda-2/on`.
3. Recoge `verify.verdict`, `verify.user_accepted` (no debería haber), `runner.model_fallback` y los «Necesito algo»
   que abra (`GET /v1/attention`).
4. **Deja todo apagado:** `PATCH /v1/flags` con `"mode":null` para `verify.block` y `broker.multi`, y compruébalo con
   `GET /v1/me/flags`. Borra la clave efímera.

## Qué quiero recibir

En tu rama `devin/p08-tanda-2` (y pegado en el chat `verifier-report.md` y `NOTAS.md`):
- `evals/v22/resultados/tanda-2/verificador/`: `verifier-report.json` y `.md`.
- `evals/v22/resultados/tanda-2/sombra/` y `on/`: `report.json`, `report.md` y los logs citados en JSONL.
- `evals/v22/resultados/tanda-2/NOTAS.md`:
  - commit desplegado y gasto de cada parte y total acumulado con la tanda 1;
  - V-D1 y V-D2 con los fallos y tu lectura de cada uno;
  - para cada caso de B y C: estado final, si el verificador en sombra coincidía con lo que pasó, y en C si hubo
    reintentos, escalada o «Necesito algo». Lo que importa: **M1-literal no debe quedar «completada» sin rutina ni
    email**, y QA-13, QA-16 y QA-20 (piden un adjunto que no existe) deben pedirlo, no darse por hechos;
  - coste extra del verificador frente a la tanda 1 en los casos comunes (M1-a, M3-a, QA-01);
  - errores de Vertex nuevos (400 por `output_config.effort`, betas o `thinkingLevel`).
- Salida de `gcloud iam service-accounts keys list` tras borrar la clave.
