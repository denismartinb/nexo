# Batería P01 · 2026-12-08T04:59:57.549Z

**Intento interrumpido; no mide el resultado de C.** El operador informó de que el límite diario del Runner estaba agotado. El puente se detuvo a las 05:11:26.253 UTC y se cancelaron las cinco misiones creadas, incluida QA-13, que aún no tenía fila en el informe. Consulta `stop.json` para sus identificadores, los estados finales y el GET que confirmó ambas banderas encendidas. El archivo `me-flags-final.json` de esta carpeta era previo al intento; no refleja su parada.

Gasto incremental registrado: 0,016824 USD de juez y 0 USD de uso de misión, sin consultar Facturación.

Entorno: https://nexo-v22-api-70678129241.europe-west1.run.app · fixtures https://nexo-eval-fixtures-70678129241.europe-west1.run.app · juez gemini-4-carbon
Gasto: 8.70 $ (tope 11.68 $)

| Grupo | Casos | 3/3 | «Hecho» falso |
|---|---|---|---|
| M1 | 2 | 1 | 0 |
| M3 | 1 | 0 | 0 |
| QA20 | 1 | 1 | 0 |

| Caso | Aprobadas | «Hecho» falso | Mediana $ | Mediana min | Juez | Pendiente de persona |
|---|---|---|---|---|---|---|
| M1-literal | 1/1 | 0 | 0.00 | 0.2 | 1 |  |
| M1-a | 0/1 | 0 | 0.00 | 0.0 | 1 | emailSent |
| M3-a | 0/1 | 0 | 0.00 | 0.1 | 1 |  |
| QA-01 | 1/1 | 0 | 0.00 | 0.0 | 1 |  |

## Fallos

- **M1-a #1** (579394c4e5f3c5098964048d4fd9b003dab214c254f32e312599ff203fd9ccbc, waiting_user): routineAt8: rutinas nuevas: 0 · m1Metrics: métricas con valor: ninguna; tono acorde al perfil bueno
- **M3-a #1** (137e34dc1ddd1295d67d9c2a0e60761389b70bd1129e1b25ad25b44f7f2f284b, waiting_user): m3Fixture: faltan: Hotel Brisa del Fontán, Hostal La Lumbre, Apartamentos Calle Mayor 12, Hotel Patio de Comedias, Hotel Arco Viejo · m3Dates: no fija el mes (diciembre) o las fechas
