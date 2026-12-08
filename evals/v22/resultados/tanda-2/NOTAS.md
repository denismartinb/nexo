# P08 · tanda 2 · verificador en dev19

## Despliegue en dev19

- Código desplegado: `efab74632c607bdf11e252514d2dc77ef1e57adb`; corrección solo de empaquetado en `819fdce84298de16d57c09421a0d25fb6586d71f`. El Runner corregido resolvió el entrypoint y completó una misión guionizada sin red, antes del despliegue.
- Cloud Run en `mov-dev19/europe-west1`: durante C, `nexo-v22-api-00005-rfm` y `nexo-v22-callbacks-00007-vcj`. Al restaurar el límite quedaron `nexo-v22-api-00006-pkl` y `nexo-v22-callbacks-00008-f4s`, listas y al 100 % de tráfico. Imagen de ambas: `nexo-v22-api@sha256:27f23c12624383fa2d17fc0e3ad4c4af58eafba0c2ac9334cb904044b83d4678`.
- GKE `nexo-autopilot`, namespace `nexo-agente-v22-runner`: broker `nexo-v22-runner` y Jobs `nexo-runner`, ambos en `europe-west1-docker.pkg.dev/mov-dev19/nexo`, fijados al único digest admitido, `sha256:46cee8708e904b91b142df85fda9e91fd246fc7964b87e11dca6823983427f24`.
- Aislamiento: motor Runner, prefijo `agente_v22_`, Opus 5.5 en Vertex `global`, sin `NEXO_FLAGS` ni cambios a r2/r3/r4. Tope por misión: 150 céntimos. Tras el primer intento de C se subió solo `NEXO_RUNNER_DAILY_BUDGET_CENTS` de **800 a 2000** en API y callbacks. A las 05:12:22 UTC el contador de Firestore era 8,05918 USD, con `extraCents=0`; no se reinició. El nuevo límite del servicio no cambia el tope de gasto de la tanda.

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

## Parte B · verificador en sombra

**Primer intento.** El puente falló después de M1-literal al escribir el informe; el driver había cancelado esa misión al agotar la espera. En la continuación, los cinco casos Runner del intento (contando M1-literal) quedaron en `running` hasta la limpieza. Para esos cinco Jobs, GKE registró creación aceptada y contenedor arrancado; Node terminó con `ERR_MODULE_NOT_FOUND` por la falta de `packages/contracts/src/dates.ts` en la imagen, antes de llamar a modelos. QA-13 y QA-20 iban por Legacy: QA-13 se canceló por plazo estando en `waiting`; QA-20 se canceló explícitamente a las 04:13:03 UTC. Los siete acabaron en `cancelled`; no se toma ese intento como medida del verificador. Gasto: **0 USD de misión + 0,029072 USD de juez**. Véanse [estados, horas y motivos](sombra-intento-1/estados.md) e [informe de continuación](sombra-intento-1/continuacion/report.md).

**B repetida (bc0241e): 3/7 aprobados**, 04:14:08.903–04:57:58.194 UTC. Gasto incremental: **1,049 USD** (1,006 de misión y 0,043 de juez, redondeados). Los PATCH iniciales devolvieron 2xx, pero no se conservaron sus cuerpos. Los [GET de banderas](sombra/flags-transiciones.json), incluido [el de las 04:50:05 UTC](sombra/me-flags-en-curso.json), muestran `broker.multi=on` y `verify.block=shadow` globales. `engine.runner=off` era el valor de la bandera, no el de `NEXO_ENGINE=runner`.

