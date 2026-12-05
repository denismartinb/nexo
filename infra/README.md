# Nexo · Fase 0 en Google Cloud

Proyecto compartido `mov-dev19`; región `europe-west1` (Bélgica). Los stacks crean recursos de Nexo y usan IAM aditivo; no deben importar ni modificar recursos de Movistar Studio.

| Componente | Configuración |
|---|---|
| APIs | GKE, Firestore, Cloud KMS e IAM Credentials. Artifact Registry, Compute y Storage ya estaban habilitadas. |
| Imágenes | Repositorio Docker `nexo`, con etiquetas de imagen inmutables. |
| Datos | Firestore nativo `nexo`, con protección contra borrado. No usa `(default)`. |
| Artefactos | `nexo-artifacts-mov-dev19`, sin acceso público, con IAM a nivel de bucket y CMEK `nexo/nexo-data` (rotación cada 90 días). |
| Estado | `nexo-tfstate-mov-dev19`, con versionado, IAM uniforme y prevención de acceso público. |
| Red y GKE | VPC `nexo-vpc` y `nexo-subnet` con rangos de pods/servicios dedicados. `nexo-autopilot` tiene nodos privados; el plano de control solo expone un endpoint DNS protegido por IAM. |
| Identidades | `nexo-api`, `nexo-orchestrator`, `nexo-operator`, `nexo-claude-runner` y `nexo-gke-nodes`. El stack Kubernetes declara el namespace `nexo` y la cuenta `nexo-claude-runner` para Workload Identity, sin pod. |

## Operación

Usa Terraform 1.13 y autenticación temporal (por ejemplo, ADC con impersonación de la cuenta de despliegue). No pases credenciales en argumentos de Terraform ni las guardes en Git.

La raíz crea el bucket de estado. En un bootstrap desde cero, inicia la raíz con backend local (sin la declaración `backend "gcs"`), aplica el plan inicial de solo altas, restaura la declaración y ejecuta `terraform init -migrate-state`. Una vez migrada, inicializa normalmente; no hagas otro bootstrap ni apliques con un estado vacío.

El stack `terraform/cluster` se ejecuta cuando GKE está listo. Exporta `TF_VAR_cluster_dns_endpoint` con la salida `terraform -chdir=infra/terraform output -raw cluster_dns_endpoint` y `KUBE_TOKEN` con un token de acceso temporal de la identidad de despliegue. Para usar `kubectl`, configura un kubeconfig separado apuntando a ese mismo endpoint DNS y usa credenciales temporales.

En ambos stacks, ejecuta `terraform fmt -check`, `terraform validate` y revisa un plan guardado antes de aplicarlo. Para el aprovisionamiento inicial solo se autorizan las altas previstas: 0 cambios y 0 destrucciones. No añadas al repositorio estados, planes guardados, credenciales ni kubeconfig.

## Pruebas de humo en dev19

| Prueba | Resultado |
|---|---|
| Gemini 2.5 Flash en Bélgica | HTTP 200 con `nexo-deployer`. La impersonación de `nexo-api` devolvió HTTP 403 (`IAM_PERMISSION_DENIED`); no se concedieron roles adicionales para la prueba. |
| Firestore `nexo` | HTTP 200 al crear, leer y borrar un documento temporal; se verificó que el valor leído coincidía con el escrito. |
| `kubectl get ns` | Namespace `nexo` en estado `Active`; Terraform creó la cuenta de servicio Kubernetes `nexo/nexo-claude-runner`. |

El arranque se hizo en dos pasos: el primer plan tenía 27 altas y ninguna modificación ni destrucción; Cloud KMS rechazó el grant al agente de Cloud Storage porque ese agente aún no existía. Tras consultarlo mediante el recurso de datos de Cloud Storage y migrar el estado a GCS, se completaron las 5 altas restantes con 0 cambios y 0 destrucciones. El stack de Kubernetes aplicó 2 altas, también sin cambios ni destrucciones.

## Coste estimado en reposo

Sin workloads, tráfico, discos del runner ni modelos en uso: aproximadamente **0,10–1 USD/mes** si la cuenta de facturación tiene disponible el crédito de GKE, o **73–76 USD/mes** sin él, antes de impuestos. GKE cobra [0,10 USD/h por clúster](https://cloud.google.com/kubernetes-engine/pricing), con un crédito compartido de hasta 74,40 USD/mes por cuenta de facturación. Cloud KMS añade [0,06 USD al mes por versión software activa](https://cloud.google.com/kms/pricing); tras cada rotación, las versiones anteriores activas siguen contando. El estado GCS y las operaciones pueden sumar un coste pequeño. Los consumos de almacenamiento, red, registros, pods, Firestore y Vertex no están incluidos.

## Fuera de esta fase

No se despliega la aplicación ni el runner, no se crean secretos o accesos a secretos por adelantado y no se habilitan Cloud Tasks o Eventarc. Quedan por validar Claude en Vertex, el login real con Claude Pro, la conectividad saliente y el volumen CMEK del runner.

El binding `roles/datastore.user` de proyecto del orquestador era transitorio. El stack del MVP lo sustituye por una condición IAM limitada a Firestore `nexo`, que también se aplica a `nexo-api`. La única retirada autorizada para el plan del MVP es ese binding transitorio.
