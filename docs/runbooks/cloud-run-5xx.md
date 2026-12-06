# Cloud Run · respuestas 5xx

**Disparo:** más de 10 respuestas 5xx por minuto en una serie de Nexo Agente durante 5 minutos.

1. Abre el incidente y confirma proyecto, entorno, servicio y revisión. Revisa el gráfico de latencia y los registros de esa revisión con el ID de traza o misión; no copies contenido de la misión.
2. Si coincide con una revisión nueva en producción, devuelve el tráfico a la última revisión sana **solo** en `nexo-agente` o `nexo-agente-callbacks`, según cuál esté afectado. Comprueba ambos servicios y evita promover otra revisión mientras dure el incidente.
3. Si no coincide con un despliegue, comprueba cuota Vertex, permisos IAP/IAM, Scheduler y Cloud Tasks antes de reiniciar o cambiar configuración. Escala a plataforma si persiste.
4. Cierra tras 10 minutos sin recurrencia; registra revisión, causa, mitigación y enlace al incidente.
