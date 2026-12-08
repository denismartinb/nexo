# P08 · tanda 2 · redespliegue y parte A

## Despliegue en dev19

- Fuente desplegada: `efab74632c607bdf11e252514d2dc77ef1e57adb` de `claude/zealous-mayer-ptvxdx`.
- Cloud Run en `mov-dev19/europe-west1`: `nexo-v22-api-00003-247` y `nexo-v22-callbacks-00005-btf`, ambas listas y con el 100 % del tráfico de su servicio. Imagen: `nexo-v22-api@sha256:27f23c12624383fa2d17fc0e3ad4c4af58eafba0c2ac9334cb904044b83d4678`.
- GKE `nexo-autopilot`, namespace `nexo-agente-v22-runner`: broker `nexo-v22-broker` actualizado y disponible (una réplica). El broker usa `nexo-v22-runner` y el Job usa `nexo-runner`, ambos con digest `sha256:60d3da82af9f25a6578258d05f612532a5dacca6b2d894e3bb49add317bf4267` en `europe-west1-docker.pkg.dev/mov-dev19/nexo`. La política de admisión de v2.2 volvió a quedar fijada a un solo digest, el nuevo. No se lanzó un Job de misión.
- Se conservó la configuración de la tanda 1: motor Runner, prefijo `agente_v22_`, topes de 150 y 800 céntimos por misión y día, Opus 5.5 en Vertex `global`, las mismas cuentas, colas y buckets, y sin `NEXO_FLAGS`. No se modificaron banderas, IAP, índices, fixtures ni recursos r2/r3/r4. `GET /v1/health` sin sesión devolvió HTTP 302; no se verificó el acceso del propietario en este Chrome.

## Parte A · V-D1/V-D2

`npm ci --prefix services/runner` y `npm ci --prefix evals` terminaron con código 0. Se ejecutó el driver original `node evals/v22/verifier-run.mjs evals/v22/resultados/tanda-2/verificador` con una clave efímera en memoria, `EVAL_GCP_PROJECT=mov-dev19` y `EVAL_BUDGET_USD=2`.

**Primer intento.** El driver terminó con código 1: `Error: Claude 400` en `writeCriteria` para `ok-hoteles`, antes de cualquier veredicto o segunda opinión. La solicitud de Opus 5.5 incluía `output_config.effort: low` y no enviaba ninguna beta; el proxy no expuso el cuerpo del error ascendente y la consulta de Cloud Logging no devolvió entradas de auditoría de Vertex para esa cuenta en la ventana. No se pudo confirmar de dónde vino el 400. Gemini 4 Carbon no se llamó; no hubo 400/404 de Gemini ni rastro de `gemini.param_rejected` o de un rechazo de `thinkingLevel`.

**Diagnóstico de Vertex (04:13:24 UTC).** Una única petición directa a `rawPredict` de Vertex `global`, como `claude-deployer`, reutilizó el modelo (`claude-opus-5-5`), el mensaje y el prompt de `writeCriteria` para `ok-hoteles`: `output_config.effort: low`, sin `thinking` ni cabeceras beta, con `anthropic_version: vertex-2023-10-16`. Se redujo `max_tokens` de 4096 a 64. Vertex devolvió **HTTP 200** (`stop_reason: max_tokens`, 250 tokens de entrada y 64 de salida; **0,00228 USD estimados** por uso, fuera del contador del driver). Con este límite Vertex aceptó `effort: low` sin `thinking`. No se reprodujo el 400 original: no hay cuerpo de error ni campo rechazado identificable. No se repitió la batería ni se probaron variantes tras el 200; no se comprobó la petición a través del proxy ni con el límite de 4096.

**Diagnóstico por el proxy del driver (04:14:22 UTC).** Una sola invocación de `writeCriteria` para `ok-hoteles` a través de `startVertex`, con clave efímera de `claude-deployer`, `max_tokens: 4096`, `output_config.effort: low`, sin `thinking` ni betas y sin reintentos del proxy. El cliente de autenticación devolvió **HTTP 400** con este cuerpo antes de enviar el POST de inferencia a Vertex:

```json
{"error":"invalid_grant","error_description":"Invalid JWT Signature."}
```

El proxy devolvió ese mismo estado con el mensaje genérico «El modelo no ha podido completar la solicitud.», que el driver convierte en `Error: Claude 400`. En esta prueba el fallo ocurrió al canjear el JWT por un token OAuth, antes de que Vertex pudiera validar los parámetros del modelo. La clave se acababa de crear: un retraso de propagación es compatible con el error, pero no se comprobó; tampoco se conserva el cuerpo del 400 original, así que no se puede demostrar que tuviera la misma causa. No se repitió la batería y este intento no consumió tokens del modelo.

