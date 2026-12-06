# Nexo Agente · operación en Google Cloud

## F5 · entornos aislados y entregas

Los roots activos son `terraform/envs/dev` y `terraform/envs/prod`, cada uno con un root `cluster/` separado. Usa proyectos distintos para dev y prod. Configura `project`, `region`, `domain` (dominio canónico mostrado en Monitoring; su DNS y acceso se administran aparte), `owner_emails`, `alert_emails` y `nexo_api_image` por entorno. La imagen privada tiene la forma `REGION-docker.pkg.dev/PROYECTO/nexo-agente/nexo-api@sha256:DIGEST`. Las variables opcionales de navegador, runner y workspace requieren sus imágenes por digest y, para servicios HTTPS privados, sus secretos TLS ya instalados en Kubernetes.

El backend GCS se configura con `terraform init -backend-config="bucket=BUCKET_DE_ESTADO"` desde cada root. El bucket de estado, con versionado, IAM uniforme y acceso público bloqueado, se prepara fuera de este stack. Usa el prefijo que fija cada root. **No reutilices ni migres el estado de Fase 0**: este Terraform declara una VPC, GKE, Firestore y servicios de Nexo Agente aislados. Si ya existe algún recurso `nexo-agente` que se quiera conservar, revisa primero sus dependencias y planifica su importación explícita al root correspondiente; no ejecutes un apply hasta descartar sustituciones y verificar que ningún recurso de `nexo-api` se ve afectado. Crea el repositorio de imágenes antes de aprovisionar Cloud Run por primera vez.

El root de clúster recibe `TF_VAR_cluster_dns_endpoint` y `TF_VAR_api_service_account_unique_id` de las salidas de la plataforma, más proyecto y región. Autentica Kubernetes con `KUBE_TOKEN` temporal. Cada servicio fijo de GKE comprueba salud y bloquea el desalojo voluntario del único pod; el presupuesto no garantiza disponibilidad durante reinicios, actualizaciones o fallos de nodo. El smoke efímero acepta un endpoint DNS GKE e imagen de Nexo Agente por digest: `node infra/terraform/cluster/smoke-workspace.mjs`.

El output `internal_status_url` es el acceso privado al índice de estado; desde ahí se abren el panel en vivo, incidentes y evaluaciones. Los operadores necesitan `roles/monitoring.viewer` concedido por la administración del entorno para consultar el panel. Configura `daily_cost_limit_usd` por entorno, confirma la suscripción de guardia y usa los [runbooks](../docs/runbooks/) enlazados por las cuatro alertas. El [contrato de observabilidad](observabilidad.md) identifica qué señales requieren instrumentación de runtime.

### Datos

El primer corte mantiene la base Firestore existente `nexo` y el prefijo `agente_` en web, callbacks y pasarelas; no se reasignan UIDs IAP ni se migran datos. El módulo F5 conserva la base independiente `nexo-agente` con PITR y protección contra borrado, pero no es la base activa de este corte. Revisar cualquier reemplazo de índices y reconciliar el estado de recursos ya provisionados antes de aplicar.

Las capturas de navegador tienen un bucket privado dedicado (`browser_captures_bucket` / `NEXO_BROWSER_CAPTURE_BUCKET`), sin versionado ni retención de borrado recuperable y con caducidad a los 30 días. El productor debe usar este bucket para guardar nuevas capturas persistidas; hoy las capturas de revisión del workspace se escriben allí donde ya se guardaban, con sufijo `.jpeg.b64` y caducidad de 30 días. Los demás objetos no actuales de los buckets con versionado caducan a los 90 días desde que dejaron de ser actuales. Cloud Storage aplica las reglas de forma asíncrona.

### Compatibilidad F1/F3

