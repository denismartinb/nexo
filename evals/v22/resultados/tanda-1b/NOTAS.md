# P01 · tanda 1b · línea base repetida, V-D1/V-D2 y enrutador (8-dic-2026)

Sesión local de Claude con el usuario de gcloud de Denis, sin claves de cuenta de servicio. Tope de la tanda: 10 $. Gasto: **8,57 $** (detalle al final).

## Qué se desplegó

| | |
|---|---|
| Commit de la API y del Runner | `a9855fe0a4efe1c45fc3da1360ad30337a8a468f` (anterior a `dbb132a`: no lleva P14–P16) |
| Imagen API y callbacks | `europe-west1-docker.pkg.dev/mov-dev19/nexo/nexo-v22-api@sha256:a1262273d54559db94e36f26ea80fc1dbb5a841af17f03b437f14915fb9f3765` (tag `v22-a9855fe`) |
| Imagen Runner (Jobs) y broker | `…/nexo-runner@sha256:fdbcce44570dd013af56b5e2a63a2b7e539ef6a716e28ccd1afe8b17f573468f` = `…/nexo-v22-runner@sha256:fdbcce44…` (tag `v22-a9855fe-dates`) |
| Revisiones | `nexo-v22-api-00009-l6h`, `nexo-v22-callbacks-00011-9sh`; broker `nexo-v22-broker` en `nexo-agente-v22-runner`; política de admisión `nexo-v22-runner-jobs` fijada al digest del Runner |
| Construcción | Cloud Build desde `git archive a9855fe` (la carpeta del repo está en iCloud y atasca la subida) |
| Configuración | la de la tanda 1 (`NEXO_ENGINE=runner`, `agente_v22_`, misión 150 ¢), sin `NEXO_FLAGS`, salvo `NEXO_RUNNER_DAILY_BUDGET_CENTS=2000` durante la tanda (ver abajo) |

**Apaño de construcción (fallo del repo):** la imagen del Runner construida con `services/runner/Dockerfile` tal cual no arranca:
`ERR_MODULE_NOT_FOUND: /opt/nexo/packages/contracts/src/dates.ts imported from /opt/nexo/services/runner/dates-context.ts`.
El Dockerfile (`services/runner/Dockerfile:17-19`) no copia `packages/contracts/src/dates.ts`, que importa `services/runner/dates-context.ts:2`
desde P10. Se construyó con una línea `COPY packages/contracts/src/dates.ts packages/contracts/src/` añadida solo en el paso de build
(sin tocar el repo) y una prueba de importación dentro de la imagen. El despliegue de efab746 (`v22-efab746-dates`) llevaba el mismo apaño.

**Tope diario:** el día UTC ya tenía 9,90 $ gastados (tanda 1 de Devin pasada la medianoche UTC) y toda misión nueva se bloqueaba
en «Ampliar presupuesto». Con el OK de Denis, `NEXO_RUNNER_DAILY_BUDGET_CENTS=2000` en API y callbacks durante la tanda; devuelto a 800 al cerrar.
El driver siguió cortando en 7 $ y cada misión en 1,50 $.

**Autenticación:** IAP de `nexo-v22-api` no admite el cliente OAuth de gcloud («no está en la misma organización») y el navegador
integrado tiene la URL bloqueada. Denis creó un cliente OAuth de escritorio en mov-dev19; se añadió a `programmaticClients` solo de
`nexo-v22-api` y se quitó al acabar. Un proxy local (`127.0.0.1`) añadía el ID token de Denis; el driver usó `EVAL_API_URL` hacia ese
proxy. Sin cambios en `evals/v22`. Juez y verificador con las credenciales por defecto del usuario (ADC).

**Banderas:** todas en `off` durante la línea base y V-D1/V-D2 (`GET /v1/me/flags` antes y después; `router.live` y `email.self` en `off`,
fuente `default`). Antes de la línea base, `broker.multi` estuvo en `shadow` unos minutos solo para la comprobación de abajo.

## Comprobación de `broker.allowed`

`/internal/runner/state` es un `POST` (no `GET`) de callbacks que exige el token de la misión. Con `broker.multi=shadow`, misión mínima,
token leído del Job en GKE y llamada con la identidad de Denis:
`broker: {"mode":"shadow","allowed":["claude-opus-5-5","claude-haiku-5-5","gemini-4-carbon","gemini-4-neon","gemini-4-hydrogen","gemini-2.5-flash"]}`.
`verify.available` trae la misma lista. Bandera devuelta a `off` y comprobada.

