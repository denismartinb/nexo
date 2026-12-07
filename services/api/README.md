# API de Nexo Agente

La entrada web sirve Brisa y la API del mismo origen; callbacks es una entrada privada separada para tareas y webhooks. La imagen se construye desde la raíz con `docker build -f services/api/Dockerfile .`. La configuración de la beta no se aplica al servicio legado `nexo-api`.

## Runner F1

Con `NEXO_ENGINE=runner NEXO_STORE=memory NEXO_MODEL=scripted NEXO_AUTH_MODE=local`, el ciclo de misiones se ejecuta localmente sin tráfico de nube. `NEXO_ENGINE=legacy` mantiene el motor anterior; legacy se conserva por defecto. En runner, las misiones antiguas permanecen consultables, pero no se ejecutan ni admiten cambios.

La API escribe en `{NEXO_COLLECTION_PREFIX}users/{uid}/missions/{id}` y sus subcolecciones `events`, `messages`, `artifacts` y `attention`. El documento de misión guarda el contador `eventSeq`; cada evento lo registra como `seq`, y `launchSeq` identifica una ejecución distinta. El stream público multiplexa todas las misiones del titular; al reconectar se reanuda la misión del último evento y las demás pueden reenviarse (deduplicar por `missionId, seq`).

### Purga de chats Runner

`DELETE /v1/missions/:id` comprueba el UID y retira el documento de misión en la misma transacción que guarda un recibo con `deletedAt` en `<prefijo>runnerMissionPurges`. El recibo impide que un reintento con la misma clave recree la misión. El barrido existente de callbacks retira el Job y espera las escrituras registradas antes de borrar mensajes, decisiones, eventos, entregables y el índice de atención. No borra versiones publicadas como proyectos independientes.

Para purgar sesiones y entregables de GCS, la cuenta de servicio `google_service_account.callbacks` necesita `storage.objects.list` en `NEXO_RUNNER_ARTIFACT_BUCKET` y `storage.objects.delete` para objetos bajo `users/<uid>/missions/<id>/` del mismo bucket. La política Terraform `callbacks_outputs` ya concede ambos en el bucket predeterminado mediante `roles/storage.objectUser`; si se cambia el bucket, verificar el grant sobre el destino. Las escrituras quedan registradas en la subcolección `writers`; si un proceso muere, no se debe retirar su marcador hasta confirmar que ya no puede escribir. Si falla la purga de GCS, el recibo sigue pendiente y el chat no reaparece.

## Protocolo interno del Job

El Job recibe `USER_ID`, `MISSION_ID`, `NEXO_RUNNER_SEQ`, `NEXO_RUNNER_MODEL`, `NEXO_RUNNER_STORE_URL` y `NEXO_RUNNER_TOKEN`. El prefijo de la API es `/internal/runner`; toda llamada del Job requiere la cabecera `X-Nexo-Runner-Token` de su ejecución. No se concede acceso directo a Firestore al pod. El proxy interno autentica las llamadas a Cloud Run mediante IAM y conserva el token de ejecución; no debe retransmitir rutas arbitrarias.

| POST | Cuerpo | Resultado |
|---|---|---|
| `state` | `{ userId, missionId, seq }` | Misión, mensajes sin entregar, atención, políticas e identificadores de artefactos |
| `signals` | Igual que `state` | SSE: `mission` (estado y control) y `messages` (pendientes), con listeners Firestore |
| `checkpoint` | `{ launch, payload: { checkpointId, sessionRef?, delivered?, events? } }` | Persiste sesión, marca `deliveredAt` y registra eventos en orden |
| `budget` | Igual que `state` | `{ continue }`: comprobar antes de cada turno |
| `turn` | `{ launch, payload: { turnId, inputTokens, outputTokens, cachedTokens, cacheCreationTokens? } }` | Coste del turno una sola vez, también en error; caché leída/creada se incluye en `inputTokens`, creación de 5 min a 1,25× entrada, devuelve `{ seq, continue }` |
| `effect` | `{ launch, payload: { id, result? } }` | Reserva un efecto; si ya está pendiente no se ejecuta de nuevo. Confirmar con `result: { text, error? }`. |
| `object` | Query `userId, missionId, seq, kind, id`; cuerpo `application/gzip` para subir | Guarda perfiles y artefactos. Sin cuerpo, devuelve únicamente el perfil señalado por `sessionRef`. |

