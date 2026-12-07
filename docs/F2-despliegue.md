# F2 · Despliegue aislado de nexo-agente

Runbook para el titular de despliegues. No aplicar desde la rama F2 sin integrar
F5-06, CI verde y revisión de IAM/red. No aplicar el Terraform base a ciegas:
`infra/terraform/callbacks.tf` apunta a **`nexo-callbacks`**, no a
`nexo-agente-callbacks`. Tomar los contratos de F5, no sus destinos legacy.
No cambiar `nexo-api`, `nexo-callbacks`, el Deployment `nexo-browser-worker`,
ni las políticas del namespace `nexo`.

## Cloud Run y configuración

Proyecto `mov-dev19` (número `70678129241`), región `europe-west1`, GKE
`nexo-autopilot` en `nexo-vpc`/`nexo-subnet`. El agente actualmente sale
por Direct VPC egress `PRIVATE_RANGES_ONLY` en esa subred y ambos servicios
ejecutan como `nexo-api@mov-dev19.iam.gserviceaccount.com`. No usar esta SA
para conceder los nuevos permisos. Objetivo, antes de habilitar F2:

| | Web | Callbacks |
|---|---|---|
| Servicio | `nexo-agente` | `nexo-agente-callbacks` |
| URL devuelta por Cloud Run | `https://nexo-agente-jq5zm7qymq-ew.a.run.app` | `https://nexo-agente-callbacks-jq5zm7qymq-ew.a.run.app` |
| SA de ejecución (F5, ya creadas) | `nexo-agente-api@mov-dev19.iam.gserviceaccount.com` | `nexo-agente-callbacks@mov-dev19.iam.gserviceaccount.com` |
| Acceso | IAP, conservar política y cliente existentes | IAM directo; sin `allUsers` |
| `NEXO_ENTRYPOINT` | `web` | `callbacks` |

La columna «Ambos» conserva los valores ya desplegados cuando existan y
añade los indicados. `:<versión>` significa referencia Cloud Run a una versión
numérica, no texto de credenciales ni `latest` (salvo donde el código lo lee).

