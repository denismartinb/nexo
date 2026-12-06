# Cloud Tasks · cola atascada

**Disparo:** una cola de Nexo Agente conserva tareas pendientes durante 10 minutos y no se observa ningún intento con respuesta canónica `ok`. La consulta desplaza la ventana 4 minutos para absorber la latencia de ingestión.

1. Identifica la cola (`nexo-agente-missions` o `nexo-agente-automations`). Comprueba si las tareas están programadas para el futuro, si la cola está pausada o si los intentos fallan.
2. En Logs Explorer comprueba el entregador `nexo-agente-callbacks`, respuestas 401/403/429/5xx, y trazas por ID de tarea o misión. Verifica audiencia OIDC, invocador y límites antes de modificar la concurrencia.
3. Resuelve el fallo del consumidor o pausa temporalmente las nuevas entradas si la presión no baja. No purgues la cola: conserva su idempotencia y deja que procese pendientes.
4. Cierra cuando la profundidad vuelva a su rango normal y se complete una misión de control; registra tareas afectadas y mitigación.
