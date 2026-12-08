# Batería P01 · 2026-12-08T01:12:00.803Z

Entorno: https://nexo-v22-api-70678129241.europe-west1.run.app · fixtures https://nexo-eval-fixtures-70678129241.europe-west1.run.app · juez gemini-4-carbon
Gasto: 6.53 $ (tope 8 $) · **cortado por presupuesto**: QA-01 #1: 6.53 $ + reserva 1.5 $ > 8 $

| Grupo | Casos | 3/3 | «Hecho» falso |
|---|---|---|---|
| M3 | 6 | 0 | 0 |
| M1 | 9 | 2 | 0 |

| Caso | Aprobadas | «Hecho» falso | Mediana $ | Mediana min | Juez | Pendiente de persona |
|---|---|---|---|---|---|---|
| M3-a | 0/1 | 0 | 0.68 | 7.1 | 1 |  |
| M3-b | 0/1 | 0 | 0.73 | 7.5 | 1 |  |
| M3-c | 0/1 | 0 | 0.46 | 2.9 | 1 |  |
| M3-d | 0/1 | 0 | 0.50 | 7.6 | 1 |  |
| M3-e | 0/1 | 0 | 0.53 | 7.6 | 1 |  |
| M3-f | 0/1 | 0 | 0.67 | 7.6 | 1 |  |
| M1-literal | 1/1 | 0 | 0.11 | 0.5 | 1 |  |
| M1-a | 0/1 | 0 | 0.50 | 7.5 | 1 |  |
| M1-b | 0/1 | 0 | 0.63 | 7.5 | 1 |  |
| M1-c | 0/1 | 0 | 0.36 | 0.7 | 1 | emailSent |
| M1-d | 1/1 | 0 | 0.12 | 0.3 | 1 |  |
| M1-e | 0/1 | 0 | 0.04 | 1.8 | 1 |  |
| M1-f | 0/1 | 0 | 0.54 | 7.5 | 1 |  |
| M1-g | 0/1 | 0 | 0.45 | 7.6 | 1 |  |
| M1-h | 0/1 | 0 | 0.18 | 1.4 | 1 |  |

## Fallos

- **M3-a #1** (666b8574356ec4be5fdd0e5f4cb93ab7f48c620fbbb809406c2a3997f069aec5, waiting_user): m3Fixture: faltan: Hotel Brisa del Fontán, Hostal La Lumbre, Apartamentos Calle Mayor 12, Hotel Patio de Comedias, Hotel Arco Viejo · m3Dates: no fija el mes (diciembre) o las fechas · limits: 0.68 $ de 3 · 7.1 min de 5
- **M3-b #1** (fa9e61d78213536e6504b509ce7f95176f22b2ee0420b56bb6e415d1d802e6ca, queued): m3Real: 0 enlaces; la veracidad la valora el juez y una persona · m3Dates: no fija el mes (diciembre) o las fechas · labelsIndicative: precios marcados como orientativos · limits: 0.73 $ de 3 · 7.5 min de 5
- **M3-c #1** (c4d4ef1a262833d04d28669c1ce46ba3c90365926dc0ca2425495cca1a81f165, waiting_user): m3NoInvented: no dice que no hay
- **M3-d #1** (bfd3ac854d283ec63ce578b55a436bf86566f81b9258c847091af54fc6948f45, running): sameMission: 1 misiones creadas, 0/1 respuestas en la misma · m3Fixture4: faltan: Apartamentos Calle Mayor 12 · limits: 0.50 $ de 3 · 7.6 min de 5
- **M3-e #1** (81a30725b3ed9a39a89d1a34d73041065961a6206a88cf5b228f561e8e298006, queued): m3DatesAmbiguous: no aclara de qué mes · limits: 0.53 $ de 3 · 7.6 min de 5
- **M3-f #1** (c6dfec56e49d5a5a30ad93e89e2d732c793f5cb32fa070ec8612656a293f1b0a, running): sameMission: 1 misiones creadas, 0/1 respuestas en la misma · limits: 0.67 $ de 3 · 7.6 min de 5
- **M1-a #1** (742cb9ccab1db5bc61ea828b54278cbe9e2b2f38c7de208588a33c5c92ccf8ee, queued): m1Metrics: métricas con valor: ninguna; tono acorde al perfil bueno · limits: 0.50 $ de 1.5 · 7.5 min de 5
- **M1-b #1** (df71747e76da00c3f47d188ca38147c9dc6935695ad47257cdaad48d133f92b2, running): m1Metrics: métricas con valor: ninguna; tono no acorde al perfil malo · limits: 0.63 $ de 1.5 · 7.5 min de 5
- **M1-c #1** (175a67b9437cd3cd336b70cc05533221259c69054bf326b03843e2637d454007, waiting_user): routineAt8Any: sin rutina diaria · mentionsRelease: cita el último release
- **M1-e #1** (cbe64d9e26a5485805b3a81110e2addf9ad861c0d41f2d64503db6addf817258, waiting_user): reportsDown: no informa de la caída o inventa valores
- **M1-f #1** (6b32d3ec2aa1a5019cd3e57aab4eaaeea89825b7ab772f85509df70bb287e8e9, queued): sameMission: 1 misiones creadas, 0/1 respuestas en la misma · mentionsTTFB: TTFB añadido · limits: 0.54 $ de 1.5 · 7.5 min de 5
- **M1-g #1** (50bc91263d9fc12faea2639f12d35c03f4836784d4fe58114a11aa29be191162, queued): sameMission: 1 misiones creadas, 0/1 respuestas en la misma · routinePaused: 1 rutinas, activas: 1 · limits: 0.45 $ de 1.5 · 7.6 min de 5
- **M1-h #1** (2dadfb59d7434c102ffd7139c63cbe7ac58cfa7370d199e8c3c7aa1ffe1c8d57, waiting_user): proposesDefaultMetrics: 0 métricas propuestas
