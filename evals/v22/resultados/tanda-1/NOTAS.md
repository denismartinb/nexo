# P01 · tanda 1 · bloqueada antes del despliegue

Commit previsto: `4b2a57d733084a832beaac807f45dfa780031db3`, último `HEAD` observado de `claude/zealous-mayer-ptvxdx`. No se desplegó ningún commit ni se modificó código. Entorno previsto: `mov-dev19` / `europe-west1`, API y callbacks nuevos de Cloud Run, broker nuevo y Jobs en GKE `nexo-autopilot`, colecciones `agente_v22_`. Configuración prevista, no aplicada: `NEXO_ENGINE=runner`, `NEXO_COLLECTION_PREFIX=agente_v22_`, `NEXO_RUNNER_MISSION_BUDGET_CENTS=150`, `NEXO_RUNNER_DAILY_BUDGET_CENTS=800`, `NEXO_RUNNER_BALANCED_MODEL=claude-opus-5-5`, `NEXO_ANTHROPIC_VERTEX_LOCATION=global`, sin `NEXO_FLAGS`.

## RBAC de GKE verificado

- `nexo-agente-v22-runner` respondió `200 Active`. Ambos roles y ambos RoleBindings respondieron `200`: `nexo-v22-api-jobs` permite `get/delete`; `nexo-v22-callbacks-jobs` permite `create/get/delete`. Las vinculaciones contienen los correos e IDs numéricos de las dos SA verificadas en IAM.
- Las dos identidades tienen `roles/container.clusterViewer` condicionado a `nexo-autopilot`. `claude-deployer` tiene `iam.serviceAccounts.actAs` sobre ambas. Sondas Cloud Run bajo las dos SA reales comprobaron con `SelfSubjectAccessReview` (HTTP 201) que API permite `get/delete` y no `create`, y callbacks permite `create/get/delete`. No se crearon Jobs de misión en GKE.
- No se usó el namespace compartido `nexo-agente-runner`: su política de admisión fija otro entorno a un único digest. v2.2 tiene políticas propias, descritas abajo.

## Auditoría de permisos · P01 y P08

- **Runtime:** las dos SA reales, autenticadas con tokens del servidor de metadatos de Cloud Run, crearon, leyeron y eliminaron un documento sintético en `nexo/agente_v22_iam_probe` (200 en cada operación). Ambas obtuvieron `cloudtasks.tasks.create` en `nexo-v22-runner` y `nexo-v22-automations` y `aiplatform.endpoints.predict` (200 / `true`); no se encolaron tareas ni se hicieron inferencias.
- **Despliegue, verificador y registro:** `claude-deployer`, usando una clave efímera, confirmó `run.services.create/update/setIamPolicy`, `cloudbuild.builds.create/get`, lectura/escritura del repositorio Artifact Registry `nexo` y `aiplatform.endpoints.predict` para el juez y `verifier-run.mjs`. No tiene acceso al repositorio alternativo `nexo-agente`; puede publicar las imágenes v2.2 en `nexo` con tags nuevos. Se crearon, ejecutaron y borraron cuatro Jobs temporales de Cloud Run, y sus registros se leyeron realmente con `gcloud logging read`. El código del verificador apunta a `locations/global` para Anthropic y Gemini; las sondas comprobaron IAM, no la cuota ni la disponibilidad de los modelos.
- **IAP y banderas:** verificado `roles/iap.httpsResourceAccessor` a nivel de proyecto para el titular de pruebas confirmado por Denis. `PATCH /v1/flags` exige `ownerVerified` en remoto para `broker.multi` y `verify.block`. El bloqueo actual se detalla abajo.
- **Artefactos:** el bucket `gs://mov-dev19-nexo-v22-artifacts` y su política IAM respondieron `200` en la última comprobación. Está en `EUROPE-WEST1` con acceso uniforme, y ambas SA v2.2 tienen `roles/storage.objectUser` sin condición.
- **Facturación:** no se encontró un dataset de exportación de costes en el proyecto visible. Denis dejó Facturación fuera; cuando se ejecute la tanda, se informará el gasto estimado de `model.call`, no el cargo real.

## Despliegue v2.2 en dev19

