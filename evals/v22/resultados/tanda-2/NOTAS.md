# P08 · tanda 2 · redespliegue y parte A

## Despliegue en dev19

- Fuente desplegada: `efab74632c607bdf11e252514d2dc77ef1e57adb` de `claude/zealous-mayer-ptvxdx`.
- Cloud Run en `mov-dev19/europe-west1`: `nexo-v22-api-00003-247` y `nexo-v22-callbacks-00005-btf`, ambas listas y con el 100 % del tráfico de su servicio. Imagen: `nexo-v22-api@sha256:27f23c12624383fa2d17fc0e3ad4c4af58eafba0c2ac9334cb904044b83d4678`.
- GKE `nexo-autopilot`, namespace `nexo-agente-v22-runner`: broker `nexo-v22-broker` actualizado y disponible (una réplica). El broker usa `nexo-v22-runner` y el Job usa `nexo-runner`, ambos con digest `sha256:60d3da82af9f25a6578258d05f612532a5dacca6b2d894e3bb49add317bf4267` en `europe-west1-docker.pkg.dev/mov-dev19/nexo`. La política de admisión de v2.2 volvió a quedar fijada a un solo digest, el nuevo. No se lanzó un Job de misión.
- Se conservó la configuración de la tanda 1: motor Runner, prefijo `agente_v22_`, topes de 150 y 800 céntimos por misión y día, Opus 5.5 en Vertex `global`, las mismas cuentas, colas y buckets, y sin `NEXO_FLAGS`. No se modificaron banderas, IAP, índices, fixtures ni recursos r2/r3/r4. `GET /v1/health` sin sesión devolvió HTTP 302; no se verificó el acceso del propietario en este Chrome.

## Parte A · V-D1/V-D2

`npm ci --prefix services/runner` y `npm ci --prefix evals` terminaron con código 0. Se ejecutó el driver original `node evals/v22/verifier-run.mjs evals/v22/resultados/tanda-2/verificador` con una clave efímera en memoria, `EVAL_GCP_PROJECT=mov-dev19` y `EVAL_BUDGET_USD=2`.

El driver terminó con código 1: `Error: Claude 400` en `writeCriteria` para `ok-hoteles`, antes de cualquier veredicto o segunda opinión. No se reintentó. La solicitud de Opus 5.5 incluía `output_config.effort: low` y no enviaba ninguna beta; el proxy ocultó el cuerpo del error de Vertex y la consulta de Cloud Logging no devolvió entradas de auditoría de Vertex para esa cuenta en la ventana. El motivo concreto del 400, incluido si estaba relacionado con `output_config.effort`, no se pudo confirmar. Gemini 4 Carbon no se llamó; no hubo 400/404 de Gemini ni rastro de `gemini.param_rejected` o de un rechazo de `thinkingLevel`.

No se midió V-D1 ni V-D2. El driver no llegó a escribir el informe habitual; [verifier-report.md](verificador/verifier-report.md) y [verifier-report.json](verificador/verifier-report.json) documentan explícitamente el aborto. Gasto A contabilizado por el driver: **0,00 USD** (sin respuestas exitosas; no es un dato de Facturación). B y C no se ejecutaron ni generaron gasto. Acumulado conservador conocido: **7,60 USD** de la tanda 1 (7,11 USD según su driver).

## Pendiente y limpieza

B y C requieren la sesión IAP del propietario y no se cambiaron banderas. No hay datos de misiones, atención ni sobrecoste del verificador frente a la tanda 1. Se borró inmediatamente la clave efímera: [salida de `gcloud iam service-accounts keys list`](keys-list.txt), filtrada por el ID de esa clave: `[]`.
