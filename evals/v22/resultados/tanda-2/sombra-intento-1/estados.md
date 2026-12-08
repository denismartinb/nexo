# Intento 1 · estados de las misiones

El primer caso arrancó a las 02:49:25.871 UTC. La continuación arrancó a las 03:00:52.560 y terminó a las 04:13:09.402 UTC. No se lanzó C en este intento. El gasto registrado para las misiones fue 0 USD; la continuación registró 0,029072 USD de juez.

| Caso | Estado antes de la limpieza | Último evento previo a cancelar | Cancelación UTC | Motivo |
| --- | --- | --- | --- | --- |
| M1-literal | running | Ninguno | 02:56:57.725 | Limpieza del driver tras 7,5 min de espera |
| M1-a | running | Ninguno | 03:08:24.809 | Limpieza del driver tras 7,5 min de espera |
| M3-a | running | Ninguno | 03:16:00.874 | Limpieza del driver tras 7,5 min de espera |
| QA-01 | running | Ninguno | 03:31:07.873 | Limpieza del driver tras 15 min de espera |
| QA-13 | waiting | mission.attention (03:32:30.810) | 03:46:19.540 | Limpieza del driver tras 15 min de espera |
| QA-16 | running | Ninguno | 04:01:26.144 | Limpieza del driver tras 15 min de espera |
| QA-20 | Activa al solicitar la cancelación; el driver observó cancelled | chat.updated (04:01:39.286) | 04:13:03.141 | Cancelación explícita por IAP a petición del operador, antes del límite de 15 min |

En los siete casos, el último evento de la API fue `mission.cancelled`. Antes de `mission.attention`, QA-13 registró actividad y cambios de plan. La API no mostró eventos de error para estas misiones. Los logs de Cloud Logging los comprobó el operador por separado.

La limpieza del puente y el fallo al escribir el primer informe son distintos: el driver canceló M1-literal después de agotar la espera; después, el puente falló al resolver `budgetUsd`/`budget`. M1-literal no se cuenta como caso rojo del producto en este intento archivado.
