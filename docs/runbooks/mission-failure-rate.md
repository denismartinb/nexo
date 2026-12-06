# Tasa de fallo de misiones superior al 10 %

**Disparo:** más del 10 % de las misiones que terminaron como completadas o fallidas durante la última hora acabaron fallidas; la condición debe mantenerse cinco minutos. Las cancelaciones no cuentan.

1. Revisa el total de la muestra y agrupa por revisión en Logs Explorer. Correlaciona los eventos y trazas por `missionId` y `seq`; distingue errores de modelo, cola, runner y dependencias.
2. Si empezó con una revisión nueva, coordina el retorno a la pareja conocida sana de `nexo-agente` y `nexo-agente-callbacks`. Confirma el tráfico de ambos. No cambies el servicio histórico.
3. Si hubo errores 429, comprueba cuota y estado del proveedor; no eleves límites ni repitas misiones automáticamente. Si el fallo es de cola o runner, sigue el runbook específico.
4. Comprueba una misión sintética, observa la recuperación en el panel y anota causa, revisión y mitigación.
