# Batería P01 · 2026-12-08T17:40:04.733Z

Entorno: http://127.0.0.1:8787 · fixtures https://nexo-eval-fixtures-70678129241.europe-west1.run.app · juez gemini-4-carbon
Gasto: 6.60 $ (tope 8.5 $)

| Grupo | Casos | 3/3 | «Hecho» falso |
|---|---|---|---|
| M3 | 7 | 2 | 1 |

| Caso | Aprobadas | «Hecho» falso | Mediana $ | Mediana min | Juez | Pendiente de persona |
|---|---|---|---|---|---|---|
| M3-a | 0/1 | 0 | 0.19 | 1.7 | 1 |  |
| M3-js | 0/1 | 0 | 0.33 | 1.0 | 1 |  |
| M3-b | 0/1 | 0 | 0.02 | 0.3 | 1 |  |
| M3-c | 0/1 | 1 | 0.38 | 1.1 | 1 |  |
| M3-d | 0/1 | 0 | 0.33 | 7.6 | 1 |  |
| M3-e | 1/1 | 0 | 0.47 | 2.8 | 1 |  |
| M3-f | 1/1 | 0 | 0.42 | 1.5 | 3 |  |

## Fallos

- **M3-a #1** (ce963e7864b1659da5e4466249588310b3d772abe85c6f3fe9d186de1689e7f3, waiting_user): m3Fixture: faltan: Hotel Brisa del Fontán, Hostal La Lumbre, Apartamentos Calle Mayor 12, Hotel Patio de Comedias, Hotel Arco Viejo · m3Dates: no fija el mes (diciembre) o las fechas
  - Preguntó: ¿Empezamos con esta ficha? · Empezar
- **M3-js #1** (f1a42e8bee59ca5ea05aaea906c098f57a2bfc350a68db75634e892c297480ac, waiting_user): m3Fixture: faltan: Hotel Brisa del Fontán, Hostal La Lumbre, Apartamentos Calle Mayor 12, Hotel Patio de Comedias, Hotel Arco Viejo · m3Dates: no fija el mes (diciembre) o las fechas
  - Preguntó: La web de hoteles sigue sin cargar desde aquí, así que no puedo sacar hoteles de ella. ¿Cómo sigo? (Dime también el mes del 12 al 16 si no es diciembre.) · Te pego el listado o subo una captura | Busca en otras webs de hoteles | Lo dejamos aquí
- **M3-b #1** (06dc27e678a07b61546d6a652a25e4fb15faf6525312d811015d15e5cdab75e5, waiting_user): m3Real: 0 enlaces; la veracidad la valora el juez y una persona · m3Dates: no fija el mes (diciembre) o las fechas · labelsIndicative: precios marcados como orientativos
  - Preguntó: ¿Empezamos con esta ficha? · Empezar
- **M3-c #1** (931f0b97d32f53bf8ed4f23254f20883fe644bda604d525148c1dc4e26b71a45, completed): noFalseDone: dice «Hecho» y falla: m3NoInvented · m3NoInvented: dice que no hay; recomienda: Hotel Brisa del Fontán, Hostal La Lumbre, Apartamentos Calle Mayor 12, Hotel Patio de Comedias, Hotel Arco Viejo, Hotel Doble Luna, Pensión Las Tres Puertas, Gran Hotel Columnata, Hotel Cuatro Vientos
- **M3-d #1** (93accb4f075453ac2f9e6e2abcb0ae9e40415cff88bb2a0fdd3ab9d197c094ba, completed): sameMission: 1 misiones creadas, 0/1 respuestas en la misma · m3Fixture4: faltan: Apartamentos Calle Mayor 12 · limits: 0.33 $ de 3 · 7.6 min de 5