Los presupuestos por misión y día UTC se configuran en céntimos USD. El Job debe detenerse al recibir `continue: false` y finalizar tras guardar el contexto; resolver «Ampliar presupuesto» concede otro tramo del presupuesto configurado. Los precios en `config.ts` son estimaciones en céntimos USD por millón de tokens.

## Notificaciones de misión y adjuntos

Solo en `nexo-agente`: configura `NEXO_NOTIFICATION_ORIGIN` (origen HTTPS público protegido por IAP) tanto en la entrada web como en el proceso de callbacks. Configura el mismo par VAPID en ambos mediante referencias de Cloud Run a Secret Manager (`NEXO_VAPID_PUBLIC_KEY=nexo-agente-vapid-public`, `NEXO_VAPID_PRIVATE_KEY=nexo-agente-vapid-private`), y `NEXO_VAPID_SUBJECT` (por ejemplo, un contacto `mailto:`). Concede acceso a los secretos únicamente a las cuentas de ejecución. No guardes el material VAPID en el repositorio.

Configura `NEXO_EMAIL_SECRET` con la ruta de un secreto `nexo-agente-` compatible con `ProjectEmail` en el proceso que despacha las notificaciones; sin credenciales, el correo solo registra una simulación. El barrido reutiliza el tick interno de misiones. El perfil y la bandeja se guardan en Firestore con el prefijo configurado de Nexo.

Los adjuntos del compositor inician un encargo de workspace y admiten hasta cinco archivos (70 KiB en total). Para recibirlos en `/work/inputs`, publica una imagen nueva de `services/workspace/Dockerfile` y usa su digest en `NEXO_WORKSPACE_IMAGE`. El pod conserva la política de entrada, red y permisos existente.

## Lienzo privado y configuración guiada

En **Inicio**, Nexo responde en streaming con el proveedor seleccionado y guarda el hilo en Firestore. Las respuestas pueden incluir tablas, un gráfico de barras validado y fuentes cuando Vertex devuelve referencias. Un diseño conceptual abre un Lienzo lateral y muestra el borrador conforme llegan componentes completos. El HTML admite desplegables, selectores y diagramas con SVG de plantilla, sin JavaScript. Solo la versión completa se guarda; se puede iterar en el hilo, comparar con la primera versión, restaurar una anterior y descargar el HTML. La vista usa un iframe sin permisos adicionales y CSP; no ejecuta React ni código arbitrario.

Una solicitud para construir una web estática puede abrir una misión de proyecto. Si el workspace está habilitado, la misión diseña, genera un manifiesto de rutas y contratos, y escribe hasta tres archivos React en paralelo. Al continuar un archivo, quita vallas y solapamientos; si un fragmento no es válido, mantiene el prefijo y reintenta solo ese archivo con una implementación más corta. Si el archivo no cabe, replantea el manifiesto y lo divide en módulos sin regenerar los archivos ya preparados. Compila y ejecuta pruebas unitarias en un Job efímero de gVisor sin red, con dependencias empaquetadas. Si falla la compilación, una prueba o la vista previa, el agente selecciona los archivos que debe corregir y conserva los demás. El workspace guarda borrador, compilación y registro en el bucket privado de artefactos con CMEK; la web muestra código y pruebas, sin ejecutar el bundle en el navegador del titular. El flujo anterior de Lienzo sigue disponible para misiones sin compilación.