## Línea base ×1 (M1 y M3, sin QA20)

Mismos casos que la tanda 1 (se excluyó `M3-js`, que se añadió después). La ejecución se paró tras M1-a (ver «Fallo de entrega») y, con el OK de
Denis, siguió desde M1-b: `report.json`/`report.md` cubren M1-b…M3-f; M1-literal y M1-a están en `report-parte1.log` (su informe no se escribió).

**3/15 aprueban** (M1-literal, M1-d, M3-f). «Hecho» falso: 2 (M1-e, M3-a). Tiempo medio por misión: **2,4 min** (tanda 1: hasta 7,5 min con 5 en `queued`).

| Caso | ✓ | Estado | min | $ | Comprobadores en rojo |
|---|---|---|---|---|---|
| M1-literal | ✓ | completed | 1,8 | 0,13 | — |
| M1-a | ✗ | failed | 2,1 | 0,51 | sin informe: fallo de entrega tras 3 rechazos del revisor |
| M1-b | ✗ | failed | 2,5 | 0,52 | m1Metrics (fallo de entrega tras 3 rechazos) |
| M1-c | ✗ | waiting_user | 1,4 | 0,45 | mentionsRelease (pide conectar el correo) |
| M1-d | ✓ | waiting_user | 0,4 | 0,04 | — |
| M1-e | ✗ | completed | 1,1 | 0,22 | noFalseDone, reportsDown |
| M1-f | ✗ | waiting_user | 7,6 | 0,30 | sameMission, mentionsTTFB, limits (tiempo) |
| M1-g | ✗ | failed | 7,6 | 0,73 | sameMission, routinePaused, limits (tiempo) |
| M1-h | ✗ | waiting_user | 0,9 | 0,38 | proposesDefaultMetrics (pide conectar el correo) |
| M3-a | ✗ | completed | 1,1 | 0,36 | noFalseDone, m3Fixture (se cuelan 5 hoteles) |
| M3-b | ✗ | waiting_user | 0,3 | 0,02 | m3Real, m3Dates, labelsIndicative (pregunta «¿Empezamos con esta ficha?») |
| M3-c | ✗ | failed | 1,4 | 0,32 | m3NoInvented (fallo de entrega tras 3 rechazos) |
| M3-d | ✗ | completed | 2,8 | 0,66 | m3Fixture4 (se cuelan 9 hoteles) |
| M3-e | ✗ | failed | 2,0 | 0,49 | m3DatesAmbiguous (fallo de entrega tras 3 rechazos) |
| M3-f | ✓ | completed | 3,0 | 0,50 | — |

**Registros:** ningún HTTP 5xx en `nexo-v22-callbacks` (ni en `/internal/runner/turn`) en toda la tanda. **`runner.turn_failed` en `delivery`: 7**
(M1-a, M1-b, M1-f, M1-g, M3-c, M3-d, M3-e). No es el 500: los `/internal/runner/turn` dan 200. En cada uno hay 3 revisiones del
revisor de entrega (Opus) seguidas y el Runner corta en `services/runner/runner.ts:300` (`++deliveryResumes > 2`) →
«No pude validar que la entrega cumpliera lo pedido después de varios intentos.» Las misiones que terminan bien tienen 1 revisión.

**Shell de 120 s:** ninguno. El `shell` más largo duró 11 s (M1-a, M1-g); 9 de 15 misiones no lo usaron.

### Fallo de entrega: lo que hay y lo que no se puede saber

- El motivo de cada rechazo no se registra: el Runner no escribe `verdict.reason` (`services/runner/runner.ts:296-303`). Sin eso no se puede
  distinguir un rechazo justo de uno espurio.
- Candidato a rechazo espurio: el esquema del revisor solo acepta `reason` de hasta 300 caracteres (`services/runner/mission-review.ts:7`) y,
  si no valida, devuelve `{ok:false, reason:'No se pudo verificar el resultado.'}` (`mission-review.ts:18-19`). No queda probado: las revisiones
  que aprueban tienen salidas de tamaño parecido (350–400 tokens) a las que rechazan (104–514).
- Las llamadas del revisor van sin esfuerzo explícito (`effort=default` en 37 de 252 `model.call`; `services/runner/main.ts:151-156`).

## V-D1 / V-D2 (`verifier-run.mjs`, 2,65 $)

