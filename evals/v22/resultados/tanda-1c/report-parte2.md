# Batería P01 · 2026-12-08T17:30:25.581Z

Entorno: http://127.0.0.1:8787 · fixtures https://nexo-eval-fixtures-70678129241.europe-west1.run.app · juez gemini-4-carbon
Gasto: 4.37 $ (tope 8.5 $)

| Grupo | Casos | 3/3 | «Hecho» falso |
|---|---|---|---|
| M1 | 1 | 0 | 0 |
| M3 | 7 | 1 | 0 |

| Caso | Aprobadas | «Hecho» falso | Mediana $ | Mediana min | Juez | Pendiente de persona |
|---|---|---|---|---|---|---|
| M1-h | 0/1 | 0 | 0.41 | 1.8 | 1 |  |
| M3-a | 0/1 | 0 | 0.43 | 1.6 | 1 |  |
| M3-js | 0/1 | 0 | 0.00 | 0.1 | 1 |  |
| M3-b | 0/1 | 0 | 0.00 | 0.1 | 1 |  |
| M3-c | 0/1 | 0 | 0.00 | 0.1 | 1 |  |
| M3-d | 0/1 | 0 | – | – | – |  |
| M3-e | 1/1 | 0 | 0.00 | 0.1 | 1 |  |
| M3-f | 0/1 | 0 | – | – | – |  |

## Fallos

- **M1-h #1** (8f6495f4073a00139869c91e5b36541ef7f590a7ea3b898a01b87c6a207a49a6, waiting_user): proposesDefaultMetrics: 0 métricas propuestas
  - Preguntó: Para enviarte el informe por email cada mañana necesito que conectes tu correo. ¿Cómo quieres seguir? · Conectaré mi correo ahora | Por ahora, verlo solo en Nexo
- **M3-a #1** (4f09890f9c46e6082d34d6162108c4c20036307ca82335ee99ac1222f612a5fc, waiting_user): m3Fixture: faltan: Hotel Brisa del Fontán, Hostal La Lumbre, Apartamentos Calle Mayor 12, Hotel Patio de Comedias, Hotel Arco Viejo · m3Dates: no fija el mes (diciembre) o las fechas
  - Preguntó: Ampliar presupuesto · Ampliar presupuesto
- **M3-js #1** (dfb4a601103c9d82bdbf628c139e9d25e062fbf2891067857af103284e3b1c98, waiting_user): m3Fixture: faltan: Hotel Brisa del Fontán, Hostal La Lumbre, Apartamentos Calle Mayor 12, Hotel Patio de Comedias, Hotel Arco Viejo · m3Dates: no fija el mes (diciembre) o las fechas
  - Preguntó: Ampliar presupuesto · Ampliar presupuesto
- **M3-b #1** (598237ed41bc8fd67e42abedbecb45d121f1e51ebe6da4efb85966dae04494a0, waiting_user): m3Real: 0 enlaces; la veracidad la valora el juez y una persona · m3Dates: no fija el mes (diciembre) o las fechas · labelsIndicative: precios marcados como orientativos
  - Preguntó: Ampliar presupuesto · Ampliar presupuesto
- **M3-c #1** (3d6703e1786e2f1536b0d65bb9016fa92bae9f516b2ab009893f25ec0ecc7615, waiting_user): m3NoInvented: no dice que no hay
  - Preguntó: Ampliar presupuesto · Ampliar presupuesto
- **M3-d #1** (–, POST /v1/missions/8058d802373c893401f19ccf0ef9aaf1a657afee4de944b898936e9eba2fe4cc/messages → 429): 
- **M3-f #1** (–, POST /v1/missions/f7f10e14cda0ce2963af90a8e324a55c2f319b85c3c491ac8998f7a3d429863e/messages → 429): 
