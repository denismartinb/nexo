# P01 · tanda 1 · bloqueada antes del despliegue

Commit inspeccionado: `30bc18ee04af016540dd0711dda23eacaacdb947`. No se desplegó ningún commit ni se modificó código. Entorno previsto: `mov-dev19` / `europe-west1`, API y callbacks nuevos de Cloud Run, broker nuevo y Jobs en GKE `nexo-autopilot`, colecciones `agente_v22_`. Configuración prevista, no aplicada: `NEXO_ENGINE=runner`, `NEXO_COLLECTION_PREFIX=agente_v22_`, `NEXO_RUNNER_MISSION_BUDGET_CENTS=150`, `NEXO_RUNNER_DAILY_BUDGET_CENTS=800`, `NEXO_RUNNER_BALANCED_MODEL=claude-opus-5-5`, `NEXO_ANTHROPIC_VERTEX_LOCATION=global`, sin `NEXO_FLAGS`.

## Bloqueo en GKE y acción del titular

- El namespace `nexo-agente-v22-runner` no existe (404). El `SelfSubjectAccessReview` con la clave efímera de `claude-deployer` permitió crear namespaces y políticas de admisión/red, pero denegó crear Role y RoleBinding (`container.roles.create` y `container.roleBindings.create`).
- En `nexo-agente-runner` también se denegaron ambos permisos. Además, el binding activo de `nexo-agente-runner-jobs` aplica `Deny` y la política solo admite la imagen `nexo-runner@sha256:6fff3824b27520ec4e173147a452b4acc0eb6d6b0bbd7d562210d995fd5e47c3`. No admite un digest nuevo sin tocar la política compartida; no se cambió ni se creó ningún objeto de GKE.
- `NEXO_ENGINE=runner` usa `CloudRunnerJobs` en Firestore. La ruta `/internal/runner/start` en la entrada callbacks crea el Job; la API necesita `get/delete` para su retirada. El titular puede conceder esos permisos a identidades exclusivas de v2.2, sin dar a `claude-deployer` permiso para crear RBAC en todo el clúster. Este bloque crea únicamente objetos nuevos; requiere `kubectl` y el plugin de autenticación de GKE:

```sh
set -eu
project=mov-dev19
region=europe-west1
ns=nexo-agente-v22-runner
gcloud container clusters get-credentials nexo-autopilot --project="$project" --region="$region" --dns-endpoint
k() { kubectl --context=gke_mov-dev19_europe-west1_nexo-autopilot "$@"; }
k create namespace "$ns"
for id in nexo-v22-api nexo-v22-callbacks; do
  sa="$id@$project.iam.gserviceaccount.com"
  gcloud iam service-accounts create "$id" --project="$project"
  gcloud projects add-iam-policy-binding "$project" --member="serviceAccount:$sa" \
    --role=roles/container.clusterViewer \
    --condition="title=nexo_v22_runner_cluster_only,expression=resource.type == 'container.googleapis.com/Cluster' && resource.name.endsWith('/locations/$region/clusters/nexo-autopilot')"
  uid=$(gcloud iam service-accounts describe "$sa" --project="$project" --format='value(uniqueId)')
  verbs=get,delete
  if [ "$id" = nexo-v22-callbacks ]; then verbs=create,get,delete; fi
  k -n "$ns" create role "$id-jobs" --verb="$verbs" --resource=jobs.batch
  k -n "$ns" create rolebinding "$id-jobs" --role="$id-jobs" --user="$sa" --user="$uid"
done
```

Esto resuelve el bloqueo de RBAC observado. Todavía quedan por comprobar el acceso al API con el usuario de prueba y los permisos de las identidades nuevas para Cloud Run, Firestore, Vertex y colas; no se han verificado ni alterado. Antes de lanzar misiones, el namespace nuevo necesita su propia política de admisión con el digest nuevo y aislamiento de red del Runner.

## Evaluación y coste

No se desplegaron los fixtures ni se autenticó ninguna petición al API de Nexo. Para el preflight de GKE se usó OAuth Bearer con una clave efímera de `claude-deployer`, mantenida en memoria. No hay diff del driver ni llamadas de evaluación a Vertex, así que no hay 429/404 de modelos observados, informes generados, eventos de misiones, rutinas, ni capturas. Gasto de inferencia generado por esta ejecución: 0 USD; no se consultó Facturación. El 404 mencionado arriba es de Kubernetes, no de un modelo.

**Parte B:** no iniciada. No se cambió `broker.multi`; no hay resultados ni logs de sombra o encendido. Los límites siguen siendo A ≤ 8 USD, B ≤ 2 USD y total ≤ 10 USD.

## Revocación

`gcloud iam service-accounts keys delete` confirmó el borrado de la clave efímera. La primera lectura aún la mostraba; una segunda lectura de verificación, filtrada por su identificador para no publicar los de otras claves, devolvió `[]`. Véase [keys-list.txt](keys-list.txt).
