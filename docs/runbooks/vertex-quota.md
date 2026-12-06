# Cuota Anthropic en Vertex

**Disparo:** un registro `anthropic_vertex.model_call` de Nexo Agente con `VertexQuotaError`. Las notificaciones se limitan a una cada 15 minutos.

1. Confirma proyecto, modelo, ubicación y hora en los registros del servicio. Distingue HTTP 429 de permisos 403 y de errores de entrada 400.
2. Para Opus 5.5 comprueba el endpoint global configurado; no cambies región ni amplíes presupuesto sin aprobación. Revisa cuota y estado del proveedor. Evita reintentos manuales en bucle.
3. Si se repite, escala a quien gestione Vertex y comunica el bloqueo de las misiones afectadas. No uses credenciales personales como sustitución automática.
4. Cierra tras una misión de control aprobada y 30 minutos sin nuevos 429; anota modelo, ventana y recuperación.