- Fuente: `4b2a57d733084a832beaac807f45dfa780031db3`. API y callbacks usan `europe-west1-docker.pkg.dev/mov-dev19/nexo/nexo-v22-api@sha256:a41c441299a5260aef2c93a2cb0d18b549411af564a57d3fd31b323962db2515`.
- Servicios en `mov-dev19/europe-west1`: [nexo-v22-api](https://nexo-v22-api-70678129241.europe-west1.run.app/), [nexo-v22-callbacks](https://nexo-v22-callbacks-70678129241.europe-west1.run.app/) y [nexo-eval-fixtures](https://nexo-eval-fixtures-70678129241.europe-west1.run.app/) (público, máximo dos instancias).
- API y callbacks: `NEXO_ENGINE=runner`, `NEXO_FIRESTORE_DATABASE=nexo`, `NEXO_COLLECTION_PREFIX=agente_v22_`, `NEXO_RUNNER_MISSION_BUDGET_CENTS=150`, `NEXO_RUNNER_DAILY_BUDGET_CENTS=800`, `NEXO_RUNNER_BALANCED_MODEL=claude-opus-5-5`, `NEXO_ANTHROPIC_VERTEX_LOCATION=global`, sin `NEXO_FLAGS`. Cola `nexo-v22-runner` para el Runner y `nexo-v22-automations` para automatizaciones y misiones; ambas en estado `RUNNING`.
- `NEXO_RUNNER_ARTIFACT_BUCKET=mov-dev19-nexo-v22-artifacts`; `NEXO_OUTPUT_BUCKET=nexo-agente-artifacts-v22-mov-dev19` con `roles/storage.objectUser` para ambas SA. El nombre del primer bucket no cumple la validación de `GcsSiteObjects` como bucket de salidas y, al usarlo para ambos, callbacks falló al arrancar con `ZodError`. El segundo bucket permite arrancar sin cambiar el producto ni leer del bucket de otro entorno.
- GKE: `NEXO_RUNNER_NAMESPACE=nexo-agente-v22-runner`; broker `nexo-v22-broker` (una réplica lista), identidad vinculada a la SA de callbacks, TLS y políticas propias de red y admisión. El Runner y el broker fijan el digest `sha256:e5aaa24819a639e6541f9651c12325840b51a0e104cf2f4792111c60de2e0c66` de `europe-west1-docker.pkg.dev/mov-dev19/nexo/nexo-v22-runner`. No se creó ningún Job de misión.
- Fixtures: `/caida` → 503; la ficha de La Lumbre → 200 y `60,50 €`. `/healthz` devuelve 404 de Google en las dos URL públicas: es una ruta reservada por el frontend de Cloud Run, no un fallo del fixture. El mismo handler local devuelve `HTTP 200 ok`. Callbacks privados: el GET anónimo a `/internal/claude/health` devuelve 403 en Cloud Run; contra la imagen local devuelve 404. No se habilitó acceso anónimo.

## IAP corregido · falta iniciar sesión en Chrome

Los GET de `iapSettings` de `nexo-agente`, `nexo-api` y `nexo-v22-api` devolvieron HTTP 200. El cliente de v2.2 carecía del sufijo `.apps.googleusercontent.com`, presente en ambos servicios de referencia. El hash del secreto de v2.2 coincidía con el de `nexo-agente`; ninguno tenía `loginHint` ni `programmaticClients`. El PATCH sin `updateMask` corrigió el ID solo en v2.2 (HTTP 200, confirmado por GET). El GET anónimo de `/v1/health` devuelve HTTP 302 a Google con `client_id=70678129241-00jl20it60k12e5e6326jkjfd7rrg9ue.apps.googleusercontent.com` y la misma URI de redirección que ambos servicios de referencia:

```text
https://iap.googleapis.com/v1/oauth/clientIds/70678129241-00jl20it60k12e5e6326jkjfd7rrg9ue.apps.googleusercontent.com:handleRedirect
```

Chrome ya no muestra `redirect_uri_mismatch`: llega al selector de Google para Movistar Studio. La cuenta de Denis aparece como `Signed out` y, al seleccionarla, Google pide autenticación. Dejé Chrome ahí. No hay sesión IAP autenticada para la tanda y no se extrajeron cookies ni tokens. No hace falta editar el cliente OAuth en la consola.

## Evaluación y coste

No se autenticó ninguna petición al API de Nexo. Para desplegar y comprobar GKE e IAM se usó OAuth Bearer con claves efímeras de `claude-deployer`, mantenidas en memoria. No hay diff del driver ni llamadas de evaluación a Vertex, así que no hay resultados de modelos, informes, eventos de misiones, rutinas de la tanda ni las tres capturas solicitadas. Gasto de inferencia de la tanda: 0 USD; no se consultó Facturación.

**Parte B:** no iniciada. No se cambió `broker.multi` ni `verify.block`; no hay resultados ni logs de sombra o encendido. Límites de la tanda 1: A ≤ 8 USD, B ≤ 2 USD. P08 indica ≤ 8 USD para la tanda 2. Los 80 USD son el total del plan, no el presupuesto de esta tanda.

## Revocación

`gcloud iam service-accounts keys delete` confirmó el borrado de las claves efímeras. Las consultas filtradas por cada identificador devolvieron `[]`; [keys-list.txt](keys-list.txt) conserva las verificaciones.
