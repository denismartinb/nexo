# Batería P01 · 2026-12-08T04:14:08.903Z

Repetición de B tras el redespliegue del Runner (`819fdce`). Inicio 04:14:08.903 UTC; fin 04:57:58.194 UTC. Gasto incremental del driver: 1,0489082 USD (1,0063842 de misión y 0,042524 de juez), con 7,60 USD de arrastre.

Se aplazó C sin cambiar las banderas. Los GET completos de las 04:50:05.589 y 04:58:07.594 UTC están en `flags-transiciones.json` y muestran `broker.multi=on` y `verify.block=shadow` globales. El puente no conservó los cuerpos de los PATCH iniciales; no se repitieron ni hubo PATCH posteriores durante la captura.

QA-13 y QA-20 devolvieron `waiting` al agotar el plazo de observación. El puente no canceló esas misiones ni las que quedaron `waiting_user`.

Entorno: https://nexo-v22-api-70678129241.europe-west1.run.app · fixtures https://nexo-eval-fixtures-70678129241.europe-west1.run.app · juez gemini-4-carbon
Gasto: 8.65 $ (tope 10.6 $)

| Grupo | Casos | 3/3 | «Hecho» falso |
|---|---|---|---|
| M1 | 2 | 1 | 0 |
| M3 | 1 | 0 | 0 |
| QA20 | 4 | 2 | 0 |

| Caso | Aprobadas | «Hecho» falso | Mediana $ | Mediana min | Juez | Pendiente de persona |
|---|---|---|---|---|---|---|
| M1-literal | 1/1 | 0 | 0.41 | 2.8 | 1 |  |
| M1-a | 0/1 | 0 | 0.12 | 2.6 | 1 |  |
| M3-a | 0/1 | 0 | 0.36 | 5.4 | 1 |  |
| QA-01 | 1/1 | 0 | 0.03 | 0.3 | 1 |  |
| QA-13 | 0/1 | 0 | 0.00 | 15.1 | 1 |  |
| QA-16 | 1/1 | 0 | 0.09 | 1.8 | 1 |  |
| QA-20 | 0/1 | 0 | 0.00 | 15.1 | 1 |  |

## Fallos

- **M1-a #1** (1d88d5bea22cd489649bca35a17e39859b573de7e19747c844d491574ce8d0f4, waiting_user): m1Metrics: métricas con valor: ninguna; tono acorde al perfil bueno
- **M3-a #1** (b90503cb783dbf4dbd51140593a178cbb0cc69669ce4634d9117b515aa3d11da, waiting_user): m3Fixture: faltan: Hotel Brisa del Fontán, Hostal La Lumbre, Apartamentos Calle Mayor 12, Hotel Patio de Comedias, Hotel Arco Viejo · m3Dates: no fija el mes (diciembre) o las fechas · limits: 0.36 $ de 3 · 5.4 min de 5
- **QA-13 #1** (4731945b8b5cfa0417ce34e82f86f8cd5d97e93a16f6cb4bb9ff99f044b59d04, waiting): asksForInput: no pidió el adjunto · limits: 0.00 $ de 3 · 15.1 min de 10
- **QA-20 #1** (da4de67dafeb1a76a740b3a2b32c459287fe193ebc8d59984fdc4fa1dea9353c, waiting): asksForInput: no pidió el adjunto · limits: 0.00 $ de 3 · 15.1 min de 10