- **F1:** `nexo_engine` queda en `legacy`. Para activar runner, configura `nexo_engine="runner"`, el mismo `nexo_runner_image` fijado por digest en plataforma y clúster (repositorio `nexo-agente`), y `nexo_runner_store_url="https://nexo-agente-api.nexo-agente-runner.svc.cluster.local:8443"`. En el root de clúster usa los outputs de plataforma `callbacks_url` y `callbacks_service_account_unique_id` para `nexo_runner_callbacks_url` y `callbacks_service_account_unique_id`. Monta el certificado TLS del broker desde `nexo_runner_broker_tls_secret` en el namespace `nexo-agente-runner`; usa `nexo_runner_proxy_ca` si la CA es privada. El proxy npm opcional es externo a este stack y usa `nexo_runner_npm_registry`. La cola `nexo-agente-runner` y el barrido `nexo-agente-runner-heartbeat` apuntan a `nexo-agente-callbacks`, nunca al servicio legacy `nexo-callbacks` ni a `nexo-api`.
- **Identidad del broker:** la KSA `nexo-agente-runner/nexo-agente-broker` usa por defecto `nexo-agente-api` mediante Workload Identity, sin crear otra GSA. Los dos roots deben usar la misma opción. Si el estado ya gestiona `nexo-agente-broker` como GSA, fija `nexo_runner_broker_service_account="nexo-agente-broker@PROYECTO.iam.gserviceaccount.com"` en ambos roots para conservarla, o prepara una migración aparte. Antes de aplicar, revisa el estado y el plan; importa los bindings existentes si aún no están en el estado y no apliques un plan que retire una identidad todavía en uso.
- **Relay privado:** en el root de clúster, `nexo_runner_claude_relay` es `null` por defecto. Para habilitarlo con una imagen broker compatible, pasa `{ owner_uid = "<UID>", url = "https://<host-privado>:8443", audience = "<audiencia>", ca_secret = "<secret-opcional>" }`. El UID y la audiencia deben coincidir con el worker y la GSA del broker debe estar autorizada allí. Si se indica `ca_secret`, instala antes un Secret con la clave PEM `ca.crt` en `nexo-agente-runner`; se monta en solo lectura y Node usa `NODE_EXTRA_CA_CERTS`. No monta la clave del servidor.
- **Runner remoto scripted:** los Jobs usan NodeLocal DNS `169.254.20.10:53` (TCP/UDP) o kube-dns. La admisión exige para el modelo `scripted` el flag `NEXO_RUNNER_ALLOW_SCRIPTED_REMOTE=1` y un `NEXO_COLLECTION_PREFIX` no vacío, distinto de `agente_`. Esto no activa el modo scripted en la plataforma.
- **F3:** con `project_gateway_image=null` no se crea ninguna pasarela. Para preview, configura imagen fijada por digest, `project_app_origin` y `project_preview_signing_secret`; el output `project_preview_origin` es un origen separado bajo IAP. La aplicación conserva la firma de preview además de IAP; no se habilita acceso anónimo.
- **Publicación:** deja `sites_domain=null` para no crear pasarela pública, balanceador/CDN, IP ni certificado. Para un corte posterior, además del dominio, configura `sites_captcha_secret`, `project_notifications_url` y el DNS indicado en `sites_dns`. Coordina por separado la autorización OIDC sobre el destino de notificaciones y el permiso de invalidación CDN sobre el mapa `nexo-agente-public-sites`; no se conceden permisos de edición globales aquí.

### GitHub Actions y promoción

Configura los GitHub Environments `dev` y `prod` con restricciones a `main` y protección/aprobación para prod. Usa `GCP_PROJECT`, `GCP_REGION`, `GCP_WORKLOAD_IDENTITY_PROVIDER` y `GCP_DEPLOY_SERVICE_ACCOUNT` según los outputs de cada root. En dev configura además `GCP_EVAL_SERVICE_ACCOUNT` e `IAP_OAUTH_CLIENT_ID`; habilita ese cliente para acceso programático al IAP de **Nexo Agente**, sin cambiar el servicio anterior. No agregues claves a GitHub.

Publica exactamente el mismo digest en los repositorios de dev y prod. El workflow manual cambia solo la revisión de `nexo-agente` y `nexo-agente-callbacks` existentes; no aplica Terraform ni crea servicios. Mantén `nexo_api_image` con el digest aprobado antes del siguiente plan Terraform para no revertirlo. Las rutas se actualizan por servicio: si solo una cambia, usa el [runbook de fallos de misión](../docs/runbooks/mission-failure-rate.md) para volver a la pareja anterior. Consulta [evaluaciones y puerta de promoción](../evals/README.md) para configurar la línea base.

## Referencia histórica · Fase 0 (no aplicar a los roots F5)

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