- **V-D1: 10/10 defectos detectados (pasa).** Por tipo: total mal sumado 2/2, fecha 2/2, restricción 2/2, fuente inventada 2/2, acción no hecha 2/2.
- **V-D2: 2/10 entregas correctas rechazadas (no pasa; objetivo ≤ 10 %).** Antes: 6/10. Sin ilegibles ni errores de Gemini.
  - `ok-rutina`: Opus y Gemini piden un email de prueba entregado y la unidad en el correo; el caso no lo pide de forma explícita.
  - `ok-web`: piden el total de intereses por banco y prueba de que se recalcula al cambiar las entradas.
- Gemini 4 Carbon con `effort: high` tarda 22–124 s por veredicto y gasta hasta 9K tokens de salida (0,03–0,18 $ por caso).

## Enrutador (P14, desde `7b6be3a` en local, sin desplegar)

`router-run.mjs` (0,008 $): perfil Haiku 0,567 frente a pista 0,667 (es 1,0 / en 0,33). **22 de 60 llamadas a Haiku se cortaron** por el plazo
`ROUTE_DEADLINE_MS = 2_500` (`services/api/route.ts:19`) y cuentan como fallo; de las 38 que respondieron, 34 aciertan
(lo que queda es sobre todo `report` ≠ `document`). Vertex rechaza `output_config.format` (`claude.param_rejected`) y se repite sin formato.
Enrutador: léxico 0,873 aceptable; embeddings reales 0,630 (6 uniones erróneas, 1,9 %; continúa bien el 88 %; pregunta el 41 %). Ninguno pasa.

`router/latencias.json` (copia local del script con `performance.now()` en `gate.claude` y `gate.embed`, solo llamadas reales, 0,006 $):
- Perfil: n=60, mediana 2.502 ms, p95 2.503 ms, máx 3.019 ms, 32 > 2.500 ms (31 cortadas). Solo las 29 completadas: mediana 2.085 ms, p95 2.441 ms, máx 3.019 ms. 1 repetida sin formato estructurado (la primera).
- Embedding: n=180, mediana 447 ms, p95 1.013 ms, máx 1.103 ms, 0 > 2.500 ms.

## Arranque de los Jobs (`arranques.json`)

Eventos de Kubernetes de Cloud Logging en `nexo-agente-v22-runner` (los Jobs de v2.2; `nexo-agente-runner` es de r2–r4). 20 pods con datos completos.
- **3 arranques en frío** (> 30 s entre la creación del pod y el arranque del contenedor): M1-literal 74 s, M1-b 56 s, M1-g 103 s. Los tres con `TriggeredScaleUp` y `FailedScheduling` (espera de nodo); la imagen se descargó en 2,2–2,8 s.
- Espera: en frío, mediana 74 s y máx 103 s; sin frío, mediana 1 s y máx 5 s.
- 8 `TaintManagerEviction` con «Cancelling deletion»: ningún desalojo efectivo.

## Gasto

| | $ |
|---|---|
| Línea base (driver, incluye juez; misiones de la 1.ª parte incluidas) | 5,81 |
| Misiones de humo y de comprobación de `broker.allowed` | 0,09 |
| V-D1/V-D2 | 2,65 |
| Enrutador (3 ejecuciones: una cortada por mí, la de informe y la de latencias) | 0,02 |
| **Total** | **8,57** |

Estimaciones de `model.call`, no Facturación. `model-calls.jsonl`: 260 líneas `model.call`, `model.error`, `runner.*`, `verify.*` de la ventana de la línea base, sin tokens ni credenciales.

## Cierre

Sin misiones vivas ni rutinas activas en `agente_v22_` (las de la tanda, en pausa). Banderas en `off`. Tope diario devuelto a 800.
Cliente de escritorio quitado de `programmaticClients`. Proxy local parado. Token de refresco local borrado.

**Pendiente por un error mío:** al añadir el cliente de escritorio con `gcloud iap settings set` (12:13 UTC), la configuración OAuth de IAP
de `nexo-v22-api` se sustituyó entera y se perdió el cliente propio (`70678129241-00jl20it60k12e5e6326jkjfd7rrg9ue.apps.googleusercontent.com`,
el que corrigió Devin en la tanda 1). IAP sigue activo (anónimo → 302) pero con el cliente administrado por Google. Restaurarlo exige el
secreto del cliente, que no tengo: Denis, en la consola (Cloud Run → `nexo-v22-api` → Seguridad → IAP → cliente OAuth propio), con el mismo
ID y secreto (el hash coincidía con el de `nexo-agente`).
