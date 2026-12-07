# P01 · tanda 1 · bloqueada antes del despliegue

Commit previsto: `a5620450a87ecda9401abd9e58ea574f160b14f1`, último `HEAD` observado de `claude/zealous-mayer-ptvxdx`. No se desplegó ningún commit ni se modificó código. Entorno previsto: `mov-dev19` / `europe-west1`, API y callbacks nuevos de Cloud Run, broker nuevo y Jobs en GKE `nexo-autopilot`, colecciones `agente_v22_`. Configuración prevista, no aplicada: `NEXO_ENGINE=runner`, `NEXO_COLLECTION_PREFIX=agente_v22_`, `NEXO_RUNNER_MISSION_BUDGET_CENTS=150`, `NEXO_RUNNER_DAILY_BUDGET_CENTS=800`, `NEXO_RUNNER_BALANCED_MODEL=claude-opus-5-5`, `NEXO_ANTHROPIC_VERTEX_LOCATION=global`, sin `NEXO_FLAGS`.

## RBAC de GKE verificado

- `nexo-agente-v22-runner` respondió `200 Active`. Ambos roles y ambos RoleBindings respondieron `200`: `nexo-v22-api-jobs` permite `get/delete`; `nexo-v22-callbacks-jobs` permite `create/get/delete`. Las vinculaciones contienen los correos e IDs numéricos de las dos SA verificadas en IAM.
- Las dos identidades tienen `roles/container.clusterViewer` condicionado a `nexo-autopilot`. `claude-deployer` tiene `iam.serviceAccounts.actAs` sobre ambas. Se verificó la configuración; no se ejecutó ningún Job bajo las SA nuevas.
- No se usará `nexo-agente-runner`: es compartido y su política de admisión fija otro entorno a un único digest. En v2.2 aún hay que crear una política de admisión propia y el aislamiento de red antes de lanzar misiones.

## Bloqueo actual: IAM del runtime en dev19

La política IAM de `mov-dev19` respondió `200`. El único binding directo de las dos SA nuevas en esa política es `roles/container.clusterViewer`. Falta el acceso de runtime a Firestore (`RunnerStore`, misiones y rutinas; base `nexo`) y a Vertex (`/v1/models/probe` y broker). `claude-deployer` no recibió `resourcemanager.projects.setIamPolicy` ni `cloudtasks.queues.setIamPolicy` en `testIamPermissions`; tampoco `iam.serviceAccounts.getAccessToken` para las SA nuevas. La evidencia comprueba los bindings directos, no el acceso efectivo con tokens de esas SA.

Como titular de `mov-dev19`, concede los siguientes bindings. Las colas son nuevas y exclusivas: `CloudRunnerJobs.enqueueTask` necesita encolar el arranque y `automations.ts` programa las rutinas de M1 en otra cola. El broker v2.2 se configurará con la identidad de callbacks vía Workload Identity; no se reutilizarán el broker ni las colas de r2/r3/r4.

```sh
set -eu
project=mov-dev19
region=europe-west1
for queue in nexo-v22-runner nexo-v22-automations; do
  if ! gcloud tasks queues describe "$queue" --project="$project" --location="$region"; then
    gcloud tasks queues create "$queue" --project="$project" --location="$region"
  fi
done
for id in nexo-v22-api nexo-v22-callbacks; do
  member="serviceAccount:$id@$project.iam.gserviceaccount.com"
  gcloud projects add-iam-policy-binding "$project" --member="$member" \
    --role=roles/datastore.user \
    --condition="title=nexo_v22_firestore_nexo_only,expression=resource.name == 'projects/$project/databases/nexo'"
  gcloud projects add-iam-policy-binding "$project" --member="$member" \
    --role=roles/aiplatform.user --condition=None
  for queue in nexo-v22-runner nexo-v22-automations; do
    gcloud tasks queues add-iam-policy-binding "$queue" --project="$project" --location="$region" \
      --member="$member" --role=roles/cloudtasks.enqueuer
  done
done
```

IAM de Firestore limita por base, no por prefijo; se fijará `agente_v22_` en API y callbacks. No se ha verificado aún la autenticación del usuario de prueba en la API nueva, que no existe; `claude-deployer` no dispone a nivel de proyecto de `iap.webServices.setIamPolicy`. Si se usa IAP, el titular tendrá que autorizar al usuario de prueba en el servicio nuevo cuando exista.

## Evaluación y coste

No se desplegaron los fixtures ni se autenticó ninguna petición al API de Nexo. Para comprobar GKE e IAM se usó OAuth Bearer con una clave efímera de `claude-deployer`, mantenida en memoria. No hay diff del driver ni llamadas de evaluación a Vertex, así que no hay 429/404 de modelos observados, informes generados, eventos de misiones, rutinas, ni capturas. Gasto de inferencia generado por esta ejecución: 0 USD; no se consultó Facturación.

**Parte B:** no iniciada. No se cambió `broker.multi`; no hay resultados ni logs de sombra o encendido. Los límites siguen siendo A ≤ 8 USD, B ≤ 2 USD y total ≤ 10 USD.

## Revocación

`gcloud iam service-accounts keys delete` confirmó el borrado de la nueva clave efímera. La consulta filtrada por su identificador devolvió `[]`; [keys-list.txt](keys-list.txt) conserva ambas verificaciones.