| Variable | Destino | Valor |
|---|---|---|
| `NODE_ENV`, `PORT`, `GOOGLE_CLOUD_PROJECT`, `NEXO_STORE` | Ambos | `production`, `8080` (Cloud Run), `mov-dev19`, `firestore` |
| `NEXO_AUTH_MODE`, `NEXO_OWNER_IAP_AUDIENCE`, `NEXO_ALLOWED_EMAILS` | Ambos | `iap`, `/projects/70678129241/locations/europe-west1/services/nexo-agente`, permitir solo los titulares ya autorizados |
| `NEXO_FIRESTORE_DATABASE`, `NEXO_COLLECTION_PREFIX` | Ambos | `nexo`, `agente_` |
| `NEXO_ANTHROPIC_VERTEX_LOCATION`, `NEXO_MAX_OUTPUT_TOKENS`, `NEXO_VERTEX_REVIEW_MAX_TOKENS` | Ambos | `global`; conservar límites existentes o dejar los defaults del código |
| `NEXO_TASK_QUEUE`, `NEXO_MISSION_QUEUE` | Ambos | `projects/mov-dev19/locations/europe-west1/queues/nexo-agente-automations`, `projects/mov-dev19/locations/europe-west1/queues/nexo-agente-missions` |
| `NEXO_TASK_INVOKER`, `NEXO_SERVICE_URL` | Ambos | `nexo-automation@mov-dev19.iam.gserviceaccount.com`, `https://nexo-agente-callbacks-70678129241.europe-west1.run.app` (host/OIDC de Tasks, sin ruta ni barra final) |
| `NEXO_ROUTINE_WEBHOOK_SECRET` | Ambos | `nexo-agente-routine-webhook:<versión>`; no rotar sin reemplazar firmas. Mantener cualquier `NEXO_WEBHOOK_TOPIC` **solo** si es del agente y ya entrega de forma autenticada a sus callbacks; no conectar al tema legacy. |
| `NEXO_NOTIFICATION_ORIGIN` | Ambos | `https://nexo-agente-jq5zm7qymq-ew.a.run.app` |
| `NEXO_VAPID_PUBLIC_KEY`, `NEXO_VAPID_PRIVATE_KEY`, `NEXO_VAPID_SUBJECT` | Ambos | `nexo-agente-vapid-public:<versión>`, `nexo-agente-vapid-private:<versión>`, `mailto:<buzón-operativo-confirmado>`; mismo par en ambas revisiones |
| `NEXO_EMAIL_SECRET` | Ambos, para captura y barrido | `projects/mov-dev19/secrets/nexo-agente-email-sender` (nombre de recurso; el código lee su versión `latest`) |
| `NEXO_OAUTH_STATE_SECRET` | Web | `nexo-agente-oauth-state:1`; omitir alias legacy `NEXO_CONNECTOR_STATE_SECRET` |
| `NEXO_GOOGLE_OAUTH_CLIENT_ID`, `NEXO_GOOGLE_OAUTH_CLIENT_SECRET` | Ambos (callbacks refresca tokens para repaso/herramientas) | `nexo-agente-google-oauth-client-id:1`, `nexo-agente-google-oauth-client-secret:1`; activar solo con las SA dedicadas y el IAM por contenedor listos |
| `NEXO_GOOGLE_OAUTH_REDIRECT_URI` | Ninguno | No fijar uno común: la API deriva uno por proveedor desde `NEXO_NOTIFICATION_ORIGIN`. |
| `NEXO_SLACK_OAUTH_CLIENT_ID`, `NEXO_SLACK_OAUTH_CLIENT_SECRET`, `NEXO_SLACK_OAUTH_REDIRECT_URI` | Ambos cuando haya app | `nexo-agente-slack-oauth-client-id:<versión>`, `nexo-agente-slack-oauth-client-secret:<versión>`, `https://nexo-agente-jq5zm7qymq-ew.a.run.app/v1/connections/slack/callback` |
| `NEXO_APPROVAL_HMAC_KEY` (F5) | Ambos | `nexo-agente-approvals-hmac:<misma-versión>` |
| `NEXO_BROWSER_FULL_URL`, `NEXO_BROWSER_FULL_CA_PEM` | Ambos | `https://browser.nexo-agente.internal:8443` y contenido PEM de [la CA pública de browser](../infra/k8s/nexo-agente-browser/ca.pem) |
| `NEXO_BROWSER_HMAC_KEY` | Solo web y los dos frontales de GKE | `nexo-agente-browser-hmac:<misma-versión-numérica>`; nunca en callbacks, preview ni Jobs |
| `NEXO_WORKSPACE_IMAGE`, `NEXO_WORKSPACE_ENDPOINT`, `NEXO_WORKSPACE_BUCKET`, `NEXO_OUTPUT_BUCKET` | Ambos | Digest de workspace, `gke-7351d5ae4ba94fa98411dade8b55f977dba5-70678129241.europe-west1.gke.goog` (sin esquema), bucket de workspace existente `nexo-artifacts-mov-dev19` solo si hay acceso aislado aprobado, outputs `nexo-agente-artifacts-mov-dev19` |
| `NEXO_CLAUDE_URL`, `NEXO_CLAUDE_CA_PEM`, `NEXO_CLAUDE_AUDIENCE`, `NEXO_ENABLE_CLAUDE_CODES`, `NEXO_CLAUDE_MONTHLY_FALLBACK_CENTS` | Ambos, tras validar el worker dedicado | `https://claude.nexo-agente.internal:8443`, contenido de [la CA propia de Claude](../infra/k8s/nexo-agente-claude/ca.pem), audiencia `nexo-agente-claude-worker`; conservar flags y límite. Las SA nuevas no deben usar el worker compartido. Reautorizar Claude sin copiar su perfil. Vertex es independiente. |
| `NEXO_CLAUDE_OWNER_UID` | Web IAP con el worker dedicado | Mismo UID verificado que en el worker, configurado en privado. El borrado IAP lo usa para limpiar las credenciales locales solo del titular; si falta, el borrado con el worker dedicado devuelve 503. No revoca la cuenta de Anthropic ni borra la cuenta de Google. |
| `NEXO_WORKSPACE_NAMESPACE` | Ambos | `nexo-agente-workspace`; sin esta variable el código conserva el namespace legacy `nexo-workspace`. |
| `NEXO_BROWSER_URL`, `NEXO_BROWSER_CA_PEM`, `NEXO_BROWSER_AUDIENCE` | Ambos | `https://browser-legacy.nexo-agente.internal:8443`, contenido PEM de [la misma CA pública de browser](../infra/k8s/nexo-agente-browser/ca.pem), `nexo-agente-browser-worker`. No usar `10.20.0.91` con las SA nuevas. |
| `NEXO_WEB_DIR`, `NEXO_PROJECT_DELIVERY`, `NEXO_ENABLE_SITE_RELEASE` | Ambos | `web`; conservar flags existentes, no activar publicación con F2. |
| `NEXO_MODEL`, `NEXO_LOCAL_OWNER`, `NEXO_LEGACY_OWNER_EMAIL` | Ninguno | No inyectar (ni simular IAP, ni migrar titulares). |

No hay backfill F2; conservar la base y el prefijo existentes, asegurarse de
que los índices del agente están listos, no volver a importar datos de Nexo legacy.
En el workspace aislado, la política de admisión valida el digest y la
identidad en `nexo-agente-workspace`. Si la SA nueva no está autorizada
ya, no exponer ni modificar políticas compartidas como atajo: el titular
debe aprobar un ajuste acotado del contrato de workspace (RBAC `jobs`
create/get/delete, `pods` list, `pods/log` get, acceso al clúster y admisión
del digest) antes de habilitar la entrega/adjuntos bajo esas SA.

## Permisos e identidades

- Titular: reutilizar las dos SA canónicas de F5, sin crear otras.
  Conceder `roles/iam.serviceAccountUser` al desplegador solo
  sobre las dos SA de ejecución. Configurar `nexo_agente_web_service_account`
  y `nexo_agente_approval_key_version` donde se integren los recursos F5.
- Titular, permisos de proyecto que no puede gestionar `claude-deployer`:
  `roles/datastore.user` condicionado a
  `resource.name == 'projects/mov-dev19/databases/nexo'` y
  `roles/aiplatform.user` para ambas SA. Aislar por prefijo en aplicación:
  el IAM de Firestore no aísla colecciones de una misma base. Permisos GKE
  adicionales, si se aprueban, solo para el clúster `nexo-autopilot`.
