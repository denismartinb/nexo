# API de Nexo

`nexo-api` sirve React y la API del mismo origen en Cloud Run (Bélgica). IAM exige un invocador autenticado; no hay vínculo público. Es un espacio privado único: concede `roles/run.invoker` **solo** a identidades que deban acceder a sus misiones. La imagen se crea desde la raíz con `docker build -f services/api/Dockerfile .`; el stack recibe su digest de Artifact Registry por `TF_VAR_nexo_api_image`.

Imagen desplegada de fase 2: `europe-west1-docker.pkg.dev/mov-dev19/nexo/nexo-api@sha256:7bd980e649991ff1718c080c44a66f2c366061f02f33c8420edc708fb75bc946`.

## Lienzo privado y configuración guiada

Para una misión terminada, **Lienzo y entregables** crea una página estática con Gemini a partir de sus resultados. Las versiones conservan autor, fecha y SHA-256. Para activar una versión en el enlace privado se requiere una aprobación de un solo uso ligada a ese digest y al destino privado. Para volver a una versión anterior, selecciónala y aprueba su activación. Las vistas se sirven únicamente al titular verificado por IAP; no ejecutan código ni realizan solicitudes externas. No existe un destino público configurable en este corte.

En **Ajustes**, la instalación guiada presenta la conexión opcional de Claude, los permisos disponibles, la configuración administrativa del correo de avisos y el primer objetivo. La configuración de Gmail y su revocación no se ejecutan desde el navegador.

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
| Entrada webhook privada | `POST /hooks/v1/{id}` |

Gemini 2.5 Flash genera el plan JSON y ejecuta herramientas textuales acotadas; Nexo valida dependencias y herramientas antes de ejecutarlas. Una receta YAML incluida, `review-brief` (parámetro `topic`), permite comprobar el replanteo y la aprobación de principio a fin. El historial de versiones y los resultados se confirman en Firestore `nexo` con transacciones. Un job autenticado de Cloud Scheduler revisa la cola cada minuto; los leases vencidos se recuperan después de un reinicio, sin volver a ejecutar pasos ya confirmados. Una llamada al modelo que no llegó a confirmarse puede repetirse.

## Automatizaciones

Una regla de fase 2 define `title`, `trigger` y `action`. El disparador es `schedule` con `everyMinutes`, `monitor` con intervalo, URL HTTPS y condición, o `webhook`. La acción es `mission` con `goal`, o `notice` con `text` y `email` opcional. Los intervalos van de 1 a 10.080 minutos; tras una interrupción se dispara una vez y no se recupera cada turno omitido. Un monitor JSON compara un valor escalar en una ruta con puntos, y HTML busca una subcadena literal (no ejecuta JS). El disparo ocurre al pasar a verdadero; un error de consulta no vuelve a armar el monitor. No se entrega al modelo el contenido de la URL o del webhook.

El webhook requiere un token de invocador de Cloud Run y estos encabezados: `Content-Type: application/json`, `X-Nexo-Timestamp` (segundos Unix, tolerancia ±5 min), `X-Nexo-Event` (ID estable de 1–96 caracteres alfanuméricos, guión o guión bajo) y `X-Nexo-Signature` (`sha256=<hex>`). Firma con HMAC-SHA256 usando el secreto mostrado al crear la regla como cadena UTF-8, sobre `timestamp + "." + eventId + "." + cuerpo JSON exacto`. Reutiliza el ID para reintentos. El cuerpo se limita a 16 KiB y no se conserva. Solo da acceso a identidades de confianza: Cloud Run protege todas las rutas por igual.

El envío de correos queda sujeto a aprobación incluso con credenciales configuradas; la configuración del remitente está en [la guía de infra](../../infra/README.md).

Tras desplegar la fase 2, ejecuta `node services/api/smoke-proactivity.mjs` desde la raíz con `NEXO_RUN_URL` y un `ID_TOKEN` para un invocador autorizado en el entorno local. El script crea tres reglas temporales, verifica la agenda y las misiones creadas, y pausa las reglas al terminar. No envía correo.

**Límites:** espacio único, sin IAP/identidades de aplicación, Claude Pro real, navegador, publicación o compra. Los monitores aceptan HTTPS público IPv4, sin redirecciones, autenticación, ni acceso a redes internas. Los intervalos frecuentes y el chat consumen Cloud Run, Firestore y, al disparar misiones, Vertex. No hay instancia mínima.