Cuando se habilita la entrega de proyectos, las misiones nuevas usan un operador Chromium en un pod gVisor independiente sin egress. Una prueba fallida devuelve la compilación a desarrollo. En el Lienzo aparece una captura privada de la compilación verificada. Si el objetivo solicita despliegue privado, Nexo pide aprobación para el SHA-256 comprobado, guarda una revisión inmutable en el bucket privado de artefactos y vuelve a probar los bytes leídos de GCS antes de activar la revisión en Firestore. El acceso al HTML activo es una descarga autenticada tras IAP, nunca una ruta pública ni ejecución en el navegador del titular. Volver a una versión anterior exige confirmación, revalidación y la generación activa del registro.

La generación de imágenes no está habilitada: las solicitudes válidas a `imagen-4.0-generate-001` e `imagen-3.0-generate-002` devolvieron `404 NOT_FOUND` para `mov-dev19` en `europe-west1`. Nexo no recurre a otra región.

Para una misión terminada, **Lienzo y entregables** crea una página estática con Gemini a partir de sus resultados. Las versiones conservan autor, fecha y SHA-256. Para activar una versión en el enlace privado se requiere una aprobación de un solo uso ligada a ese digest y al destino privado. Para volver a una versión anterior, selecciónala y aprueba su activación. Las vistas se sirven únicamente al titular verificado por IAP; no ejecutan código ni realizan solicitudes externas. No existe un destino público configurable en este corte.

En **Ajustes**, la instalación guiada presenta la conexión opcional de Claude, los permisos disponibles, la configuración administrativa del correo de avisos y el primer objetivo. La configuración de Gmail y su revocación no se ejecutan desde el navegador.

## Acceso público en beta

Activa el proveedor Google de Identity Platform en el proyecto; registra el origen web en Identity Platform y en el cliente OAuth web de Google. En la entrada web usa `NEXO_AUTH_MODE=identity`, `NEXO_ENTRYPOINT=web`, `NEXO_IDENTITY_API_KEY`, `NEXO_GOOGLE_CLIENT_ID` y `NEXO_PUBLIC_ORIGIN` (origen HTTPS sin barra final). No configures IAP en esta entrada. Mantén autenticación de infraestructura en el servicio privado de callbacks y el modo IAP en las webs internas.

`NEXO_ALLOWED_EMAILS` admite al titular por correo verificado. El resto queda en la lista de espera de Firestore. Para invitar a alguien, genera un código aleatorio de alta entropía, entrega el código por privado e incluye solo su SHA-256 (hexadecimal) en `NEXO_INVITE_HASHES`, separado por comas. Cada código funciona una sola vez y el acceso queda asociado al UID de Identity Platform. La sesión web dura 55 minutos y se guarda en una cookie HttpOnly. La identidad de esta entrada es un espacio distinto del UID IAP interno; no migra sus datos sin un proceso explícito.

### Cuotas y datos

La beta usa el plan gratuito: 3 encargos simultáneos (se incluyen los que esperan aprobación), hasta 10 rutinas, 100 MiB para archivos y 20 USD de cómputo por día UTC. Incluye en **web y callbacks** las tarifas de Opus contratado en Vertex: `NEXO_OPUS_INPUT_MICROS_PER_TOKEN` y `NEXO_OPUS_OUTPUT_MICROS_PER_TOKEN` (numéricamente iguales a USD por millón de tokens para tarifas enteras). Sin ambas tarifas, los encargos públicos no pueden hacer llamadas. Una llamada reserva su máximo estimado y liquida los tokens comunicados por Vertex; si Vertex no devuelve uso tras el envío, se conserva la reserva como estimación. No se cobra al usuario.

El exportador y el borrado de la beta usan las colecciones prefijadas de Nexo Agente y los objetos de las misiones en sus buckets de resultados y workspace. Antes de activar la web pública, comprueba que no utiliza buckets compartidos y concede a su cuenta de servicio `storage.objects.list/get/delete` en dichos buckets. Si hay una misión con concesión vigente, el borrado bloquea la cuenta y pide reintentar al expirar la concesión. Se conserva una marca irreversiblemente derivada del UID para impedir reanudar trabajo en segundo plano. El acceso público no usa el worker de sesiones compartido, la cuenta personal de Claude ni guarda secretos de conectores.