- En cada cola **del agente**: `roles/cloudtasks.enqueuer` para ambas SA,
  y `roles/iam.serviceAccountUser` limitado a la SA emisora OIDC
  `nexo-automation` (reusar el binding existente o solicitar al titular;
  no ampliar este binding automáticamente sobre una SA compartida).
  `roles/run.invoker` solo en `nexo-agente-callbacks` para las identidades
  existentes de Scheduler/Tasks. `roles/storage.objectUser` en
  `nexo-agente-artifacts-mov-dev19` para ambas SA; publicar a Pub/Sub solo
  en el tema del agente si existe un adaptador aprobado.
- `roles/secretmanager.secretAccessor` por secreto y consumidor, según la
  tabla. Antes de habilitar OAuth, aprovisionar un contenedor vacío
  **por UID IAP autenticado (`sub`, no correo) y proveedor enumerado por F5**.
  F5 intenta borrar los cuatro cuando OAuth está configurado, aunque no
  haya registro en Firestore, y solo tolera 404. Aprovisionar los cuatro
  contenedores para cada UID del piloto, también el de Slack vacío (esto no
  activa Slack); un 403 de Secret Manager bloquea el borrado de cuenta.
  Nombre `nexo-agente-conn-<primeros 16 hex de SHA-256 sobre UID UTF-8>-<proveedor>`;
  sufijos exactos `gmail`, `google-calendar`, `google-drive`, `slack`.
  Crear con `gcloud secrets create "$ID" --project=mov-dev19
  --replication-policy=automatic --labels=service=nexo-agente,kind=connector-oauth`,
  sin versión inicial ni política de destrucción diferida. En **cada
  contenedor**, conceder a ambas SA `roles/secretmanager.secretAccessor`;
  a web `roles/secretmanager.secretVersionManager` (alta, listado y
  destrucción); a callbacks `roles/secretmanager.secretVersionAdder` para
  renovación. Para el borrado de cuenta, el titular define una vez el rol
  personalizado con solo `secretmanager.secrets.delete`:
  `gcloud iam roles create nexoAgenteConnectorSecretDeleter --project=mov-dev19
  --title="Borrado de contenedor OAuth Nexo Agente" --permissions=secretmanager.secrets.delete --stage=GA`.
  Vincularlo **solo en cada secreto**, **solo a la SA web**, con
  `bash infra/f2-nexo-agente.sh --grant-connector-erase "$ID"`. No vincular
  el rol en el proyecto ni conceder `secrets.create` o Secret Manager Admin
  a las SA de ejecución. Desconectar un proveedor destruye sus versiones y
  conserva contenedor e IAM; el borrado de cuenta de F5 elimina el
  contenedor completo. Si el titular vuelve a autorizar el alta tras borrar
  su cuenta, Infra debe reprovisionar contenedores y bindings antes de conectar.

## Navegador: KMS, bucket, STS y red

Los manifiestos de [nexo-agente-browser](../infra/k8s/nexo-agente-browser/)
están pendientes de revisión; los Services, Deployments y NetworkPolicy no
se han aplicado. Definen dos balanceadores internos en `nexo-autopilot` y
un Service ClusterIP sin salida de red para ejecutar previews. No cambian
workspace ni Runner.

| Workload | Contrato y acceso |
|---|---|
| `nexo-agente-browser-legacy` | `GET/POST /sessions/:id`, `POST /sessions/:id/action`, `POST /inspect` y `POST /project-preview`. Ambas SA pueden leer y ejecutar acciones de agente; solo web puede delegar acciones de usuario firmadas. Sesiones efímeras, captura enmascarada y listas de destinos existentes. |
| `nexo-agente-browser-preview` | Solo legacy llama a `POST /check` por ClusterIP. No recibe salida de red, token de Kubernetes, HMAC ni credenciales. Es el renderer de `NEXO_PROJECT_DELIVERY=true`; full no sustituye a `browser.legacyAvailable`. |
| `nexo-agente-browser-broker` | `/operations/:id/*`: ambas SA operan como agente; `status` y `control` siguen reservados a web, y `control` exige HMAC. Cada Job conserva el perfil cifrado F2. |

Con full configurado, las misiones de navegador lo siguen eligiendo;
legacy conserva su API de sesiones y atiende la entrega de proyectos.
No se reintentan acciones de full en legacy. El endpoint legacy no
sustituye el workspace ni los objetos requeridos por `NEXO_PROJECT_DELIVERY`.

| Titular | Permisos y acciones pendientes |
|---|---|
| Operador de red | La subred dedicada, las tres VIP y los registros DNS ya están preparados. Queda verificar alcance desde la nueva subred Direct VPC, el destino del control plane y que se conserva el origen con `externalTrafficPolicy: Local`. No ampliar la subred compartida. |
| Infra/GKE y titular | El operador puede crear Namespace, ServiceAccount, NetworkPolicy, Secret, ConfigMap, Deployment y Service. El titular aplica `owner-rbac.yaml` junto con el bloque de RBAC del workspace de F5, tras crear los namespaces y antes de arrancar los brokers. Legacy y preview usan `nexo-agente-browser-runtime` sin RoleBinding, GSA ni token. Si faltan permisos del repositorio de imagen, conceder `roles/artifactregistry.reader` al lector de GKE y `roles/artifactregistry.writer` al publicador solo allí. |
| Titular de Cloud Run y Secret Manager | OIDC de la propia SA de ejecución con audiencia `nexo-agente-browser-worker`, sin claves ni Token Creator adicional. Si falta, `roles/iam.serviceAccountUser` del desplegador sobre las dos SA nuevas. Solo web recibe `roles/secretmanager.secretAccessor` en `nexo-agente-browser-hmac`. Quien sincronice la versión necesita lectura solo de ese secreto y permiso de escribir el Secret del namespace; las KSA y callbacks no acceden a Secret Manager. |
| Titular de WIF, KMS y GCS | Solo la identidad de sesión full requiere los permisos de perfiles descritos a continuación. |