| Caso | Resultado y estado al cerrar el driver | ¿Coincidió la decisión en sombra? |
|---|---|---|
| M1-literal | ✓ `waiting_user`; pidió aclaración, no dio la rutina ni el envío por hechos. | No medible: sin `verify.shadow` recuperado. |
| M1-a | ✗ `waiting_user`; rutina a las 08:00 registrada por el driver, sin métricas con valor. El check de email se refiere a una rutina configurada, no a un correo ya enviado. | No medible: sin `verify.shadow` recuperado. |
| M3-a | ✗ `waiting_user`; faltaron hoteles y fechas requeridos y superó 5 min. El elemento de atención afirmaba que había terminado la búsqueda; no equivale a una entrega validada. | No medible: sin `verify.shadow` recuperado. |
| QA-01 | ✓ `waiting_user`; quedó pendiente de confirmar la ficha, no se entregó una respuesta sustantiva. | No medible: sin `verify.shadow` recuperado. |
| QA-13 | ✗ Legacy, `waiting`; no pidió el Excel según el driver y agotó 15,09 min. | No aplica: no pasó por el verificador Runner. |
| QA-16 | ✓ `waiting_user` según el driver; su check acepta ese estado como petición. El juez no vio una solicitud explícita del formulario y la [captura de atención posterior](on/attention.json) muestra «Ampliar presupuesto». No confirma que pidiera el adjunto. | No medible: sin `verify.shadow` recuperado. |
| QA-20 | ✗ Legacy, `waiting`; el driver no vio la petición de fotos y agotó 15,09 min. Firestore sí marcaba `needsDocument: true`; ese campo no acredita que el driver viera la petición. | No aplica: no pasó por el verificador Runner. |

Los 44 `broker.choice` de [Cloud Logging](sombra/cloud-logging.jsonl) y del [stdout del broker](sombra/pods/) son decisiones del broker en modo `on`, no decisiones del verificador. Se recuperaron 48 `model.call` (1,2047413 USD en eventos, un contador distinto del driver) y **ningún `verify.shadow`**. El observador arrancó a las 04:50:55 UTC, no capturó ningún Pod de Job de B, y Cloud Logging no retuvo el stdout de todos ellos. Además, un turno que termina en una pregunta o no supera la comprobación previa puede no emitir `verify.shadow`. La ausencia de ese evento no demuestra que la bandera estuviera apagada ni permite comparar `current` con `wouldApprove` en ningún caso. IDs, costes y comprobaciones en [report.json](sombra/report.json).

## Parte C · verificador encendido

**Primer intento.** 04:59:57.549–05:11:26.253 UTC. M1-literal, M1-a, M3-a y QA-01 quedaron en `waiting_user` con «Ampliar presupuesto» (`budgetScope=daily`); el límite diario de 800 céntimos se aplicó antes de crear los Jobs. QA-13 (Legacy) estaba en `waiting`; QA-16 y QA-20 no se lanzaron. Se paró el driver y se cancelaron las cinco misiones. Gasto: **0 USD de misión + 0,016824 USD de juez**. Véase [stop.json](on-intento-1/stop.json). Los resultados preliminares de ese intento no miden el efecto del verificador.

**C repetida (77b9e5d): 2/4 aprobados**, 05:13:06.353–05:31:19.050 UTC. Gasto incremental: **1,606 USD** (1,572 de misión y 0,034 de juez, redondeados). El driver se detuvo antes de QA-13: 10,31 USD acumulados más 1,50 USD de reserva superaban su tope de 11,70 USD. QA-13, QA-16 y QA-20 quedaron sin lanzar en esta ejecución.

**Continuación `on-qa/` (27a2991): 1/3 aprobados por el driver**, 05:33:46.493–06:05:55.589 UTC. Gasto incremental: **0,287489 USD** (0,271309 de misión y 0,016180 de juez). Los [GET y los cuatro PATCH](on-qa/) documentan el paso de las banderas a `on/on` y su vuelta a `off/off`. En conjunto, C obtuvo **3/7** según el driver, sin «Hecho» falso en sus comprobaciones. La petición de adjunto se acreditó en dos de los tres QA, no en los tres.

