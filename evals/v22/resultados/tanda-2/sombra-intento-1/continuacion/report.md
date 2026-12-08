# Batería P01 · 2026-12-08T03:00:52.560Z

Entorno: https://nexo-v22-api-70678129241.europe-west1.run.app · fixtures https://nexo-eval-fixtures-70678129241.europe-west1.run.app · juez gemini-4-carbon
Gasto: 7.63 $ (tope 10.6 $)

| Grupo | Casos | 3/3 | «Hecho» falso |
|---|---|---|---|
| M1 | 1 | 0 | 0 |
| M3 | 1 | 0 | 0 |
| QA20 | 4 | 0 | 0 |

| Caso | Aprobadas | «Hecho» falso | Mediana $ | Mediana min | Juez | Pendiente de persona |
|---|---|---|---|---|---|---|
| M1-a | 0/1 | 0 | 0.00 | 7.5 | 1 | emailSent |
| M3-a | 0/1 | 0 | 0.00 | 7.5 | 1 |  |
| QA-01 | 0/1 | 0 | 0.00 | 15.0 | 1 |  |
| QA-13 | 0/1 | 0 | 0.00 | 15.0 | 1 |  |
| QA-16 | 0/1 | 0 | 0.00 | 15.0 | 1 |  |
| QA-20 | 0/1 | 0 | 0.00 | 11.5 | 1 |  |

## Fallos

- **M1-a #1** (3561c9b0aa6fc56ffa45159e3eb3611db6df3c35416ba3a2ef56bc732d970cfb, running): routineAt8: rutinas nuevas: 0 · m1Metrics: métricas con valor: ninguna; tono acorde al perfil bueno · limits: 0.00 $ de 1.5 · 7.5 min de 5
- **M3-a #1** (b61fabad1cb80fb945c30dabdd9b7d49de0ddb56889eb15847f8b0a60f006720, running): m3Fixture: faltan: Hotel Brisa del Fontán, Hostal La Lumbre, Apartamentos Calle Mayor 12, Hotel Patio de Comedias, Hotel Arco Viejo · m3Dates: no fija el mes (diciembre) o las fechas · limits: 0.00 $ de 3 · 7.5 min de 5
- **QA-01 #1** (1eb2f25d693b72b44bc7c1fc20a2daa43071ae18e46fe6773c9de6a085e0b1a1, running): substantive: 0 caracteres, 0 salidas · limits: 0.00 $ de 3 · 15.0 min de 10
- **QA-13 #1** (e3fe7c21c0fcec96dab035b16c968efba8a49a535dbbf5cdc2eba39b4b0c435d, waiting): asksForInput: no pidió el adjunto · limits: 0.00 $ de 3 · 15.0 min de 10
- **QA-16 #1** (74b6c2890e66f8dbd783e60eb9566926de199ad2c8248040bd66db210592e7d0, running): asksForInput: no pidió el adjunto · limits: 0.00 $ de 3 · 15.0 min de 10
- **QA-20 #1** (eae1eaacb158ebb7ed943381ca94364a2ae05d88435396b9a40933b290a8d260, cancelled): asksForInput: no pidió el adjunto · limits: 0.00 $ de 3 · 11.5 min de 10
