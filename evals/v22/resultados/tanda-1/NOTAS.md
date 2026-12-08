# P01 · tanda 1 · bloqueada antes del despliegue

Commit previsto: `1984720065de8396f57c26224c62c80a08cd749c`, último `HEAD` observado de `claude/zealous-mayer-ptvxdx`. No se desplegó ningún commit ni se modificó código. Entorno previsto: `mov-dev19` / `europe-west1`, API y callbacks nuevos de Cloud Run, broker nuevo y Jobs en GKE `nexo-autopilot`, colecciones `agente_v22_`. Configuración prevista, no aplicada: `NEXO_ENGINE=runner`, `NEXO_COLLECTION_PREFIX=agente_v22_`, `NEXO_RUNNER_MISSION_BUDGET_CENTS=150`, `NEXO_RUNNER_DAILY_BUDGET_CENTS=800`, `NEXO_RUNNER_BALANCED_MODEL=claude-opus-5-5`, `NEXO_ANTHROPIC_VERTEX_LOCATION=global`, sin `NEXO_FLAGS`.

## RBAC de GKE verificado

- `nexo-agente-v22-runner` respondió `200 Active`. Ambos roles y ambos RoleBindings respondieron `200`: `nexo-v22-api-jobs` permite `get/delete`; `nexo-v22-callbacks-jobs` permite `create/get/delete`. Las vinculaciones contienen los correos e IDs numéricos de las dos SA verificadas en IAM.
- Las dos identidades tienen `roles/container.clusterViewer` condicionado a `nexo-autopilot`. `claude-deployer` tiene `iam.serviceAccounts.actAs` sobre ambas. Sondas Cloud Run bajo las dos SA reales comprobaron con `SelfSubjectAccessReview` (HTTP 201) que API permite `get/delete` y no `create`, y callbacks permite `create/get/delete`. No se crearon Jobs de misión en GKE.
- No se usará `nexo-agente-runner`: es compartido y su política de admisión fija otro entorno a un único digest. En v2.2 aún hay que crear una política de admisión propia y el aislamiento de red antes de lanzar misiones.

## Auditoría de permisos · P01 y P08

- **Runtime:** las dos SA reales, autenticadas con tokens del servidor de metadatos de Cloud Run, crearon, leyeron y eliminaron un documento sintético en `nexo/agente_v22_iam_probe` (200 en cada operación). Ambas obtuvieron `cloudtasks.tasks.create` en `nexo-v22-runner` y `nexo-v22-automations` y `aiplatform.endpoints.predict` (200 / `true`); no se encolaron tareas ni se hicieron inferencias.
- **Despliegue, verificador y registro:** `claude-deployer`, usando una clave efímera, confirmó `run.services.create/update/setIamPolicy`, `cloudbuild.builds.create/get`, lectura/escritura del repositorio Artifact Registry `nexo` y `aiplatform.endpoints.predict` para el juez y `verifier-run.mjs`. No tiene acceso al repositorio alternativo `nexo-agente`; puede publicar las imágenes v2.2 en `nexo` con tags nuevos. Se crearon, ejecutaron y borraron cuatro Jobs temporales de Cloud Run, y sus registros se leyeron realmente con `gcloud logging read`. El código del verificador apunta a `locations/global` para Anthropic y Gemini; las sondas comprobaron IAM, no la cuota ni la disponibilidad de los modelos.
- **IAP y banderas:** `nexo-v22-api` todavía no está desplegado. `claude-deployer` tiene `iap.webServices.updateSettings`, no `iap.webServices.setIamPolicy`. `PATCH /v1/flags` exige `ownerVerified` en remoto, así que el mismo acceso IAP del titular de pruebas es necesario para `broker.multi` y `verify.block`. Falta autorizar el correo de pruebas, incluirlo en `NEXO_ALLOWED_EMAILS` y obtener su sesión/token mediante un canal seguro; no se probó ninguna petición a las rutas de banderas.
- **Facturación y artefactos:** BigQuery devolvió `200` pero no mostró un dataset de costes en `mov-dev19`; `billingInfo` devolvió `403` porque `cloudbilling.googleapis.com` no está habilitada. El permiso de consulta `bigquery.jobs.create` en `mov-dev19` sí está. Para comprobar el coste real se necesita el identificador del dataset exportado y acceso de lectura. `claude-deployer` puede crear buckets pero no tiene `storage.buckets.setIamPolicy` a nivel de proyecto; provisiona un bucket de salida exclusivo con sus bindings para no reutilizar los de r2/r3/r4.

## Acción del titular

El bloque usa `TEST_EMAIL` del propietario de pruebas y `BILLING_EXPORT_DATASET` con formato `proyecto.dataset` (el dataset real y su ubicación deben proporcionarlos Facturación). El grant IAP se ejecuta cuando exista el servicio nuevo. No hace falta cambiar IAM de GKE, Vertex o colas otra vez.

```sh
set -eu
project=mov-dev19
region=europe-west1
bucket=gs://mov-dev19-nexo-v22-artifacts
gcloud storage buckets create "$bucket" --project="$project" --location="$region" --uniform-bucket-level-access
for id in nexo-v22-api nexo-v22-callbacks; do
  gcloud storage buckets add-iam-policy-binding "$bucket" \
    --member="serviceAccount:$id@$project.iam.gserviceaccount.com" --role=roles/storage.objectUser
done
bq --project_id="$project" --location="${BILLING_EXPORT_LOCATION:?ubicación del dataset}" query --use_legacy_sql=false \
  "GRANT \`roles/bigquery.dataViewer\` ON SCHEMA \`${BILLING_EXPORT_DATASET:?proyecto.dataset}\` TO 'serviceAccount:claude-deployer@$project.iam.gserviceaccount.com'"
# Este grant solo se puede aplicar después de crear el servicio v2.2 con IAP.
gcloud iap web add-iam-policy-binding --project="$project" --resource-type=cloud-run --region="$region" \
  --service=nexo-v22-api --member="user:${TEST_EMAIL:?correo de pruebas}" --role=roles/iap.httpsResourceAccessor
```

El acceso al export basta para el informe de costes; no requiere habilitar la API de Cloud Billing. Quedan pendientes el despliegue, la app autenticada, la configuración del cliente OAuth de IAP de dev19, la política de admisión de la imagen v2.2 y el broker/red exclusivos; ninguna de esas comprobaciones se sustituye por el preflight.

## Evaluación y coste

No se desplegaron los fixtures ni se autenticó ninguna petición al API de Nexo. Para comprobar GKE e IAM se usó OAuth Bearer con una clave efímera de `claude-deployer`, mantenida en memoria. No hay diff del driver ni llamadas de evaluación a Vertex, así que no hay 429/404 de modelos observados, informes generados, eventos de misiones, rutinas, ni capturas. Gasto de inferencia generado por esta ejecución: 0 USD; no se consultó Facturación.

**Parte B:** no iniciada. No se cambió `broker.multi` ni `verify.block`; no hay resultados ni logs de sombra o encendido. Límites de la tanda 1: A ≤ 8 USD, B ≤ 2 USD. P08 indica ≤ 8 USD para la tanda 2. Los 80 USD son el total del plan, no el presupuesto de esta tanda.

## Revocación

`gcloud iam service-accounts keys delete` confirmó el borrado de las claves efímeras. Las consultas filtradas por cada identificador devolvieron `[]`; [keys-list.txt](keys-list.txt) conserva las verificaciones.