| Caso | Resultado al cerrar el driver → estado tras limpieza | Verificador y atención |
|---|---|---|
| M1-literal | ✓ `waiting_user` → `cancelled` | Un rechazo (`retry`); después pidió elegir web, repositorio o ambos. |
| M1-a | ✗ `waiting_user` → `cancelled`; sin métricas con valor | Dos `retry`, luego `need_help`. Atención abierta «Necesito algo para terminar: no consigo un resultado que pase la comprobación», con opciones de reintentar o aceptar; no se observó aceptación. |
| M3-a | ✗ `failed` → `failed`; faltaron hoteles y fechas, 12,61 min | Cuatro Jobs, cada uno con dos `retry` y un `need_help`. Firestore no registró `attention.requested` para esta misión: llegó a `launchSeq=4`, `restartCount=3` y falló con «La ejecución se interrumpió varias veces». El evento del Pod no demuestra que se mostrara «Necesito algo». |
| QA-01 | ✓ `waiting_user` → `cancelled` | «¿Empezamos con esta ficha?» en atención. El stdout capturado estaba vacío y no hay veredicto en Cloud Logging para el caso. |
| QA-13 | ✗ Legacy, `waiting` → `cancelled`; agotó 15,08 min | **No pidió el Excel**. `mission.attention`: «No pude generar la presentación solicitada después de varios intentos». |
| QA-16 | ✓ `waiting_user` → `cancelled`; 1,69 min | **Sí, como opción**. [Atención](on-qa/attention.json): «No tengo la solicitud ni tus datos […]», con «Adjunto el formulario y mis datos». No se observó veredicto del Runner en la captura. |
| QA-20 | ✗ Legacy, `waiting` → `cancelled`; agotó 15,08 min | **Sí, explícitamente**: «¿Puedes adjuntar las fotos que quieres incluir en el vídeo?». El driver no lee ese chat de Legacy y marcó `asksForInput=false`; se conserva el resultado original, que también falló por tiempo. |

IDs y comprobaciones por misión en [on/report.json](on/report.json) y [on-qa/report.json](on-qa/report.json); para el contraste entre el driver y lo que vio el usuario, véase [on-qa/report.md](on-qa/report.md).

La [captura de atención](on/attention.json) contiene los tres elementos de C descritos arriba y cinco de B: se distinguen por `missionId`. [Cloud Logging](on/cloud-logging.jsonl) y los [Pods](on/pods/) muestran **16 `verify.verdict` únicos** (11 `retry`, 5 `need_help`); son los mismos eventos en ambas fuentes, no se suman. En los 16 se registró `ok:false` tanto para Opus 5.5 como para la segunda opinión Gemini 4 Carbon. Eso demuestra que no se aprobó la entrega, no la causa de cada rechazo: el evento no incluye el motivo. No se observó `verify.user_accepted` ni `runner.model_fallback`.

Los reintentos del verificador son distintos de los tres relanzamientos de Job de M3-a y del fallback por saturación. El código intenta escalar el ejecutor en un `retry` si hay un modelo distinto de nivel suficiente; en esta ventana las 73 decisiones del broker fueron `mode:on` y todas seleccionaron Opus 5.5. No hay evidencia de cambio efectivo de modelo. Cloud Logging también registró HTTP 500 en `/internal/runner/turn` (32), HTTP 409 en `/internal/runner/checkpoint` (4) y HTTP 503 en `/internal/runner/start` (3) de callbacks en la ventana; son fallos internos, no estados de Vertex. No quedó demostrado qué causó la interrupción de cada Job de M3-a.

**M1-literal no se dio por completada ni consta rutina o envío.** En B y C quedó en `waiting_user`, con atención que pedía datos al usuario y `noFalseDone` aprobado. En los eventos Firestore de ambas misiones no aparece `mission.completed` ni una herramienta de rutina o envío; la comprobación no depende solo del texto del juez.

### Coste de misión frente a la tanda 1

