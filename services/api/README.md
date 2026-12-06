# API de Nexo

`nexo-api` sirve React y la API del mismo origen en Cloud Run (Bélgica). IAM exige un invocador autenticado; no hay vínculo público. Es un espacio privado único: concede `roles/run.invoker` **solo** a identidades que deban acceder a sus misiones. La imagen se crea desde la raíz con `docker build -f services/api/Dockerfile .`; el stack recibe su digest de Artifact Registry por `TF_VAR_nexo_api_image`.

Imagen desplegada de fase 2: `europe-west1-docker.pkg.dev/mov-dev19/nexo/nexo-api@sha256:7bd980e649991ff1718c080c44a66f2c366061f02f33c8420edc708fb75bc946`.

## Lienzo privado y configuración guiada

En **Inicio**, Nexo responde en streaming con el proveedor seleccionado y guarda el hilo en Firestore. Las respuestas pueden incluir tablas, un gráfico de barras validado y fuentes cuando Vertex devuelve referencias. Un diseño conceptual abre un Lienzo lateral y muestra el borrador conforme llegan componentes completos. El HTML admite desplegables, selectores y diagramas con SVG de plantilla, sin JavaScript. Solo la versión completa se guarda; se puede iterar en el hilo, comparar con la primera versión, restaurar una anterior y descargar el HTML. La vista usa un iframe sin permisos adicionales y CSP; no ejecuta React ni código arbitrario.

Una solicitud para construir una web estática puede abrir una misión de proyecto. Si el workspace está habilitado, la misión diseña, genera un manifiesto de rutas y contratos, y escribe hasta tres archivos React en paralelo. Al continuar un archivo, quita vallas y solapamientos; si un fragmento no es válido, mantiene el prefijo y reintenta solo ese archivo con una implementación más corta. Si el archivo no cabe, replantea el manifiesto y lo divide en módulos sin regenerar los archivos ya preparados. Compila y ejecuta pruebas unitarias en un Job efímero de gVisor sin red, con dependencias empaquetadas. Si falla la compilación, una prueba o la vista previa, el agente selecciona los archivos que debe corregir y conserva los demás. El workspace guarda borrador, compilación y registro en el bucket privado de artefactos con CMEK; la web muestra código y pruebas, sin ejecutar el bundle en el navegador del titular. El flujo anterior de Lienzo sigue disponible para misiones sin compilación.

Cuando se habilita la entrega de proyectos, las misiones nuevas usan un operador Chromium en un pod gVisor independiente sin egress. Una prueba fallida devuelve la compilación a desarrollo. En el Lienzo aparece una captura privada de la compilación verificada. Si el objetivo solicita despliegue privado, Nexo pide aprobación para el SHA-256 comprobado, guarda una revisión inmutable en el bucket privado de artefactos y vuelve a probar los bytes leídos de GCS antes de activar la revisión en Firestore. El acceso al HTML activo es una descarga autenticada tras IAP, nunca una ruta pública ni ejecución en el navegador del titular. Volver a una versión anterior exige confirmación, revalidación y la generación activa del registro.

**Generar imagen** usa `gemini-2.5-flash-image` en Vertex AI en `europe-west1` (Bélgica). Envía solo el texto escrito, sin la conversación, artefactos ni identificadores de Nexo. Los PNG se guardan en el bucket de artefactos privado con CMEK de la misma región. Solo el titular verificado puede leerlos en el chat o en el Lienzo de la conversación. No se recurre a otra región ni se publica la imagen. Para desactivar la generación, configura `nexo_imagen_model = null` en Terraform.

Para una misión terminada, **Lienzo y entregables** crea una página estática con Gemini a partir de sus resultados. Las versiones conservan autor, fecha y SHA-256. Para activar una versión en el enlace privado se requiere una aprobación de un solo uso ligada a ese digest y al destino privado. Para volver a una versión anterior, selecciónala y aprueba su activación. Las vistas se sirven únicamente al titular verificado por IAP; no ejecutan código ni realizan solicitudes externas. No existe un destino público configurable en este corte.