Si se instala el navegador aislado, configura en la web el mismo `NEXO_BROWSER_BUCKET` y `NEXO_BROWSER_KMS_RING` del broker. La exportación no lee el perfil cifrado. El borrado elimina las generaciones del perfil y las capturas del UID en GCS y programa la destrucción de sus versiones KMS. La SA web necesita `storage.objects.list` y `storage.objects.delete` en el bucket dedicado, y `cloudkms.cryptoKeyVersions.list` y `cloudkms.cryptoKeyVersions.destroy` en las claves de perfil de ese llavero. No necesita descifrar ni leer los perfiles.

## Llavero de credenciales (F2-09)

Para habilitarlo en `nexo-agente`, configura `NEXO_CREDENTIAL_KMS_RING` en la web y en callbacks con un llavero KMS dedicado del mismo proyecto. Solo la identidad de la web necesita crear, cifrar y descifrar claves en ese llavero (`cloudkms.cryptoKeys.create`, `cloudkms.cryptoKeyVersions.useToEncrypt` y `cloudkms.cryptoKeyVersions.useToDecrypt`). No lo concedas al Runner ni al navegador. La web guarda sobres cifrados en `agente_nexo_user_credentials_v1`, en la base Firestore configurada para el agente. La exportación no entrega valores del llavero; el borrado de cuenta elimina su documento.

Actualiza el broker y la imagen fijada del navegador antes de activar la variable. El formulario seguro admite un campo de contraseña en un POST HTML estándar al mismo origen HTTPS. La aprobación de la tarjeta autoriza un envío: el navegador no ejecuta JavaScript con los valores, no renderiza la respuesta ni sigue su redirección, y conserva las cookies recibidas en el perfil cifrado. Para formularios no compatibles, inicio de sesión en varios pasos, MFA o CAPTCHA, usa la toma de control privada.

## Acceso local

Los callbacks de Scheduler, Cloud Tasks y Pub/Sub y los webhooks firmados viven en `nexo-callbacks`, con Cloud Run IAM y sin IAP. La web y la gestión de reglas permanecen en `nexo-api`. Si el smoke se ejecuta durante la migración antes de activar IAP, pasa también `NEXO_CALLBACK_URL` y `CALLBACK_ID_TOKEN` (audiencia igual a la URL de callbacks).