La clave se eliminó inmediatamente. El primer listado aún la mostraba; al repetir solo la comprobación de IAM (sin otra llamada al proxy), la salida fue:

```text
$ gcloud iam service-accounts keys list --project=mov-dev19 --iam-account=claude-deployer@mov-dev19.iam.gserviceaccount.com --filter='name~d6b5526df34374594aeaa50f2269f58f3331a2ec$' --format=json
[]
```

**Segundo intento (04:15:29 UTC).** Se archivaron los [informes del primer aborto](verificador-intento-1/). Para la nueva clave efímera se validó que el valor entregado al driver en `GCP_SA_KEY_B64` era el JSON de la cuenta de servicio codificado en base64, sin recodificación. La comprobación de OAuth, solo de tokens y con un plazo de hasta tres minutos, devolvió un token al primer intento. El driver original se lanzó una sola vez con `EVAL_BUDGET_USD=2` y salió con código 1 (otra vez `Error: Claude 400` en `writeCriteria` para `ok-hoteles`). No se volvió a ejecutar el caso. El prechequeo confirma que la clave pudo obtener un token antes de lanzar el driver, pero no prueba lo que ocurrió en el proceso del driver: el proxy tampoco expuso el cuerpo de este segundo error.

- **V-D1:** sin medir; 0 de 10 entregas defectuosas evaluadas.
- **V-D2:** sin medir; 0 de 10 entregas correctas evaluadas. El fallo de `ok-hoteles` fue de ejecución antes del veredicto; no cuenta como rechazo de una entrega correcta. No hubo otros casos ejecutados ni fallos de veredicto que clasificar.
- **Gemini 4 Carbon:** no se alcanzó la segunda opinión; no hubo llamadas a Carbon, HTTP 400/404 de Gemini ni eventos `gemini.param_rejected` en la ejecución.
- **Gasto de A:** **0,00 USD contabilizados por el driver** entre ambos intentos, sin respuesta exitosa contabilizada ni dato de Facturación. El diagnóstico directo anterior suma **0,00228 USD estimados**, fuera del contador del driver y de los 7,60 USD conservadores de la tanda 1.

El driver abortó antes de escribir los informes; [verifier-report.md](verificador/verifier-report.md) y [verifier-report.json](verificador/verifier-report.json) documentan este segundo aborto.

**Traza separada de OAuth y Vertex (04:17 UTC, sin repetir A).** Con una nueva clave efímera, el primer canje en `https://oauth2.googleapis.com/token` devolvió **HTTP 400** con este cuerpo exacto:

```json
{"error":"invalid_grant","error_description":"Invalid JWT Signature."}
```

Sin cambiar la clave ni recodificarla, los dos canjes siguientes, espaciados cinco segundos y sin inferencia, devolvieron HTTP 200. Solo entonces se hizo una invocación de `writeCriteria` para `ok-hoteles` por el proxy real del driver. La traza distinguió **OAuth HTTP 200**, **Vertex `rawPredict` HTTP 200** y **proxy HTTP 200**. Vertex devolvió los criterios con `stop_reason: end_turn` (250 tokens de entrada, 236 de salida; **0,00572 USD estimados**). Aceptó `claude-opus-5-5`, `max_tokens: 4096` y `output_config.effort: low`, sin `thinking` ni betas. No se identificó ningún campo rechazado por Vertex. La transición de 400 a 200 con la misma clave es compatible con un retraso de propagación en OAuth; no demuestra la causa de los dos abortos del driver, cuyos cuerpos no se registraron. Las dos sondas de inferencia suman **0,00800 USD estimados**, aparte de lo contabilizado por el driver de A.

Se eliminó la clave de la traza y se comprobó la revocación:

```text
$ gcloud iam service-accounts keys list --project=mov-dev19 --iam-account=claude-deployer@mov-dev19.iam.gserviceaccount.com --filter='name~668cd198b2cf5a74a4af29be7e7dc39814b41462$' --format=json
[]
```

## Pendiente y limpieza

Este trabajo sobre A no cambió banderas ni inició B o C. Se borraron inmediatamente las claves de ambas ejecuciones: `gcloud iam service-accounts keys list` filtrado por sus respectivos ID devolvió `[]` ([primer intento](keys-list.txt) · [segundo intento](verificador/keys-list.txt)).
