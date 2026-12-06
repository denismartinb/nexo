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

**Integración pendiente del runtime:** los filtros Terraform ya existen. La versión base no emite este contrato operativo de forma completa: los eventos de misión y latidos se guardan en la aplicación, y los logs de Vertex existentes solo contabilizan tokens de ciertas llamadas. No representan un coste incremental para todos los modelos. Hasta instrumentar el emisor y el vigilante, un panel vacío no indica un servicio sano; la alerta de cola sí usa métricas nativas, independientes del emisor. La persistencia de nuevas capturas en su bucket dedicado también requiere conectar el productor.
