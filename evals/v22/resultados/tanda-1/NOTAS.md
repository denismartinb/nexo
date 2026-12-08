# P01 · tanda 1 · bloqueada antes del despliegue

Commit previsto: `4b2a57d733084a832beaac807f45dfa780031db3`, último `HEAD` observado de `claude/zealous-mayer-ptvxdx`. No se desplegó ningún commit ni se modificó código. Entorno previsto: `mov-dev19` / `europe-west1`, API y callbacks nuevos de Cloud Run, broker nuevo y Jobs en GKE `nexo-autopilot`, colecciones `agente_v22_`. Configuración prevista, no aplicada: `NEXO_ENGINE=runner`, `NEXO_COLLECTION_PREFIX=agente_v22_`, `NEXO_RUNNER_MISSION_BUDGET_CENTS=150`, `NEXO_RUNNER_DAILY_BUDGET_CENTS=800`, `NEXO_RUNNER_BALANCED_MODEL=claude-opus-5-5`, `NEXO_ANTHROPIC_VERTEX_LOCATION=global`, sin `NEXO_FLAGS`.

## RBAC de GKE verificado

- `nexo-agente-v22-runner` respondió `200 Active`. Ambos roles y ambos RoleBindings respondieron `200`: `nexo-v22-api-jobs` permite `get/delete`; `nexo-v22-callbacks-jobs` permite `create/get/delete`. Las vinculaciones contienen los correos e IDs numéricos de las dos SA verificadas en IAM.
- Las dos identidades tienen `roles/container.clusterViewer` condicionado a `nexo-autopilot`. `claude-deployer` tiene `iam.serviceAccounts.actAs` sobre ambas. Sondas Cloud Run bajo las dos SA reales comprobaron con `SelfSubjectAccessReview` (HTTP 201) que API permite `get/delete` y no `create`, y callbacks permite `create/get/delete`. No se crearon Jobs de misión en GKE.
- No se usará `nexo-agente-runner`: es compartido y su política de admisión fija otro entorno a un único digest. En v2.2 aún hay que crear una política de admisión propia y el aislamiento de red antes de lanzar misiones.

## Auditoría de permisos · P01 y P08

- **Runtime:** las dos SA reales, autenticadas con tokens del servidor de metadatos de Cloud Run, crearon, leyeron y eliminaron un documento sintético en `nexo/agente_v22_iam_probe` (200 en cada operación). Ambas obtuvieron `cloudtasks.tasks.create` en `nexo-v22-runner` y `nexo-v22-automations` y `aiplatform.endpoints.predict` (200 / `true`); no se encolaron tareas ni se hicieron inferencias.
- **Despliegue, verificador y registro:** `claude-deployer`, usando una clave efímera, confirmó `run.services.create/update/setIamPolicy`, `cloudbuild.builds.create/get`, lectura/escritura del repositorio Artifact Registry `nexo` y `aiplatform.endpoints.predict` para el juez y `verifier-run.mjs`. No tiene acceso al repositorio alternativo `nexo-agente`; puede publicar las imágenes v2.2 en `nexo` con tags nuevos. Se crearon, ejecutaron y borraron cuatro Jobs temporales de Cloud Run, y sus registros se leyeron realmente con `gcloud logging read`. El código del verificador apunta a `locations/global` para Anthropic y Gemini; las sondas comprobaron IAM, no la cuota ni la disponibilidad de los modelos.
- **IAP y banderas:** verificado `roles/iap.httpsResourceAccessor` a nivel de proyecto para el titular de pruebas confirmado por Denis. El grant no proporciona una sesión de Google: Chrome muestra esa cuenta como `Signed out`, no hay sesión local de `gcloud` para esa cuenta y `EVAL_TOKEN` no está provisionado. `nexo-v22-api` aún no existe; no se probó el acceso al API. `PATCH /v1/flags` exige `ownerVerified` en remoto para `broker.multi` y `verify.block`.
- **Artefactos:** el bucket `gs://mov-dev19-nexo-v22-artifacts` y su política IAM respondieron `200` en la última comprobación. Está en `EUROPE-WEST1` con acceso uniforme, y ambas SA v2.2 tienen `roles/storage.objectUser` sin condición.
- **Facturación:** no se encontró un dataset de exportación de costes en el proyecto visible. Denis dejó Facturación fuera; cuando se ejecute la tanda, se informará el gasto estimado de `model.call`, no el cargo real.

## Acción del titular · autenticación

Denis debe iniciar sesión con su cuenta de pruebas en el navegador de esta sesión. No hace falta cambiar IAM otra vez ni pegar credenciales en el chat. Quedan pendientes el despliegue, la validación del acceso IAP y la configuración aislada del Runner; ninguna de esas comprobaciones se sustituye por el preflight.

## Evaluación y coste

No se desplegaron los fixtures ni se autenticó ninguna petición al API de Nexo. Para comprobar GKE e IAM se usó OAuth Bearer con una clave efímera de `claude-deployer`, mantenida en memoria. No hay diff del driver ni llamadas de evaluación a Vertex, así que no hay 429/404 de modelos observados, informes generados, eventos de misiones, rutinas, ni capturas. Gasto de inferencia generado por esta ejecución: 0 USD; no se consultó Facturación.

**Parte B:** no iniciada. No se cambió `broker.multi` ni `verify.block`; no hay resultados ni logs de sombra o encendido. Límites de la tanda 1: A ≤ 8 USD, B ≤ 2 USD. P08 indica ≤ 8 USD para la tanda 2. Los 80 USD son el total del plan, no el presupuesto de esta tanda.

## Revocación

`gcloud iam service-accounts keys delete` confirmó el borrado de las claves efímeras. Las consultas filtradas por cada identificador devolvieron `[]`; [keys-list.txt](keys-list.txt) conserva las verificaciones.
