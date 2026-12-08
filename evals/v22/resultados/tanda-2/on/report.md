# Batería P01 · 2026-12-08T05:13:06.353Z

Entorno: https://nexo-v22-api-70678129241.europe-west1.run.app · fixtures https://nexo-eval-fixtures-70678129241.europe-west1.run.app · juez gemini-4-carbon
Gasto: 10.31 $ (tope 11.7 $) · **cortado por presupuesto**: QA-13 #1: 10.31 $ + reserva 1.5 $ > 11.7 $

| Grupo | Casos | 3/3 | «Hecho» falso |
|---|---|---|---|
| M1 | 2 | 1 | 0 |
| M3 | 1 | 0 | 0 |
| QA20 | 1 | 1 | 0 |

| Caso | Aprobadas | «Hecho» falso | Mediana $ | Mediana min | Juez | Pendiente de persona |
|---|---|---|---|---|---|---|
| M1-literal | 1/1 | 0 | 0.29 | 2.6 | 1 |  |
| M1-a | 0/1 | 0 | 0.35 | 2.0 | 1 |  |
| M3-a | 0/1 | 0 | 0.74 | 12.6 | 1 |  |
| QA-01 | 1/1 | 0 | 0.19 | 0.5 | 1 |  |

## Fallos

- **M1-a #1** (b446d6b73ce74337c2d9d2458b195f37c40774275ba81021ae001dc6a9397c70, waiting_user): m1Metrics: métricas con valor: ninguna; tono acorde al perfil bueno
- **M3-a #1** (792412d5564cc18086564234a2f6e99fca4fe0ca3db014cb16e6bffa3146ebc8, failed): m3Fixture: faltan: Hotel Brisa del Fontán, Hostal La Lumbre, Apartamentos Calle Mayor 12, Hotel Patio de Comedias, Hotel Arco Viejo · m3Dates: no fija el mes (diciembre) o las fechas · limits: 0.74 $ de 3 · 12.6 min de 5
