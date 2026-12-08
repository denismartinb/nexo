# Encargo para Devin · diagnóstico de la línea base y del 400 del verificador

> Sin misiones nuevas. Tope: **2 $**, que solo puede gastar la parte B, y solo si Vertex ya acepta la llamada. Mismas
> reglas que la tanda 1 (`docs/v2.2/devin/P01-tanda-1.md`): no tocar r2–r4 ni `claude/*` ni `main`, no abrir PR, no
> cambiar código del producto, no reintentar nada, clave efímera borrada al final. **No lances la tanda 3** hasta que
> Denis lo diga: con lo que muestra la línea base, sus casos M3 fallarían por las mismas causas.

## Parte A · eventos y registros de la línea base (sin gasto de modelos)

Para cada misión de la tanda 1 que no aprobó (las 13 de `tanda-1/report.json` más la M3-a de `tanda-1b-sombra`):

1. **Firestore** (base `nexo`, colecciones `agente_v22_*`): el documento de la misión (`state`, `launchSeq`,
   `restartCount`, `retryAt`, `heartbeatAt`, `pendingAttentionId`, `attentionCount`, `usage`, `createdAt`, `updatedAt`)
   y **todos sus eventos** en orden (`seq`, `at`, `type`, y si los hay `tool`, `summary`, `ok`, `message`, `retryable`,
   `item.title`, `item.kind`, `item.options[].label`, y el texto de `message.completed` recortado a 500 caracteres).
   Un JSONL por misión en `evals/v22/resultados/diagnostico/eventos/<caso>.jsonl`.
2. **GKE**, namespace `nexo-agente-v22-runner`, en la ventana de la tanda: para cada Job de esas misiones, la hora de
   creación del Job, la de programación y arranque del pod, la de fin, el código de salida y el motivo (`OOMKilled`,
   `DeadlineExceeded`, `Evicted`, `Error`…). Y si Autopilot tuvo que crear nodos (eventos `TriggeredScaleUp` /
   `FailedScheduling`). `evals/v22/resultados/diagnostico/jobs.jsonl`.
3. **Cloud Logging** del Runner y del broker para esas misiones: líneas `model.call` (con `latencyMs`), `model.retry`,
   `model.error`, `runner.*`, `turn.*`, `verify.*`, errores no controlados y la última línea de cada pod.
   `evals/v22/resultados/diagnostico/logs.jsonl`.
4. **Cloud Tasks** (`nexo-v22-runner`): para esas misiones, la hora en que se encoló y se entregó cada lanzamiento, si
   aparece en los registros.

En `evals/v22/resultados/diagnostico/NOTAS.md`, para cada misión: una línea de tiempo corta (segundos desde la
creación: arranque del primer pod, cada turno del modelo con su duración, cada herramienta, cada `attention.requested`
con su título y opciones, cada relanzamiento y su motivo, estado final). Y tu lectura de tres preguntas:
- ¿Por qué M3-b, M3-e, M1-a, M1-f y M1-g acabaron en `queued`? ¿Interrupción del pod (y por qué) o un seguimiento
  esperando un trabajo nuevo? ¿Cuánto tarda en arrancar un pod?
- ¿Qué herramienta abrió cada `attention.requested` de M3-a, M3-c, M1-c, M1-e y M1-h (`ask_user`, `ficha_propose`,
  `propose_routine`, conector…), y qué decía?
- ¿En qué se fueron los 7 minutos de M3-a (14 llamadas a Opus, 307K tokens de entrada)?

## Parte B · el 400 del verificador (≤ 2 $)

Desde el último commit de `claude/zealous-mayer-ptvxdx` (el proxy de Vertex ahora devuelve y registra el motivo de un
4xx, y `verifier-run.mjs` apunta el error de cada caso y para tras dos seguidos):

```sh
npm ci --prefix services/runner && npm ci --prefix evals
GCP_SA_KEY_B64=<clave efímera> EVAL_GCP_PROJECT=mov-dev19 EVAL_BUDGET_USD=2 \
  node evals/v22/verifier-run.mjs evals/v22/resultados/diagnostico/verificador
```
- Si vuelve el 400: para ahí y pega el motivo exacto (`Claude 400: …` y la línea `model.error`). Gasto ≈ 0.
- Si funciona: deja que acabe la batería (20 entregas, V-D1 y V-D2) y pega `verifier-report.md`.

## Qué quiero recibir

En la rama `devin/p01-diagnostico`: la carpeta `evals/v22/resultados/diagnostico/` (eventos, jobs, logs, NOTAS.md y,
si llegó, `verificador/`). Pega en el chat `NOTAS.md` y el resultado de la parte B, y la salida de
`gcloud iam service-accounts keys list` tras borrar la clave.
