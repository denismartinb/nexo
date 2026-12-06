# Cloud Tasks · profundidad

**Disparo:** más de 25 tareas pendientes en una cola de Nexo Agente durante 10 minutos.

1. Identifica la cola (`nexo-agente-missions` o `nexo-agente-automations`) y distingue tasa de entrada alta de reintentos o cola pausada.
2. En Logs Explorer comprueba el entregador `nexo-agente-callbacks`, respuestas 401/403/429/5xx, y trazas por ID de tarea o misión. Verifica audiencia OIDC, invocador y límites antes de modificar la concurrencia.
3. Resuelve el fallo del consumidor o pausa temporalmente las nuevas entradas si la presión no baja. No purgues la cola: conserva su idempotencia y deja que procese pendientes.
4. Cierra cuando la profundidad vuelva a su rango normal y se complete una misión de control; registra tareas afectadas y mitigación.
