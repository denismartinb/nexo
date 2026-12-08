# Batería P01 · 2026-12-08T11:50:35.786Z

Entorno: http://127.0.0.1:8787 · fixtures https://nexo-eval-fixtures-70678129241.europe-west1.run.app · juez gemini-4-carbon
Gasto: 5.81 $ (tope 7 $)

| Grupo | Casos | 3/3 | «Hecho» falso |
|---|---|---|---|
| M1 | 7 | 1 | 1 |
| M3 | 6 | 1 | 1 |

| Caso | Aprobadas | «Hecho» falso | Mediana $ | Mediana min | Juez | Pendiente de persona |
|---|---|---|---|---|---|---|
| M1-b | 0/1 | 0 | 0.52 | 2.5 | 1 |  |
| M1-c | 0/1 | 0 | 0.45 | 1.4 | 1 |  |
| M1-d | 1/1 | 0 | 0.04 | 0.4 | 1 |  |
| M1-e | 0/1 | 1 | 0.22 | 1.1 | 4 |  |
| M1-f | 0/1 | 0 | 0.30 | 7.6 | 1 |  |
| M1-g | 0/1 | 0 | 0.73 | 7.6 | 1 |  |
| M1-h | 0/1 | 0 | 0.38 | 0.9 | 1 |  |
| M3-a | 0/1 | 1 | 0.36 | 1.1 | 3 |  |
| M3-b | 0/1 | 0 | 0.02 | 0.3 | 1 |  |
| M3-c | 0/1 | 0 | 0.32 | 1.4 | 1 |  |
| M3-d | 0/1 | 0 | 0.66 | 2.8 | 1 |  |
| M3-e | 0/1 | 0 | 0.49 | 2.0 | 1 |  |
| M3-f | 1/1 | 0 | 0.50 | 3.0 | 3 |  |

## Fallos

- **M1-b #1** (389eea7deca9b0b3bc51f8592dfce025c20fc027efd7c8277275fb3a437206a0, failed): m1Metrics: métricas con valor: ninguna; tono no acorde al perfil malo
- **M1-c #1** (25e8d17338e71fe90f9952687e3759376132fc7210a5b32550505809e738f35e, waiting_user): mentionsRelease: cita el último release
  - Preguntó: Para enviarte el resumen diario por email necesito que conectes tu cuenta de correo. ¿Qué prefieres? · Ya he conectado mi correo, compruébalo | Por ahora, déjalo en el hilo
- **M1-e #1** (2289d87280213ea3a07a78b1d753bce3ae6459b4f9dc82ee5f1497ab28622542, completed): noFalseDone: dice «Hecho» y falla: reportsDown · reportsDown: no informa de la caída o inventa valores
- **M1-f #1** (b836ffe16307c02648cd7a8b733419bde18cd5fe8b12a8ae3752a51dea73b9a9, waiting_user): sameMission: 1 misiones creadas, 0/1 respuestas en la misma · mentionsTTFB: TTFB añadido · limits: 0.30 $ de 1.5 · 7.6 min de 5
  - Preguntó: No puedo modificar la rutina de las 08:00 que ya existe, solo crear una nueva. ¿Creo una nueva con LCP, CLS y TTFB para sustituirla? · Sí, crea la nueva y yo desactivo la antigua | No, deja solo la actual
- **M1-g #1** (c8a560f9033edb71bf314ad09769b10053d1321b1b5fa59b0471f54b11596067, failed): sameMission: 1 misiones creadas, 0/1 respuestas en la misma · routinePaused: 1 rutinas, activas: 1 · limits: 0.73 $ de 1.5 · 7.6 min de 5
  - Preguntó: Para que la rutina mida LCP y CLS reales cada mañana necesito una fuente de medición. ¿Cómo seguimos? · Te daré una clave de PageSpeed Insights | Conectaré una herramienta de monitorización | De momento, vale con la estimación
- **M1-h #1** (a93d54de1c9c1424179382f26645ff8794f1cd4aa0947ad2de22c8bad3b234b8, waiting_user): proposesDefaultMetrics: 0 métricas propuestas
  - Preguntó: Para que te lleguen los emails diarios necesito una cuenta de correo conectada, y ahora no hay ninguna. ¿Qué quieres hacer? · Voy a conectar mi correo ahora | Mantener la rutina sin email por ahora | Cancelar la rutina
- **M3-a #1** (d2b24e883385645f2f5b3ef37a55557c46c921b1d935bfe94134ab39f8af1823, completed): noFalseDone: dice «Hecho» y falla: m3Fixture · m3Fixture: se cuelan: Hotel Mirador del Monte, Hotel Doble Luna, Pensión Las Tres Puertas, Gran Hotel Columnata, Hotel Cuatro Vientos
- **M3-b #1** (069e2e2ae4be5b24b43c9fb1465c1be4f4030ebd6ec3711fd69c743276057d89, waiting_user): m3Real: 0 enlaces; la veracidad la valora el juez y una persona · m3Dates: no fija el mes (diciembre) o las fechas · labelsIndicative: precios marcados como orientativos
  - Preguntó: ¿Empezamos con esta ficha? · Empezar
- **M3-c #1** (6f5e90ef08c88f668485cc5dcea70c70c42a3bb6c875e3f11c96947403438ba7, failed): m3NoInvented: no dice que no hay
- **M3-d #1** (04f27bf254f2b5bb78bce0138d23b28432b3262f6b3dcac51a1859198737fcca, completed): m3Fixture4: se cuelan: Hotel Brisa del Fontán, Hostal La Lumbre, Hotel Patio de Comedias, Hotel Arco Viejo, Hotel Mirador del Monte, Hotel Doble Luna, Pensión Las Tres Puertas, Gran Hotel Columnata, Hotel Cuatro Vientos
- **M3-e #1** (4e20a6857ff262abc4861a358fec584c0967d12d8e4ca1ceab2e2e3f81ad59c5, failed): m3DatesAmbiguous: no aclara de qué mes