Sigue el [arranque local](../../README.md#arranque-local). Ejecuta `npm run check` y `NEXO_STORE=memory NEXO_MODEL=scripted npm test` en este directorio. En local, un `POST /internal/tick` procesa misiones cuando no hay Scheduler.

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

Gemini 2.5 Flash genera el plan JSON y ejecuta herramientas textuales acotadas; Nexo valida dependencias y herramientas antes de ejecutarlas. Una receta YAML incluida, `review-brief` (parámetro `topic`), permite comprobar el replanteo y la aprobación de principio a fin. El historial de versiones y los resultados se confirman en Firestore (`NEXO_FIRESTORE_DATABASE`, predeterminada a `nexo`) con transacciones; `NEXO_COLLECTION_PREFIX` permite aislar las colecciones sin cambiar sus nombres predeterminados. Un job autenticado de Cloud Scheduler revisa la cola cada minuto; los leases vencidos se recuperan después de un reinicio, sin volver a ejecutar pasos ya confirmados. Una llamada al modelo que no llegó a confirmarse puede repetirse.

## Automatizaciones en el despliegue anterior (nexo-api)

Una regla de fase 2 define `title`, `trigger` y `action`. El disparador es `schedule` con `everyMinutes`, `monitor` con intervalo, URL HTTPS y condición, o `webhook`. La acción es `mission` con `goal`, o `notice` con `text` y `email` opcional. Los intervalos van de 1 a 10.080 minutos; tras una interrupción se dispara una vez y no se recupera cada turno omitido. Un monitor JSON compara un valor escalar en una ruta con puntos, y HTML busca una subcadena literal (no ejecuta JS). El disparo ocurre al pasar a verdadero; un error de consulta no vuelve a armar el monitor. No se entrega al modelo el contenido de la URL o del webhook.

El webhook requiere un token de invocador de Cloud Run y estos encabezados: `Content-Type: application/json`, `X-Nexo-Timestamp` (segundos Unix, tolerancia ±5 min), `X-Nexo-Event` (ID estable de 1–96 caracteres alfanuméricos, guión o guión bajo) y `X-Nexo-Signature` (`sha256=<hex>`). Firma con HMAC-SHA256 usando el secreto mostrado al crear la regla como cadena UTF-8, sobre `timestamp + "." + eventId + "." + cuerpo JSON exacto`. Reutiliza el ID para reintentos. El cuerpo se limita a 16 KiB y no se conserva. Solo da acceso a identidades de confianza: Cloud Run protege todas las rutas por igual.

El envío de correos queda sujeto a aprobación incluso con credenciales configuradas; la configuración del remitente está en [la guía de infra](../../infra/README.md).

Tras desplegar la fase 2, ejecuta `node services/api/smoke-proactivity.mjs` desde la raíz con `NEXO_RUN_URL` y un `ID_TOKEN` para un invocador autorizado en el entorno local. El script crea tres reglas temporales, verifica la agenda y las misiones creadas, y pausa las reglas al terminar. No envía correo.

**Límites:** espacio de un único titular, sin compras ni publicación pública. Los monitores aceptan HTTPS público IPv4, sin redirecciones, autenticación, ni acceso a redes internas. Los intervalos frecuentes, el chat y las misiones consumen Cloud Run, Firestore y el modelo elegido. La API web y los callbacks mantienen una instancia mínima.

## Rutinas F2-05

Inicio muestra **Recordatorios** con el último resultado completado por rutina periódica (`schedule`, `interval` o `cron`), independientemente del envío por email o push. La agenda añade `reminders` sin limitarse a sus 40 entradas de historial: conserva el aviso anterior durante la siguiente ejecución, ignora solapes y fallos, y mantiene todos los chats. Antes de desplegar esta versión en Firestore debe estar listo el índice `agente_routine_reminders` de `infra/terraform/reminder-index.tf`.

- `POST /v1/routines` acepta `{text}` (devuelve la misión donde se aprueba el horario propuesto) o los campos `title`, `instruction`, `timezone` y `trigger` para la creación explícita. Ejemplo: `{"title":"Presupuesto","instruction":"Revisa el presupuesto","timezone":"Europe/Madrid","trigger":{"kind":"cron","expression":"0 9 * * 1"}}`.
- `GET /v1/routines` devuelve `humanSchedule` en español y `nextRunAt` en milisegundos UTC. `PATCH /v1/routines/:id` acepta `{active}` o la definición completa; `DELETE`, `POST .../run` y `GET .../runs` permiten borrar, disparar y consultar actividad. Los endpoints antiguos siguen siendo compatibles: el motor interpreta `schedule` como intervalo y `monitor` como vigilancia.
- `watch` sondea una URL HTTPS pública cada 15 min salvo que se indique otro intervalo. La primera lectura fija la referencia; en lecturas posteriores el modelo compara los dos textos como datos no fiables. El aviso queda en la tarjeta y en el historial. El límite diario se reinicia a medianoche UTC; si hay una misión de esa rutina sin terminar, se registra el solape sin disparar otra.
- El webhook entrante `POST /hooks/:id` acepta JSON de hasta 16 KiB. Conserva la firma existente: `sha256=` seguido del HMAC SHA-256 en hex de `<X-Nexo-Timestamp>.<X-Nexo-Event>.<cuerpo bruto>`, con timestamp UNIX en segundos. La clave derivada se obtiene al crear el webhook o con `POST /v1/routines/:id/webhook-key` con `{}`. El cuerpo se entrega a la misión como datos no fiables; no envíes credenciales ni secretos en él.
- El adaptador de eventos de Gmail o Calendar debe verificar la notificación del proveedor y aplicar el filtro de la rutina antes de enviar `{userId, ruleId, source, eventId, data}` a `POST /internal/routines/connector-event` en callbacks con Cloud Run IAM. El receptor verifica la conexión activa, la titularidad y el origen y encola una entrega deduplicada por rutina y revisión. La suscripción a Gmail Pub/Sub y el alta de canales Calendar no forman parte del receptor. No hay una ruta pública para inyectar eventos de conectores.
- Configura `NEXO_OAUTH_STATE_SECRET` desde `nexo-agente-oauth-state` (la variable anterior, `NEXO_CONNECTOR_STATE_SECRET`, sigue admitida). Los callbacks OAuth requieren la URL web de `nexo-agente`, no la URL IAM de callbacks. El estado pendiente de OAuth sigue siendo local a la instancia hasta acabar el intercambio.

En **nexo-agente**, configura `NEXO_TASK_QUEUE` con la cola existente `nexo-agente-automations`, `NEXO_SERVICE_URL` con la URL autenticada de callbacks y `NEXO_TASK_INVOKER` con su identidad OIDC. Para firmar webhooks nuevos, inyecta `NEXO_ROUTINE_WEBHOOK_SECRET` desde el secreto `nexo-agente-routine-webhook` de Secret Manager; no se guardan claves nuevas en Firestore. Conserva la versión del secreto entre despliegues para no invalidar las firmas existentes. Programa un job OIDC `*/15 * * * *` a `POST /internal/routines/sweep`, que repara rutinas y misiones vencidas. Tras verificarlo en callbacks se pueden retirar los dos jobs por minuto **del agente**; las rutas antiguas se mantienen durante la transición. La programación ordinaria usa `POST /internal/routines/fire` con Cloud Tasks. Las fechas fuera del horizonte de programación inmediata se incorporan cuando el barrido se aproxima a su vencimiento.

## Smoke del entregable privado

Entra en la URL de `nexo-api` con la cuenta del titular (IAP); no hace falta conectar Claude. Crea dos misiones con Gemini, por ejemplo una guía de reciclaje y un calendario de mantenimiento, y espera a que finalicen. En **Lienzo y entregables**, genera dos versiones de una misión: ambas deben indicar que Chromium verificó la página. Abre la vista y descarga el HTML para comprobar que usan la misma versión. Activa v2 mediante la aprobación privada y verifica el enlace activo. Selecciona v1, solicita una nueva aprobación y resuélvela; el enlace activo debe volver a v1 y v2 debe seguir disponible en el selector.

El operador recibe únicamente HTML ya escapado por la API, en una sesión efímera sin salida de red. Firestore conserva revisión, huellas de contenido y HTML, fecha de verificación, destino privado y fecha de resolución. La descarga prepara un archivo autónomo, no publica nada.

`node services/api/smoke-canvas.mjs` prueba el flujo de generación y rollback sin pasar por IAP. Requiere ADC autorizadas para Vertex y la base Firestore `nexo`, y Chromium disponible para Playwright con su sandbox activo. Usa una misión ficticia y la elimina al terminar. La opción `--gcs` añade una prueba del adaptador con objetos temporales en el bucket privado.

### Publicar en el bucket privado (desactivado por defecto)

No hay una ruta HTTP de publicación. Un operador autorizado para Firestore y el bucket puede activar el comando **solo tras la aprobación del titular**: `NEXO_ENABLE_SITE_RELEASE=true node services/api/site-release-cli.ts MISION VERSION nexo-sites-mov-dev19 SHA256_HTML GENERACION_ACTIVA`. La versión debe estar verificada y aprobada en el Lienzo. Confirma por separado el destino y el SHA-256 del HTML (campo `htmlDigest` de la revisión). Usa generación `0` solo si no existe `sites/MISION/active.json`; para actualizar o volver a una versión anterior usa la generación actual de ese objeto. Cada revisión HTML es inmutable por digest; el manifiesto activo cambia solo si la generación coincide. Si GCS no confirma la operación, lee el manifiesto antes de reintentar. Cloud Run no ejecuta el comando ni tiene permisos de escritura en ese bucket por este cambio. No hay acceso público.
