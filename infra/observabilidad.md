# Contrato de observabilidad F5 · §13

La API debe escribir un objeto JSON por línea en stdout **después** de persistir el evento. Cada entrada lleva `event`, `missionId`, `uid` (identificador opaco, nunca correo) y `seq` (entero no negativo del evento persistido). El escritor canónico debe evitar duplicados al reintentar; las métricas cuentan entradas, no IDs únicos. No se promueven `missionId`, `uid` ni `seq` a etiquetas de métrica. No incluir metas, mensajes, credenciales ni capturas en los logs.

| Evento | Campos adicionales | Señal |
|---|---|---|
| `mission.state_changed` | `state`: `queued`, `running`, `waiting_user`, `paused`, `completed`, `failed` o `cancelled` | Entradas a cada estado, no inventario de misiones vivas. |
| `mission.completed` / `mission.failed` | `durationMs` desde creación hasta resultado; `retryCount` acumulado | Duración p95, proporción de fallos y proporción con algún reintento. Las cancelaciones no entran en las proporciones. |
| `usage.updated` | `costDeltaUsd` numérico e incremental del turno, no el acumulado | Coste estimado móvil de 24 h y alerta según el límite del entorno. |
| `mission.first_response` | `firstResponseMs` desde creación hasta primera respuesta entregada | Tiempo hasta primera respuesta p95, una sola vez por misión. |
| `attention.resolved` | `waitMs` desde apertura hasta resolución del ítem | Espera en atención p95. |
| `runner.heartbeat_stale` | Emitir una vez por episodio cuando el vigilante confirme un latido vencido en una misión activa | Alerta de latido sin falsos incidentes cuando no hay misiones. Puede originarse en Cloud Run o en el namespace del runner. |

Propaga el contexto de trazas de Cloud Trace entre web, callbacks, cola y runner. En las entradas correlacionadas, incluye `logging.googleapis.com/trace` con el nombre completo de la traza y `logging.googleapis.com/spanId` cuando haya un span. Los identificadores por sí solos no crean trazas.

El runtime emite las señales desde el commit de Firestore del prefijo `agente_`. La recuperación de una concesión vencida emite un solo evento de latido vencido; el sandbox escribe sus latidos sin acceso a la red. Cloud Tasks propaga `traceparent` y callbacks escribe spans con `roles/cloudtrace.agent`. Las capturas JPEG del operador van al bucket privado en `NEXO_BROWSER_CAPTURE_BUCKET` con retención de 30 días y sin logs de contenido.

Configura `NEXO_VERTEX_RATES` con un mapa JSON de tarifas `{"modelo":{"input":…,"output":…}}`, en micro-USD por token, además de ambas tarifas Opus de la beta. El coste estimado solo incluye llamadas que reportan tokens con tarifa configurada (y las reservas públicas sin confirmación de uso); no mide la cuota de la suscripción personal. Un panel vacío no demuestra salud; la alerta de cola usa métricas nativas.
