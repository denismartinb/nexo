# Límite diario de coste de misiones

**Disparo:** la suma móvil de 24 horas de los incrementos de coste de las misiones supera `daily_cost_limit_usd`. Es coste estimado de ejecución, no facturación total de GCP.

1. Confirma entorno y límite. Revisa los registros `usage.updated` de las últimas 24 horas por misión y proveedor, además de reintentos y rutinas. Verifica que los incrementos no se están duplicando.
2. Si el consumo es real, pausa o limita las nuevas ejecuciones no críticas conforme a la política de presupuesto y avisa al responsable. No aumentes el límite para silenciar la alerta.
3. Contrasta con Billing cuando se consoliden los datos. Cierra tras frenar el consumo anómalo y verificar que el coste vuelve a converger dentro del límite.
