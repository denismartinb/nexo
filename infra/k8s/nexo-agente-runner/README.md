# Runner aislado: pasos del titular para el opt-in

Mientras `NEXO_ENGINE` sea `legacy` (por defecto), **no aplicar** estos pasos. Para un opt-in aprobado en `nexo-autopilot`, el Role y RoleBinding de limpieza conceden a API solo `get/delete` sobre `batch/jobs` en `nexo-agente-runner`. Callbacks conserva el RoleBinding existente y es quien crea Jobs. No se necesitan roles de proyecto ni cambios a los namespaces compartidos.

[`cluster/runner.tf`](../../terraform/cluster/runner.tf) define el mismo Role/RoleBinding de limpieza para API y conserva el Role de callbacks con `create/get/delete`. Si el clúster ya gestiona estos objetos con Terraform, revisar allí el plan en lugar de aplicar el manifiesto por separado. El generador toma del mismo archivo la regla de admisión scripted y su allowlist; no reemplaza la política ni su binding. Si la política no está en el estado esperado o la allowlist diverge, detenerse y reconciliar con el titular.

Desde la raíz del repo, con el contexto del titular ya configurado para `mov-dev19/europe-west1/nexo-autopilot`:

```sh
set -eu
ctx=gke_mov-dev19_europe-west1_nexo-autopilot
dir=infra/k8s/nexo-agente-runner
policy=nexo-agente-runner-jobs
k() { kubectl --context "$ctx" "$@"; }
k get validatingadmissionpolicybinding "$policy" -o json |
  jq -e --arg policy "$policy" '.spec.policyName == $policy and (.spec.validationActions | index("Deny") != null)'
live=$(k get validatingadmissionpolicy "$policy" -o json)
patch=$(printf '%s\n' "$live" | python3 "$dir/scripted-admission-patch.py")
if [ "$patch" != '[]' ]; then
  k patch validatingadmissionpolicy "$policy" --type=json -p "$patch" --dry-run=server
fi
k apply --dry-run=server -f "$dir/owner-rbac.yaml"
```

Revisar los dry-runs antes de aplicar:

```sh
if [ "$patch" != '[]' ]; then
  k patch validatingadmissionpolicy "$policy" --type=json -p "$patch"
fi
k apply -f "$dir/owner-rbac.yaml"
```

Verificar que al volver a generar el patch desde la política viva devuelve `[]`, que el binding sigue en `Deny` y que el Role/RoleBinding de limpieza coincide con el manifiesto:

```sh
k get validatingadmissionpolicy "$policy" -o json | python3 "$dir/scripted-admission-patch.py"
k get validatingadmissionpolicybinding "$policy" -o jsonpath='{.spec.validationActions}'
k -n nexo-agente-runner get role/nexo-agente-runner-cleanup rolebinding/nexo-agente-runner-cleanup -o yaml
```

Con las identidades reales, el probe del titular debe obtener mediante SelfSubjectAccessReview en `nexo-agente-runner`: API permite `jobs get/delete`, deniega `jobs create`; callbacks permite `jobs create/get/delete`. No hace falta crear Jobs para este control de autorización. Scripted remoto requiere además `NEXO_RUNNER_ALLOW_SCRIPTED_REMOTE=1` y un `NEXO_COLLECTION_PREFIX` aislado, válido y distinto de `agente_`; actualizar la admisión no activa ni el motor ni el modo scripted.
