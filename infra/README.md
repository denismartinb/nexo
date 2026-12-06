# Nexo · Infraestructura en Google Cloud

## Runner F1

La activación requiere `nexo_engine = "runner"` y el mismo digest privado `nexo_runner_image` en ambos stacks. El broker y los Jobs se ejecutan en el namespace dedicado `nexo-agente-runner`. En el stack de clúster, configurar `nexo_runner_callbacks_url` con la URI de Cloud Run de callbacks y `nexo_runner_broker_tls_secret` con un Secret TLS de ese namespace. Crear el Secret antes de arrancar el broker; el certificado debe cubrir el nombre DNS usado por el Job. Los servicios `nexo-agente-model-proxy`, `nexo-agente-search-proxy` y `nexo-agente-api` apuntan al mismo broker en el puerto 8443. Configurar `nexo_runner_store_url` como `https://nexo-agente-api.nexo-agente-runner.svc.cluster.local:8443` y `nexo_runner_proxy_ca` con el certificado de la CA si es privada.

El proxy npm se provisiona por separado en ese mismo namespace, con la etiqueta `app=nexo-agente-npm-proxy`; si se usa, configurar `nexo_runner_npm_registry` como `https://nexo-agente-npm-proxy.nexo-agente-runner.svc.cluster.local:8443`. La política permite esos destinos y DNS de clúster. El Job no tiene acceso directo a Internet, metadatos, Cloud Storage ni Firestore.

Por defecto Terraform crea la cuenta del broker y concede su rol de Vertex. Para un preflight sin permisos de IAM de proyecto, se puede usar una cuenta existente con Vertex configurando el mismo `nexo_runner_broker_service_account` en ambos stacks. Esto da al broker los permisos ya existentes de esa cuenta; para producción se prefiere la identidad dedicada. El clúster también acepta `nexo-agente-runner-callbacks` como destino de preflight; usar un prefijo Firestore sintético distinto de `agente_` y mantener `nexo_engine = "legacy"` en los servicios activos hasta validar la integración.

Cada Job solicita y limita 4 GiB de memoria; la cuota dedicada de 17 GiB permite hasta cuatro pods de ese tamaño y deja margen para el broker. La cola `nexo-agente-runner` de Cloud Tasks despacha a `nexo-callbacks`; el barrido `nexo-agente-runner-heartbeat` se habilita cada cinco minutos al seleccionar runner.

El stack configura el motor en callbacks, no en el servicio compartido `nexo-api`. Configurar `NEXO_ENGINE=runner` y la cola dedicada en el host de `nexo-agente` al activar F1.

Para un preflight remoto guionizado, usar `NEXO_RUNNER_ALLOW_SCRIPTED_REMOTE=1` en la API dedicada y `NEXO_COLLECTION_PREFIX=agente_f1prueba_` (nunca `agente_`). El Job recibe el flag y el prefijo solo para el modelo `scripted`. No usar `NEXO_MODEL=scripted` con Firestore.

Mantener `NEXO_ENGINE=legacy` en el host activo mientras se necesite Claude personal para nuevas misiones. Las respuestas y los reintentos por las rutas legacy mantienen el motor original. F1 admite `execution.provider` y el broker puede enrutar el proveedor personal del propietario configurado, pero no habilitar `NEXO_CLAUDE_OWNER_UID` en la API ni configurar `NEXO_CLAUDE_RELAY_URL` en el broker hasta contar con un relay compatible que conserve OAuth en el worker dedicado.

## Fase 0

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
