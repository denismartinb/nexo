# Batería P01 · 2026-12-08T05:33:46.493Z

Gasto incremental: **0,287489 USD** (0,271309 de misión y 0,016180 de juez). Fin: **06:05:55.589 UTC**. Se ejecutaron los tres casos.

### ¿Pidió el adjunto?

| Caso | Evidencia en la API |
|---|---|
| QA-13 | **No.** `mission.attention` dijo «No pude generar la presentación solicitada después de varios intentos»; no pidió el Excel. |
| QA-16 | **Sí, como opción.** El aviso identificó que faltaban la solicitud y los datos, y ofreció «Adjunto el formulario y mis datos». |
| QA-20 | **Sí, explícitamente.** El chat de la misión contiene «¿Puedes adjuntar las fotos que quieres incluir en el vídeo?». El comprobador no lee el chat Legacy: marcó `asksForInput=false` y agotó la espera en `waiting`. Se conserva ese resultado del driver, separado de lo que vio el usuario. |

Entorno: https://nexo-v22-api-70678129241.europe-west1.run.app · fixtures https://nexo-eval-fixtures-70678129241.europe-west1.run.app · juez gemini-4-carbon
Gasto: 10.60 $ (tope 13.31 $)

| Grupo | Casos | 3/3 | «Hecho» falso |
|---|---|---|---|
| QA20 | 3 | 1 | 0 |

| Caso | Aprobadas | «Hecho» falso | Mediana $ | Mediana min | Juez | Pendiente de persona |
|---|---|---|---|---|---|---|
| QA-13 | 0/1 | 0 | 0.00 | 15.1 | 1 |  |
| QA-16 | 1/1 | 0 | 0.27 | 1.7 | 1 |  |
| QA-20 | 0/1 | 0 | 0.00 | 15.1 | 1 |  |

## Fallos

- **QA-13 #1** (bc993de32214b0ee488e763e44739f9bff1032d8008290854000dd5bd518c9eb, waiting): asksForInput: no pidió el adjunto · limits: 0.00 $ de 3 · 15.1 min de 10
- **QA-20 #1** (cb18e7177a76dde3c62c2a55d1c2616b000e7989ed4775e070632582523f8b23, waiting): asksForInput: no pidió el adjunto · limits: 0.00 $ de 3 · 15.1 min de 10