### Preflight y preparación autorizada de `claude-deployer`

Se consultó `projects.testIamPermissions`, los recursos dedicados y
`SelfSubjectAccessReview` contra el endpoint DNS de `nexo-autopilot`.
En el corte de preparación se crearon solo el namespace
`nexo-agente-browser`, el bucket privado de perfiles, su llavero KMS y
la SA de sesión sin claves de usuario. El namespace está activo y no tiene
Pods. No se aplicó WIF, RBAC, red ni DNS ni se desplegó ningún servicio.

| Ámbito | Verificado | Pendiente mínimo |
|---|---|---|
| IP y DNS | Permisos de proyecto `compute.addresses.createInternal`, `compute.subnetworks.use`, `dns.managedZones.create`, `dns.networks.bindPrivateDNSZone`, `dns.changes.create`, `dns.resourceRecordSets.create/update`. La lista de zonas privadas no contiene `nexo-agente.internal.`. | No se detectó un bloqueo IAM para reservar las IP y crear la zona/registros. Aún hay que verificar el CIDR de salida y el camino privado; un permiso de uso de subred no confirma que exista el rango dedicado. |
| Kubernetes | El SSAR del operador autoriza `create/get/patch` de ValidatingAdmissionPolicy y Binding, pero deniega crear Role y RoleBinding en `nexo-agente-browser`. | El operador instala la admisión de Jobs. Después, el titular aplica solo el Role y el RoleBinding acotados. |
| WIF | El pool dedicado y el proveedor no existen y el operador no tiene permiso para crearlos. La SA de sesión ya existe sin claves de usuario. Sobre **esa SA**, el operador confirmó `iam.serviceAccounts.getIamPolicy` y `iam.serviceAccounts.setIamPolicy`; no aplicó el binding WIF. | El titular crea pool y proveedor. Tras autorización, el operador aplica el binding acotado sobre la SA de sesión, no sobre el proyecto. |
| GCS | El bucket se creó con UBLA, PAP `enforced` y lifecycle de borrado de `.jpg` tras un día, todo en el INSERT. Sobre el bucket, el operador tiene `storage.buckets.update/getIamPolicy/setIamPolicy` y ya aplicó y releyó `roles/storage.objectUser` solo para la SA de sesión. | **Nada para el titular.** No volver a ejecutar las creaciones del bootstrap F2: el bucket y el llavero ya existen. |
| KMS | El llavero existe y su lista de CryptoKeys está vacía. Sobre el llavero se confirmó `cloudkms.keyRings.getIamPolicy` y `cloudkms.cryptoKeys.create`, pero no `cloudkms.keyRings.setIamPolicy` ni `cloudkms.cryptoKeys.setIamPolicy`. Tampoco se concede `iam.roles.create` y el rol de creación aún no existe. | El titular crea el rol personalizado de un permiso y aplica ambos bindings en el llavero. No se necesita IAM por clave ni un binding de proyecto. |

El operador aplica primero `admission.yaml` (política y binding), que fija
el digest de los Jobs y limita su identidad. Una vez verificada la admisión,
el titular aplica `owner-rbac.yaml` junto al RBAC de
`nexo-agente-workspace` de F5, sin combinar identidades ni namespaces.
El Role solo permite `create jobs.batch` y `list pods`: el controlador
de Jobs crea los Pods, no el broker.

La política y el binding ya se crearon en `nexo-autopilot` tras pasar
`dryRun=All`. El binding usa `Deny`; la política no tiene advertencias
de tipado. Autopilot añadió exclusiones de namespaces administrados y
conservó la selección de `nexo-agente-browser`. Antes de arrancar el
broker, queda por comprobar como su KSA, mediante dry-run autorizado,
que la admisión acepte el Job generado y rechace variantes con otro
digest, otra KSA, un Secret o privilegios.

### Único bloque del titular: WIF y KMS del navegador

Ejecutar solo tras autorizar WIF/KMS, desde la raíz del repo y con
`gcloud`, `curl` y `jq`. Este bloque no hace despliegues, no modifica
IAM de proyecto y no incluye GCS ni RBAC de Kubernetes. La definición del
rol personalizado se registra en el proyecto; su concesión es solo sobre
el llavero. Si el bloque termina a medias, comprobar primero qué quedó creado
antes de repetirlo.

```bash
(
  set -euo pipefail
  project=mov-dev19
  region=europe-west1
  ring=nexo-agente-browser
  session_sa="nexo-agente-browser-session@${project}.iam.gserviceaccount.com"
  creator_role=nexoAgenteBrowserKeyCreate

  bash infra/f2-nexo-agente-browser-wif.sh --apply-owner-wif

  gcloud iam roles create "$creator_role" --project="$project" \
    --title="Nexo agente browser: crear claves de perfil" \
    --permissions=cloudkms.cryptoKeys.create --stage=GA

  for role in "projects/$project/roles/$creator_role" roles/cloudkms.cryptoKeyEncrypterDecrypter; do
    gcloud kms keyrings add-iam-policy-binding "$ring" --project="$project" \
      --location="$region" --member="serviceAccount:$session_sa" --role="$role"
  done
)
```