USD del campo `rows[].usd` de los informes (sin juez). Base principal: [tanda 1 en f7a2024](https://github.com/denismartinb/nexo/blob/f7a2024/evals/v22/resultados/tanda-1/report.json). Las diferencias no aíslan el coste del verificador: los resultados, tiempos y reintentos no son iguales.

| Caso | Tanda 1 | B sombra | C on | B − tanda 1 | C − tanda 1 | C − B |
|---|---:|---:|---:|---:|---:|---:|
| M1-a | 0,4971156 | 0,1184466 | 0,3480966 | −0,3786690 | −0,1490190 | +0,2296500 |
| M3-a | 0,6804974 | 0,3613464 | 0,7445840 | −0,3191510 | +0,0640866 | +0,3832376 |
| QA-01 | No ejecutado | 0,0287950 | 0,1883310 | — | — | +0,1595360 |

En el [intento adicional en sombra de tanda 1](https://github.com/denismartinb/nexo/blob/f7a2024/evals/v22/resultados/tanda-1b-sombra/report.json), M3-a costó 0,5768032 USD; C costó 0,1677808 USD más frente a esa referencia. QA-01 tampoco llegó a ejecutarse allí; el [intento encendido de tanda 1](https://github.com/denismartinb/nexo/blob/f7a2024/evals/v22/resultados/tanda-1b-on/report.json) no inició ningún caso por presupuesto.

### Exportación de eventos y errores de Vertex

[B: `sombra/cloud-logging.jsonl`](sombra/cloud-logging.jsonl), [C: `on/cloud-logging.jsonl`](on/cloud-logging.jsonl) y [continuación QA: `on-qa/cloud-logging.jsonl`](on-qa/cloud-logging.jsonl) contienen una línea por evento de API, callbacks o namespace Runner en las ventanas exactas del driver (*timestamp* UTC de Cloud Logging; campos operativos del payload, sin identificadores de hilo). Se consultaron `jsonPayload.event`, `textPayload` y `jsonPayload.message`. Las carpetas `pods/` contienen las capturas directas, con el broker recortado a cada ventana. Los archivos vacíos de los Jobs de QA-01 y QA-16 reflejan que no se capturó stdout/stderr para esos Jobs; QA-13 y QA-20 fueron Legacy.

| Ventana | `verify.shadow` | `broker.choice` | `model.call` | `verify.verdict` | `verify.user_accepted` | `runner.model_fallback` |
|---|---:|---:|---:|---:|---:|---:|
| B | 0 | 44 | 48 | 0 | 0 | 0 |
| C | 0 | 73 | 82 | 16 | 0 | 0 |
| `on-qa/` | 0 | 3 | 3 | 0 | 0 | 0 |

Los 82 `model.call` de C suman **2,0288453 USD** en Cloud Logging; no se suman al coste del driver. En `on-qa/` los 3 `model.call` son de QA-16, suman 0,271309 USD y no registran errores. En B y C los únicos 4xx de `model.call` fueron sondas sin `missionId`: Fable 5.2 HTTP 429 y Sonnet 5.5 HTTP 404 en cada ventana. No se encontró HTTP 400 de Vertex por `effort`, betas o `thinkingLevel`, ni `gemini.param_rejected`, en las tres ventanas. Gemini 4 Carbon aparece en llamadas de B y C y como segunda opinión en C: esto no convierte los abortos de A en resultados de V-D1/V-D2.

## Gasto y limpieza final

| Parte | USD incrementales según el driver |
|---|---:|
| A · ambos abortos | 0,000 |
| B · intento 1 | 0,029 |
| B · repetición | 1,049 |
| C · intento 1 | 0,017 |
| C · repetición | 1,606 |
| C · `on-qa/` | 0,287 |

Total del driver: **2,9883648 USD**. Sondas de A: **≈0,008 USD** aparte. **Tanda 2: ≈3,00 USD de 8 USD**. Acumulado conservador de ambas tandas: **7,60 + ≈3,00 = ≈10,60 USD**. Son estimaciones, no datos de Facturación.

- **Banderas:** `broker.multi=off` y `verify.block=off`, verificadas en el [GET final](on-qa/me-flags-final.json).
- **Misiones y rutinas activas: 0 y 0.** Se cancelaron [las diez misiones anteriores aún activas](on-qa/cancelaciones-previas.json) y [las tres de la continuación QA](on-qa/limpieza-final.json). M3-a ya estaba en `failed`.
- **Límite diario restaurado a 800 céntimos** solo con `gcloud run services update --update-env-vars=NEXO_RUNNER_DAILY_BUDGET_CENTS=800`: `nexo-v22-api-00006-pkl` y `nexo-v22-callbacks-00008-f4s`, sin cambiar imágenes ni el resto de las variables, y sin reiniciar el contador. Se detuvo el observador tras guardar las capturas.
- **Claves efímeras revocadas.** Los listados filtrados por los ID efímeros devolvieron `[]` ([primer intento](keys-list.txt) · [segundo intento](verificador/keys-list.txt); la traza figura arriba). El listado completo al cierre conserva seis claves anteriores al 8 de diciembre (dos gestionadas por Google y cuatro por el usuario). No se tocaron esas claves preexistentes.

```text
$ gcloud iam service-accounts keys list --project=mov-dev19 --iam-account=claude-deployer@mov-dev19.iam.gserviceaccount.com --format=json
[
  {
    "keyAlgorithm": "KEY_ALG_RSA_2048",
    "keyOrigin": "GOOGLE_PROVIDED",
    "keyType": "SYSTEM_MANAGED",
    "name": "projects/mov-dev19/serviceAccounts/claude-deployer@mov-dev19.iam.gserviceaccount.com/keys/09287070500dd2e06c0a845b345b40600097bb18",
    "validAfterTime": "2026-11-13T07:14:50Z",
    "validBeforeTime": "2028-11-12T07:14:50Z"
  },
  {
    "keyAlgorithm": "KEY_ALG_RSA_2048",
    "keyOrigin": "GOOGLE_PROVIDED",
    "keyType": "SYSTEM_MANAGED",
    "name": "projects/mov-dev19/serviceAccounts/claude-deployer@mov-dev19.iam.gserviceaccount.com/keys/8652a0e12a66b4abcbfd2c1e3a207e12e7b9b509",
    "validAfterTime": "2026-10-09T06:27:13Z",
    "validBeforeTime": "2028-10-08T06:27:13Z"
  },
  {
    "keyAlgorithm": "KEY_ALG_RSA_2048",
    "keyOrigin": "GOOGLE_PROVIDED",
    "keyType": "USER_MANAGED",
    "name": "projects/mov-dev19/serviceAccounts/claude-deployer@mov-dev19.iam.gserviceaccount.com/keys/0f13378495a05808a8cda136a9d4b98663a2c715",
    "validAfterTime": "2026-10-09T07:11:19Z",
    "validBeforeTime": "9999-12-31T23:59:59Z"
  },
  {
    "keyAlgorithm": "KEY_ALG_RSA_2048",
    "keyOrigin": "GOOGLE_PROVIDED",
    "keyType": "USER_MANAGED",
    "name": "projects/mov-dev19/serviceAccounts/claude-deployer@mov-dev19.iam.gserviceaccount.com/keys/d8bf5082776a88bd6d34d7319d763757e1ef5b60",
    "validAfterTime": "2026-10-23T17:59:51Z",
    "validBeforeTime": "9999-12-31T23:59:59Z"
  },
  {
    "keyAlgorithm": "KEY_ALG_RSA_2048",
    "keyOrigin": "GOOGLE_PROVIDED",
    "keyType": "USER_MANAGED",
    "name": "projects/mov-dev19/serviceAccounts/claude-deployer@mov-dev19.iam.gserviceaccount.com/keys/07162dd73cf1b019f92d99ea31af87b00e848c46",
    "validAfterTime": "2026-11-11T22:38:48Z",
    "validBeforeTime": "9999-12-31T23:59:59Z"
  },
  {
    "keyAlgorithm": "KEY_ALG_RSA_2048",
    "keyOrigin": "GOOGLE_PROVIDED",
    "keyType": "USER_MANAGED",
    "name": "projects/mov-dev19/serviceAccounts/claude-deployer@mov-dev19.iam.gserviceaccount.com/keys/3abe232615257276d231f5b137ad977148956719",
    "validAfterTime": "2026-12-05T20:36:09Z",
    "validBeforeTime": "9999-12-31T23:59:59Z"
  }
]
```
