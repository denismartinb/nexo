# Runner sin latido

**Disparo:** el vigilante detecta que una misión activa superó su umbral de latido y registra `runner.heartbeat_stale`. La falta de pods en reposo no abre incidentes.

1. Localiza la misión por `missionId`; confirma que sigue en ejecución y verifica `heartbeatAt`, último `seq` persistido y estado del pod o lease. No copies el contenido de la misión.
2. Comprueba desconexiones, límites de recursos y reinicios del pod. Si el vigilante ya inició un reemplazo, evita reencolar manualmente; podría duplicar acciones.
3. Reanuda desde el último turno persistido según la política del runner. Tras tres relanzamientos consecutivos sin progreso, escala la misión a atención como bloqueo.
4. Cierra cuando vuelva a avanzar o quede explícitamente bloqueada y notificada. Registra la causa y el tiempo de recuperación.