### Perfiles y preparación posterior

Bucket privado `gs://nexo-agente-browser-mov-dev19`
(`europe-west1`, acceso uniforme, prevención pública, solo `.jpg` expira
tras un día). Llavero
`projects/mov-dev19/locations/europe-west1/keyRings/nexo-agente-browser`.
No crear una CryptoKey común: al guardar el primer perfil, el Job crea
`cryptoKeys/browser-<base64url(sha256(uid))>`, propósito `ENCRYPT_DECRYPT`.
El SHA-256 completo en base64url sin relleno deja el ID KMS en 51 caracteres.
No hay claves antiguas que migrar: KMS rechaza el formato hexadecimal de
72 caracteres.
En GCS se conserva el SHA-256 hexadecimal:
`users/<sha256(uid)>/browser/profile-v1.enc`.

El borrado IAP conserva el UID, programa la destrucción de las versiones
existentes y elimina el objeto. Cloud KMS [requiere una primaria habilitada
para cifrar](https://docs.cloud.google.com/kms/docs/key-states#primary_key_version).
Solo HTTP 404 significa que el recurso no existe. Si un Job nuevo no
encuentra el perfil y `encrypt` devuelve HTTP 400, el
Job comprueba el estado de la primaria. Solo si es `DESTROY_SCHEDULED` o
`DESTROYED` crea una versión nueva, la promueve a primaria y reintenta.
No restaura ni habilita versiones viejas: los sobres antiguos siguen sin
poder descifrarse.

Permisos KMS para este ciclo, con bindings solo en el llavero dedicado:

| Identidad | Permisos |
|---|---|
| SA de sesión `nexo-agente-browser-session` | Conservar `cloudkms.cryptoKeys.create` y `cloudkms.cryptoKeyVersions.useToEncrypt`/`useToDecrypt` de los roles del bloque anterior. Para rotar, añadir un rol personalizado con `cloudkms.cryptoKeys.get` (consultar la primaria), `cloudkms.cryptoKeyVersions.create` y `cloudkms.cryptoKeys.update` ([promover a primaria](https://docs.cloud.google.com/kms/docs/reference/rest/v1/projects.locations.keyRings.cryptoKeys/updatePrimaryVersion)). No conceder `restore`, `destroy` ni `cryptoKeyVersions.update`. |
| SA web `nexo-agente-api` | Para el borrado, rol personalizado con solo `cloudkms.cryptoKeyVersions.list` y `cloudkms.cryptoKeyVersions.destroy`. No necesita crear, rotar, restaurar, cifrar ni descifrar. |

Verificar los permisos efectivos de cada SA antes de autorizar la prueba
del ciclo. No conceder bindings de proyecto ni permisos al broker o a
callbacks.

Para una instalación existente, el titular puede ejecutar
`bash infra/f2-nexo-agente-profile-cycle.sh --apply-owner-profile-cycle`.
Conserva `create` en el rol de sesión y añade los tres permisos de renovación.
El rol web de borrado contiene los dos permisos KMS anteriores y
`storage.objects.list`/`storage.objects.delete`; se concede solo al llavero
y al bucket de perfiles, sin bindings de proyecto. Los permisos KMS solo
son efectivos en el llavero y los de Storage en el bucket. No concede
lectura de perfiles, cifrado, restauración ni escritura.

El pool administrado `mov-dev19.svc.id.goog` autoriza identidades de GKE,
pero la integración soportada entrega las credenciales a través del
servidor de metadatos GKE. Un principal IAM de ese pool o un binding
`roles/iam.workloadIdentityUser` no registra un proveedor OIDC para el JWT
proyectado. No se ha validado un intercambio STS directo soportado con ese
pool; **no activar metadata como alternativa**. Para el contrato actual,
el titular debe crear el pool y proveedor dedicados (operador no puede
crear ninguno ni hacer `resourcemanager.projects.setIamPolicy`):

1. El bloque del titular usa
   [el script WIF](../infra/f2-nexo-agente-browser-wif.sh) para crear el
   pool global `nexo-agente-browser` y su proveedor `nexo-autopilot`.
   Discovery verificado por REST en
   `https://gke-7351d5ae4ba94fa98411dade8b55f977dba5-70678129241.europe-west1.gke.goog/.well-known/openid-configuration`:
   issuer `https://container.googleapis.com/v1/projects/mov-dev19/locations/europe-west1/clusters/nexo-autopilot`,
   JWKS anunciado `https://10.20.0.2:443/openid/v1/jwks`. El script obtiene
   las claves públicas del mismo API server por su endpoint DNS autenticado
   (`/openid/v1/jwks`, verificado con una clave RSA/RS256) y las adjunta al
   proveedor, sin depender del acceso de STS a esa IP privada. Ante rotación
   del clúster, usar el mismo script con `--rotate-owner-jwks` y volver a
   probar el intercambio antes de habilitar los Jobs.
2. Una vez creado el proveedor y autorizado WIF, el operador concede en
   **la SA ya existente** `nexo-agente-browser-session@mov-dev19.iam.gserviceaccount.com`
   el rol `roles/iam.workloadIdentityUser` solo a
   `principal://iam.googleapis.com/projects/70678129241/locations/global/workloadIdentityPools/nexo-agente-browser/subject/system:serviceaccount:nexo-agente-browser:nexo-agente-browser-session`.
   No dar permisos de perfiles, KMS ni WIF al broker. No crear claves de
   servicio ni una CryptoKey de perfil de prueba en este paso.
3. Generar `adc.json` sin clave con
   `gcloud iam workload-identity-pools create-cred-config projects/70678129241/locations/global/workloadIdentityPools/nexo-agente-browser/providers/nexo-autopilot
   --service-account=nexo-agente-browser-session@mov-dev19.iam.gserviceaccount.com
   --credential-source-file=/var/run/nexo-browser-identity/token --output-file=adc.json`.
   Cargarlo como ConfigMap `nexo-agente-browser-wif`, clave `adc.json`.
   El JWT usa audiencia `nexo-agente-browser-sts`; el campo `audience` de
   ADC es el recurso del proveedor prefijado por `//iam.googleapis.com/`.
   Validar desde un Job que el flujo STS/impersonación alcanza KMS/GCS por
   HTTPS sin metadata.
4. El ConfigMap `nexo-agente-browser-config` lleva `NEXO_BROWSER_BUCKET=nexo-agente-browser-mov-dev19`,
   `NEXO_BROWSER_KMS_RING` como arriba, `NEXO_BROWSER_WIF_AUDIENCE=nexo-agente-browser-sts`,
   `NEXO_BROWSER_CALLER` con la SA web y
   `NEXO_BROWSER_CALLBACKS_CALLER` con la SA de callbacks. El cliente
   emite OIDC con audiencia fija `nexo-agente-browser-worker`.
   Usar los Secrets TLS ya creados `nexo-agente-browser-tls` (SAN `browser.nexo-agente.internal`)
   y `nexo-agente-browser-legacy-tls` (SAN `browser-legacy.nexo-agente.internal`),
   ambos con `tls.crt` y `tls.key`. Sincronizar la versión del HMAC de web
   como Secret `nexo-agente-browser-hmac`, clave `value`, sin registrarla.
5. Los manifiestos ya fijan la red y el digest oficial. `broker.yaml`
   fija `NEXO_BROWSER_IMAGE` para las sesiones; no se toma del ConfigMap.
   Tras autorización, preparar ServiceAccounts y NetworkPolicy, y verificar
   la admisión del operador antes de aplicar por separado el RBAC del
   titular. Completar Secrets/ConfigMaps antes de Deployments/Services.
   Legacy, broker y sesiones permiten DNS por TCP/UDP 53 hacia NodeLocal
   DNS (`169.254.20.10/32`) y conservan la regla para los Pods de
   `kube-dns`. Preview no necesita DNS y sigue sin egress.
   El ConfigMap legacy conserva los hosts y el destino POST exacto leídos
   del Deployment vivo `nexo/nexo-browser-worker`; no requieren una nueva
   aprobación. Revisar solo los cambios futuros a esas listas. La preview
   se conserva por su ruta fija al ClusterIP dentro de `nexo-agente-browser`,
   fuera de la allowlist de navegación HTTPS de Chromium.
6. Antes de cambiar tráfico, probar ambas SA con la audiencia correcta,
   comprobar el rechazo de `nexo-api@`, que callbacks no resuelve decisiones
   y que Chromium y preview funcionan en gVisor. Verificar la resolución por
   NodeLocal DNS en legacy, broker y sesión, egress denegado en preview,
   acceso STS de la sesión full y lectura/escritura de un perfil de prueba.
   No usar la SA compartida como alternativa.

### Red privada preparada: browser y Claude

La subred `nexo-agente-run-subnet` (`10.23.0.0/24`, Private Google Access
activo) está en `nexo-vpc`, región `europe-west1`. Al preparar el corte,
`nexo-agente` y `nexo-agente-callbacks` seguían en `nexo-subnet` con
`PRIVATE_RANGES_ONLY`. En un corte posterior autorizado, mover solo esas
dos revisiones de agente a la subred dedicada, conservando
`PRIVATE_RANGES_ONLY`; no se cambió Cloud Run ni el tráfico en este corte.

| Host privado | VIP reservada | Secret TLS |
|---|---|---|
| `browser.nexo-agente.internal` | `10.20.0.211` | `nexo-agente-browser/nexo-agente-browser-tls` |
| `browser-legacy.nexo-agente.internal` | `10.20.0.210` | `nexo-agente-browser/nexo-agente-browser-legacy-tls` |
| `claude.nexo-agente.internal` | `10.20.0.209` | Pendiente: `nexo-agente-claude/nexo-agente-claude-tls` |

Las VIP están en la subred de nodos GKE `nexo-subnet` (`10.20.0.0/24`),
con propósito `SHARED_LOADBALANCER_VIP`. Los registros A (TTL 300) existen
en la zona privada `nexo-agente-internal`, vinculada solo a `nexo-vpc`.
No hay reglas de reenvío para esas VIP. El preflight comprobó los secundarios
`nexo-pods=10.21.0.0/20`, `nexo-services=10.22.0.0/24`, las subredes del
proyecto y las rutas de `nexo-vpc`: no hay solape con la nueva subred, ni
peerings de esa VPC o rutas BGP aprendidas en su router. El listado de
conectores Serverless VPC Access devolvió `403 PERMISSION_DENIED`; el
listado de Cloud Run sí confirmó Direct VPC, sin conectores, para ambas
revisiones de agente. El broker limita el acceso al API server a
`10.22.0.1/32` (ClusterIP de `kubernetes.default`) y `10.20.0.2/32`
(su EndpointSlice), por TCP 443; verificar el camino tras el despliegue.

Los dos Secrets TLS de browser se crearon con SAN propios y la CA pública
enlazada arriba. No se guardó la clave de la CA: para renovar, coordinar
una CA nueva con la configuración de confianza de ambos clientes.
En el namespace dedicado `nexo-agente-claude` se creó el Secret TLS
`nexo-agente-claude-tls` con SAN `claude.nexo-agente.internal`, firmado
por [la CA pública de Claude](../infra/k8s/nexo-agente-claude/ca.pem).
Las claves se generaron en memoria y no se conservó la clave de firma
de la CA. Cuando se autorice la conmutación, usar
`NEXO_CLAUDE_URL=https://claude.nexo-agente.internal:8443` y el PEM de
esa CA en `NEXO_CLAUDE_CA_PEM`.

[El Service ILB de Claude](../infra/k8s/nexo-agente-claude/private-service.yaml)
no se aplicó. Conserva `10.20.0.0/24` del contrato F5 y admite la nueva
subred `10.23.0.0/24`; no modifica el Service ClusterIP de F5. F5
confirmó que añadió el nuevo rango al ingress TCP 8443 de su NetworkPolicy;
comprobar que se aplique esa variante al desplegar. Los ILB de browser
admiten solo la subred dedicada.

### Digests oficiales de browser y Claude

Cloud Build `c2374c20-9e88-4e70-9abe-95a47a61fbde`, fuente `157e20f`:

- Browser legacy y preview (sin cambios):
  `europe-west1-docker.pkg.dev/mov-dev19/nexo/nexo-browser-worker@sha256:a08c927d2992dfe74ab99e778995f4f2ad043acb8d883e0609f3bca5a56f446b`.
- Claude (StatefulSet de F5, no modificado en este delta):
  `europe-west1-docker.pkg.dev/mov-dev19/nexo/nexo-claude-worker@sha256:5677fb3e23e074511acf38a5aa49e1c29e218f46f6af16feb7fee8af8ee777e2`.

El broker y los Jobs de **browser full** usan el build oficial
`ed342322-b742-4e30-8e4c-c2dc8cef120f`, fuente `bbe2a7051e2c4276ac9becbbb0f70fdf2248e91b`,
con ID KMS de 51 caracteres, rotación tras borrado, proyecto WIF explícito
y diagnóstico seguro por etapas:
`europe-west1-docker.pkg.dev/mov-dev19/nexo/nexo-browser-worker@sha256:d7aaf93347a8d431c9323143636cf5ca0ae07fab6a84b65e9a4d0b033406e438`.
La admisión y los dos pins del broker coinciden; el binding conserva `Deny`.
No actualizar legacy ni preview para este cambio.

La imagen candidata común de API/callbacks procede del mismo SHA, build
`e428c8c8-d58c-4938-b29d-ff6a474f4aad`, tag `integracion-bbe2a7051e2c`:
`europe-west1-docker.pkg.dev/mov-dev19/nexo/nexo-agente@sha256:51e9eb74e1f4bf35f83f17ed7ab373c42db5fa2a1d1f43dcaea194e85e375dff`.
Verificar el build y el tag por GET antes de utilizarla; un tag no constituye
por sí solo una attestation de procedencia. Los cambios posteriores solo de
pins o de esta documentación no cambian el código de esa imagen.

## Plan de imágenes y conmutación

### Compatibilidad de IAM antes del canary

Las identidades nuevas de web y callbacks necesitan `storage.objectUser`
solo en los prefijos históricos `workspaces/` y `sites/` de
`nexo-artifacts-mov-dev19`, para escribir revisiones y eliminar sus generaciones.
Solo la API necesita listar ese bucket para borrar los objetos del UID:
el grant adicional de `storage.objectViewer` está condicionado al recurso
**bucket**, no autoriza leer objetos fuera de aquellos prefijos. El Terraform
de workspace describe ese alcance; revisar el plan antes de reconciliarlo.

Si se conserva `NEXO_EMAIL_SECRET` del servicio anterior, la nueva SA web
necesita `secretAccessor` únicamente sobre ese secreto existente
(`nexo-email-sender` en dev19). No copiar su valor ni crear otra versión.
Callbacks no hereda ese permiso cuando no tiene configurado ese proveedor.
La configuración Terraform para instalaciones nuevas conserva el secreto
dedicado `nexo-agente-email-sender`.

### Construcción

Construir desde la raíz, con credenciales de publicación existentes, en
`europe-west1-docker.pkg.dev/mov-dev19/nexo`. Publicar por digest; no tocar
selectores ni tags de despliegues compartidos.

1. `docker build -f services/workspace/Dockerfile -t "$REGISTRY/nexo-workspace:$SHA" .`.
   Conservar nombre de imagen: código y política validan ese path exacto.
2. `docker build -f services/browser-worker/Dockerfile -t "$REGISTRY/nexo-agente-browser:$SHA" services/browser-worker`.
   Los manifiestos eligen `node full-server.mjs`, `node server.mjs --isolated`
   o `node project-preview-server.mjs`; el CMD sin argumentos sigue intacto.
3. `bash services/api/scripts/docker-smoke.sh`, después
   `docker build -f services/api/Dockerfile -t "$REGISTRY/nexo-agente:$SHA" .`.
   El mismo digest sirve ambos entrypoints. `docker push` de cada referencia
   y registrar digest. `services/claude-worker/Dockerfile` no cambió en F2;
   no reconstruir ni volver a desplegar ese worker como parte de F2.
4. Aprovisionar primero secretos/IAM/red/broker y validar gVisor y
   default-deny. Desplegar callbacks privado, validar OIDC y barrido, luego
   web bajo IAP con la misma versión de aprobaciones/VAPID. No cambiar la
   revisión de tráfico hasta superar esas pruebas. Las pruebas locales no
   validan entrega push con pestaña cerrada, IAP ni IAM/STS de producción.

## Scheduler y Cloud Tasks

Las colas ya existen: `nexo-agente-automations` (dispara
`POST /internal/routines/fire`, override de host HTTPS y OIDC al
`NEXO_SERVICE_URL` anterior) y `nexo-agente-missions` (`POST /internal/mission`,
OIDC por tarea, misma audiencia). No recrearlas. Para el nuevo Scheduler
`nexo-agente-routines-sweep` en `europe-west1`, usar `*/15 * * * *`, UTC,
`POST https://nexo-agente-callbacks-jq5zm7qymq-ew.a.run.app/internal/routines/sweep`,
audiencia `https://nexo-agente-callbacks-jq5zm7qymq-ew.a.run.app` sin ruta y
`nexo-scheduler@mov-dev19.iam.gserviceaccount.com`. Confirmar `actAs` para
el operador ya autorizado y que Scheduler puede emitir OIDC. Tras verificar
la respuesta 204 y recuperación en callbacks, pausar únicamente
`nexo-agente-automations` (job por minuto). **Conservar
`nexo-agente-recovery`**: su `POST /internal/tick` también barre avisos y
correo, memorias y repaso; `/internal/routines/sweep` no los barre.

## Qué puede generar Infra y qué tiene que entregar el titular

- [Script](../infra/f2-nexo-agente.sh): provisionamiento de una sola pasada
  para recursos nuevos (no es un migrador ni un actualizador de servicios).
  Crea llavero/bucket, claves secretas aleatorias HMAC si faltan versiones,
  HMAC de rutina, par VAPID y Scheduler. Lee primero las identidades y
  contenedores preexistentes. Ejecutar desde un entorno autorizado con
  `gcloud`, Node, `npm ci --prefix services/api`, OpenSSL, y después de
  configurar roles del titular. No ejecutar para «probar»; solo
  `bash -n infra/f2-nexo-agente.sh`. Si se interrumpe, inventariar recursos
  antes de continuar; no regenerar VAPID ni borrar recursos indiscriminadamente.
- Ya en Secret Manager: `nexo-agente-oauth-state:1` y los dos secretos de
  cliente Google `nexo-agente-google-oauth-client-id:1` y
  `nexo-agente-google-oauth-client-secret:1`. No crear otra versión. Son
  credenciales de conectores, no el cliente de IAP. El estado/PKCE está
  pendiente en memoria durante diez minutos; para el primer piloto,
  mantener una única instancia web estable durante el consentimiento.
- Correo transaccional: **no hay SMTP**. El titular de un buzón Gmail
  dedicado entrega, por canal seguro, un JSON Secret Manager
  `nexo-agente-email-sender` de tipo `oauth`, campos `client_id`,
  `client_secret`, `refresh_token`, autorizado para
  `https://www.googleapis.com/auth/gmail.send`, o Workspace con delegación
  autorizada de dominio, JSON `type=workspace`, `client_email`,
  `private_key`, `subject`. Preferir OAuth del buzón dedicado y no usar
  credenciales del usuario conectado. Sin este secreto solo hay simulación
  por log. El correo que dispara una rutina explícita usa Gmail conectado
  bajo consentimiento separado.
- **Google**: titular habilita Gmail, Calendar y Drive API en el proyecto;
  callbacks OAuth son de la web bajo IAP. Sufijo exacto por conector y
  scopes solicitados (prefijo `https://www.googleapis.com/auth/` para cada
  scope de la última columna; también `openid email` en los tres):

  | Redirect exacto | Scopes |
  |---|---|
  | `https://nexo-agente-jq5zm7qymq-ew.a.run.app/v1/connections/gmail/callback` | `gmail.readonly gmail.compose gmail.modify` |
  | `https://nexo-agente-jq5zm7qymq-ew.a.run.app/v1/connections/google_calendar/callback` | `calendar.readonly calendar.events` |
  | `https://nexo-agente-jq5zm7qymq-ew.a.run.app/v1/connections/google_drive/callback` | `drive.readonly drive.file` |

  El titular confirmó los redirects corregidos y los scopes de la tabla.
  Para activar, verificar primero por revisión que web y callbacks ejecutan
  con las SA dedicadas de esta guía, no con la identidad compartida
  `nexo-api@`. Preparar el IAM por secreto y el borrado de cuenta; entonces
  el dueño del despliegue puede inyectar las referencias versionadas de la
  tabla. No usar un override común de redirect. Gmail Pub/Sub y Calendar
  Channels reales todavía no se dan de alta automáticamente.
- **Slack pendiente del titular**: crear app e instalarla en el workspace
  autorizado; registrar
  `https://nexo-agente-jq5zm7qymq-ew.a.run.app/v1/connections/slack/callback`
  y los **User Token Scopes** `channels:read`, `channels:history`,
  `chat:write` (la API pide `user_scope`, no bot scopes). Guardar ID y
  secreto en los dos secretos de Slack de la tabla cuando existan.
