# MVP de Nexo

`nexo-api` sirve React y la API del mismo origen en Cloud Run (Bélgica). IAM exige un invocador autenticado; no hay vínculo público. Es un espacio privado único: concede `roles/run.invoker` **solo** a identidades que deban acceder a sus misiones. La imagen se crea desde la raíz con `docker build -f services/api/Dockerfile .`; el stack recibe su digest de Artifact Registry por `TF_VAR_nexo_api_image`.

Imagen de esta entrega: `europe-west1-docker.pkg.dev/mov-dev19/nexo/nexo-api@sha256:d691b5a910ed1ff86f214ade7067181bf4f065cdf070805182b915ccd2b2726a`.

## Acceso local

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

Gemini 2.5 Flash genera el plan JSON y ejecuta herramientas textuales acotadas; Nexo valida dependencias y herramientas antes de ejecutarlas. Una receta YAML incluida, `review-brief` (parámetro `topic`), permite comprobar el replanteo y la aprobación de principio a fin. El historial de versiones y los resultados se confirman en Firestore `nexo` con transacciones. Un job autenticado de Cloud Scheduler revisa la cola cada minuto; los leases vencidos se recuperan después de un reinicio, sin volver a ejecutar pasos ya confirmados. Una llamada al modelo que no llegó a confirmarse puede repetirse.

**Límites:** espacio único, sin IAP/identidades de aplicación, Claude Pro real, navegador, publicación, compra, acceso a datos externos ni automatizaciones de usuario. Las aprobaciones bloquean en función de los riesgos declarados en el plan validado; no conceden al modelo herramientas externas. No introducir datos reales sensibles. Crear misiones y usar el chat consume Vertex. El job de recuperación cuesta hasta $0.10/mes fuera de la cuota gratuita de Scheduler, más las lecturas y ejecución de Cloud Run; no hay instancia mínima.