En **Ajustes**, la instalación guiada presenta la conexión opcional de Claude, los permisos disponibles, la configuración administrativa del correo de avisos y el primer objetivo. La configuración de Gmail y su revocación no se ejecutan desde el navegador.

### Conectar una cuenta remitente de Gmail

1. En Google Cloud, dentro de `mov-dev19`, abre **Google Auth Platform**. Configura el consentimiento para tu organización (tipo interno si está disponible); si usas una aplicación externa en pruebas, añade la cuenta remitente como usuario de prueba. Los tokens de una app externa en pruebas con este permiso pueden caducar a los siete días.
2. Crea un cliente OAuth de tipo **Aplicación web**. Autoriza exactamente la URI de retorno `https://developers.google.com/oauthplayground`. Configura solo el alcance de Gmail `https://www.googleapis.com/auth/gmail.send`. Gmail API ya está gestionada por Terraform; si Workspace restringe el alcance, el administrador debe autorizar el cliente.
3. En el [OAuth Playground de Google](https://developers.google.com/oauthplayground/), abre el engranaje, elige **Use your own OAuth credentials**, introduce el ID y el secreto de ese cliente, y selecciona **Access type: Offline**. Introduce el alcance `https://www.googleapis.com/auth/gmail.send`, pulsa **Authorize APIs** e inicia sesión con la cuenta exacta que enviará los correos. Pulsa **Exchange authorization code for tokens** y copia solo el **Refresh token**. No uses el token de acceso ni ejecutes una solicitud de Gmail en el Playground.
4. Guarda los tres valores en una nueva versión del secreto regional existente. En un terminal Bash de confianza de tu máquina, con tu identidad autorizada para añadir versiones:

```bash
read -rsp 'ID del cliente OAuth: ' CLIENT_ID; printf '\n'
read -rsp 'Secreto del cliente OAuth: ' CLIENT_SECRET; printf '\n'
read -rsp 'Token de refresco OAuth: ' REFRESH_TOKEN; printf '\n'
printf '%s\0%s\0%s' "$CLIENT_ID" "$CLIENT_SECRET" "$REFRESH_TOKEN" |
  jq -Rs 'split("\u0000") | {type:"oauth",client_id:.[0],client_secret:.[1],refresh_token:.[2]}' |
  gcloud secrets versions add nexo-email-sender --project=mov-dev19 --data-file=-
unset CLIENT_ID CLIENT_SECRET REFRESH_TOKEN
```

No pegues esos valores en el chat ni los guardes en el repositorio. Configurar el secreto **no envía correos**: una automatización genera un aviso y el titular debe revisarlo y pulsar **Aprobar correo** en Atención. Sin una versión del secreto el envío es simulado. Si Gmail no confirma el envío, Nexo lo marca como incierto y no lo vuelve a intentar automáticamente. Para desconectar, revoca la concesión de la aplicación en tu cuenta de Google y deshabilita la versión correspondiente del secreto sin borrarla.

## Acceso local

Los callbacks de Scheduler, Cloud Tasks y Pub/Sub y los webhooks firmados viven en `nexo-callbacks`, con Cloud Run IAM y sin IAP. La web y la gestión de reglas permanecen en `nexo-api`. Si el smoke se ejecuta durante la migración antes de activar IAP, pasa también `NEXO_CALLBACK_URL` y `CALLBACK_ID_TOKEN` (audiencia igual a la URL de callbacks).

Con una identidad autorizada (autentícate en `gcloud` y solicita un vínculo de invocador a un administrador si lo necesitas):

```sh
gcloud run services proxy nexo-api --project mov-dev19 --region europe-west1 --port 8080
```

Abre http://localhost:8080. Con `?demo` se abre la simulación sin enviar objetivos a Vertex. El HTML autocontenido en `prototype/dist/` también abre la demo sin servidor.

Para desarrollo: `npm ci && npm run check && npm test` en `services/api`; en `prototype`, `npm ci && npm run build && npm test`. Con ADC autorizadas para Firestore y Vertex, `npm start` sirve la API en :8080 y `npm run dev` desde `prototype` conecta al backend local. En local, un `POST /internal/tick` procesa misiones cuando no hay Scheduler.

## API

| Operación | Ruta |
|---|---|
| Crear (campos `goal` y opcionalmente `recipe`, `params`) | `POST /v1/missions`, con `Idempotency-Key` |
| Listar y consultar | `GET /v1/missions`, `GET /v1/missions/{id}` |
| Plan y actividad en vivo | `GET /v1/missions/{id}/events` (SSE, `Last-Event-ID`; polling de respaldo) |
| Chat | `POST /v1/missions/{id}/chat` con `text` |
| Aprobar o rechazar | `POST /v1/decisions/{id}/resolve` con `choice` (`approve` / `reject`) y `version` |
| Cancelar | `POST /v1/missions/{id}/cancel` con `{}` |
| Gestionar automatizaciones | `GET /v1/automations`, `POST /v1/automations`, `POST /v1/automations/{id}/edit`, `POST /v1/automations/{id}/state` con `active` |
| Agenda real | `GET /v1/agenda` (próximas ejecuciones, actividad y correos pendientes) |
| Aprobar o rechazar correo | `POST /v1/agenda/{id}/email` con `choice` (`approve` / `reject`) |
| Entrada webhook privada (`nexo-callbacks`) | `POST /hooks/v1/{id}` |
| Preparar y verificar el HTML de una misión completada | `POST /v1/canvas/{id}/generate` |
| Ver y descargar HTML verificado | `GET /v1/canvas/{id}/preview/{version}`, `GET /v1/canvas/{id}/download/{version}` |
| Solicitar o resolver la activación privada | `POST /v1/canvas/{id}/request`, `POST /v1/canvas/{id}/resolve` |

Gemini 2.5 Flash genera el plan JSON y ejecuta herramientas textuales acotadas; Nexo valida dependencias y herramientas antes de ejecutarlas. Una receta YAML incluida, `review-brief` (parámetro `topic`), permite comprobar el replanteo y la aprobación de principio a fin. El historial de versiones y los resultados se confirman en Firestore `nexo` con transacciones. Un job autenticado de Cloud Scheduler revisa la cola cada minuto; los leases vencidos se recuperan después de un reinicio, sin volver a ejecutar pasos ya confirmados. Una llamada al modelo que no llegó a confirmarse puede repetirse.

## Automatizaciones

Una regla de fase 2 define `title`, `trigger` y `action`. El disparador es `schedule` con `everyMinutes`, `monitor` con intervalo, URL HTTPS y condición, o `webhook`. La acción es `mission` con `goal`, o `notice` con `text` y `email` opcional. Los intervalos van de 1 a 10.080 minutos; tras una interrupción se dispara una vez y no se recupera cada turno omitido. Un monitor JSON compara un valor escalar en una ruta con puntos, y HTML busca una subcadena literal (no ejecuta JS). El disparo ocurre al pasar a verdadero; un error de consulta no vuelve a armar el monitor. No se entrega al modelo el contenido de la URL o del webhook.

El webhook requiere un token de invocador de Cloud Run y estos encabezados: `Content-Type: application/json`, `X-Nexo-Timestamp` (segundos Unix, tolerancia ±5 min), `X-Nexo-Event` (ID estable de 1–96 caracteres alfanuméricos, guión o guión bajo) y `X-Nexo-Signature` (`sha256=<hex>`). Firma con HMAC-SHA256 usando el secreto mostrado al crear la regla como cadena UTF-8, sobre `timestamp + "." + eventId + "." + cuerpo JSON exacto`. Reutiliza el ID para reintentos. El cuerpo se limita a 16 KiB y no se conserva. Solo da acceso a identidades de confianza: Cloud Run protege todas las rutas por igual.

El envío de correos queda sujeto a aprobación incluso con credenciales configuradas; la configuración del remitente está en [la guía de infra](../../infra/README.md).

Tras desplegar la fase 2, ejecuta `node services/api/smoke-proactivity.mjs` desde la raíz con `NEXO_RUN_URL` y un `ID_TOKEN` para un invocador autorizado en el entorno local. El script crea tres reglas temporales, verifica la agenda y las misiones creadas, y pausa las reglas al terminar. No envía correo.

**Límites:** espacio de un único titular, sin compras ni publicación pública. Los monitores aceptan HTTPS público IPv4, sin redirecciones, autenticación, ni acceso a redes internas. Los intervalos frecuentes, el chat y las misiones consumen Cloud Run, Firestore y el modelo elegido. La API web y los callbacks mantienen una instancia mínima.

## Smoke del entregable privado

Entra en la URL de `nexo-api` con la cuenta del titular (IAP); no hace falta conectar Claude. Crea dos misiones con Gemini, por ejemplo una guía de reciclaje y un calendario de mantenimiento, y espera a que finalicen. En **Lienzo y entregables**, genera dos versiones de una misión: ambas deben indicar que Chromium verificó la página. Abre la vista y descarga el HTML para comprobar que usan la misma versión. Activa v2 mediante la aprobación privada y verifica el enlace activo. Selecciona v1, solicita una nueva aprobación y resuélvela; el enlace activo debe volver a v1 y v2 debe seguir disponible en el selector.

El operador recibe únicamente HTML ya escapado por la API, en una sesión efímera sin salida de red. Firestore conserva revisión, huellas de contenido y HTML, fecha de verificación, destino privado y fecha de resolución. La descarga prepara un archivo autónomo, no publica nada.

`node services/api/smoke-canvas.mjs` prueba el flujo de generación y rollback sin pasar por IAP. Requiere ADC autorizadas para Vertex y la base Firestore `nexo`, y Chromium disponible para Playwright con su sandbox activo. Usa una misión ficticia y la elimina al terminar. La opción `--gcs` añade una prueba del adaptador con objetos temporales en el bucket privado.

### Publicar en el bucket privado (desactivado por defecto)

No hay una ruta HTTP para este comando de publicación privada. Un operador autorizado para Firestore y el bucket puede activar el comando **solo tras la aprobación del titular**: `NEXO_ENABLE_SITE_RELEASE=true node services/api/site-release-cli.ts MISION VERSION nexo-sites-mov-dev19 SHA256_HTML GENERACION_ACTIVA`. La versión debe estar verificada y aprobada en el Lienzo. Confirma por separado el destino y el SHA-256 del HTML (campo `htmlDigest` de la revisión). Usa generación `0` solo si no existe `sites/MISION/active.json`; para actualizar o volver a una versión anterior usa la generación actual de ese objeto. Cada revisión HTML es inmutable por digest; el manifiesto activo cambia solo si la generación coincide. Si GCS no confirma la operación, lee el manifiesto antes de reintentar. Cloud Run no ejecuta el comando ni tiene permisos de escritura en ese bucket por este cambio. No hay acceso público.

### Publicación pública de proyectos (desactivada)

El destino es el sitio dedicado `nexo-sites-mov-dev19` (`https://nexo-sites-mov-dev19.web.app`). Terraform conserva el sitio con `nexo_provision_firebase_hosting = true` por defecto. El aprovisionamiento vincula Firebase al proyecto de forma irreversible si aún no está vinculado y no crea ningún release. Si Firebase ya está vinculado pero no está en el estado de Terraform, importa el proyecto antes de aplicar.

La API permanece desactivada salvo que se configuren `nexo_enable_public_release = true`, `nexo_public_project` con el ID exacto de la misión e IAP. El sitio está dedicado a esa misión: Hosting activa y restaura el sitio entero. El plan de aprovisionamiento asigna de forma aditiva a `nexo-api` un rol personalizado con `firebasehosting.sites.get` y `firebasehosting.sites.update`, sin habilitar el flag. Es un permiso del proyecto, no del sitio; el adaptador solo permite el destino configurado. No se otorga al runtime permiso de crear ni borrar sitios.

El titular consulta `GET /v1/projects/{id}/publication` para obtener versión, SHA-256 y destino (`site` y `origin`). Un `POST` a la misma ruta con esos campos y `"decision":"PUBLICAR EN INTERNET"` registra la aprobación y publica el HTML exacto como `/index.html`. Para restaurar, envía `"decision":"RESTAURAR PUBLICACIÓN"` con una versión y huella del historial público: Nexo crea un release de la versión anterior de Hosting, sin tocar el rollback privado. Si Hosting no confirma la operación, Nexo no la reintenta automáticamente.