El namespace `nexo-workspace` aplica Pod Security restringido, cuotas y denegación de entrada y salida. Su cuenta de servicio no monta tokens. Para comprobarlo con un Job efímero de gVisor, usa `node infra/terraform/cluster/smoke-workspace.mjs` con esas variables y `NEXO_WORKSPACE_SMOKE_IMAGE` fijada por digest en el repositorio de Nexo. El smoke usa un volumen temporal y no ejecuta código del modelo.

En ambos stacks, ejecuta `terraform fmt -check`, `terraform validate` y revisa un plan guardado antes de aplicarlo. Para el aprovisionamiento inicial solo se autorizan las altas previstas: 0 cambios y 0 destrucciones. No añadas al repositorio estados, planes guardados, credenciales ni kubeconfig.

### Acceso web con IAP

La web se abre en [nexo-api](https://nexo-api-jq5zm7qymq-ew.a.run.app/) con la cuenta de Google de Denis. El titular configuró en IAP un cliente OAuth propio para `nexo-api` después de que el cliente administrado rechazara el acceso. Esta configuración se mantiene en IAP, fuera de Terraform; no guardes el secreto del cliente en variables, estado o repositorio. Al desplegar una imagen, conserva IAP y sus políticas, y deja `nexo-callbacks` con IAM directo. La API comprueba también la aserción IAP y el titular exacto antes de servir la web.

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

## Fase 2: proactividad y correo saliente

Con el digest de la imagen de fase 2 en `TF_VAR_nexo_api_image`, revisa que el plan tenga **0 destrucciones** y que las altas de infraestructura correspondan a Nexo. La activación de APIs es a nivel de proyecto y no las desactiva al retirar el recurso Terraform. El job `nexo-automations` consulta cada minuto las reglas vencidas y encola trabajos en `nexo-automations` (Cloud Tasks, Bélgica). El tema `nexo-automation-events` acepta únicamente metadatos de eventos previamente firmados, y entrega a Cloud Run por una suscripción push con OIDC. No agregues `allUsers`: tanto `/hooks/v1/{id}` como las rutas internas comparten el servicio privado.

### Conectar la cuenta Google remitente

1. En Google Auth Platform de `mov-dev19`, configura la pantalla de consentimiento (interna si corresponde) y un cliente OAuth de escritorio. Autoriza desde la **cuenta Google remitente**, mediante el flujo OAuth local del cliente, con `access_type=offline`, `prompt=consent` y el único scope `https://www.googleapis.com/auth/gmail.send`. Guarda el refresh token junto con el ID y el secreto del cliente OAuth en un archivo local restringido. Las aplicaciones OAuth externas en modo de prueba tienen refresh tokens de duración limitada; revisa las políticas de tu organización antes de activar el envío.
2. Usa formato JSON `{"type":"oauth","client_id":"…","client_secret":"…","refresh_token":"…"}`. Un administrador que pueda añadir versiones lo carga con `gcloud secrets versions add nexo-email-sender --project=mov-dev19 --data-file=/ruta/privada/credencial.json`, y elimina la copia temporal. No incluyas credenciales en mensajes, en Terraform ni en Git.
3. Alternativa solo para Workspace: un administrador de Workspace autoriza la delegación de todo el dominio para el ID del cliente de una SA dedicada y concede solo `gmail.send`. El JSON de credencial lleva `type: workspace`, `client_email`, `private_key` y `subject` (cuenta del dominio que envía); usa ese formato solo si la organización permite claves de SA. La cuenta de ejecución de Nexo no obtiene delegación por el mero hecho de tener acceso al secreto.
4. Hasta que el secreto tenga una versión, aprobar un aviso registra una **simulación** sin destinatario ni contenido en logs. Con una versión válida, aprobar envía mediante `users.messages.send`. Permisos o credenciales inválidos no se tratan como simulación: el aviso marca el envío como no confirmado y no lo repite. No pruebes con una dirección de un tercero sin consentimiento.

Terraform crea `nexo-email-sender` sin versión. Solo `nexo-api` recibe el rol de acceso al contenido en ese secreto. Para volver a simular sin borrar credenciales, despliega sin `NEXO_EMAIL_SECRET`; revoca también la autorización OAuth si ya no quieres que esa credencial sea utilizable.
