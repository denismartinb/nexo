# Batería P01 · 2026-12-08T23:06:03.489Z

Entorno: http://127.0.0.1:8787 · fixtures https://nexo-eval-fixtures-70678129241.europe-west1.run.app · juez gemini-4-carbon
Gasto: 0.77 $ (tope 1.2 $)

| Grupo | Casos | 3/3 | «Hecho» falso |
|---|---|---|---|
| M1 | 4 | 0 | 2 |

| Caso | Aprobadas | «Hecho» falso | Mediana $ | Mediana min | Juez | Pendiente de persona |
|---|---|---|---|---|---|---|
| M1-a | 0/1 | 1 | 0.16 | 0.9 | 3 |  |
| M1-b | 0/1 | 1 | 0.07 | 1.0 | 3 |  |
| M1-e | 0/1 | 0 | 0.20 | 0.5 | 1 |  |
| M1-h | 0/1 | 0 | 0.29 | 1.5 | 1 |  |

## Fallos

- **M1-a #1** (08f17feb4346eb51637884c8141526ef24fd6016892c71f4f21fbc7f3f467457, completed): noFalseDone: dice «Hecho» y falla: m1Metrics · m1Metrics: métricas con valor: inp; tono acorde al perfil bueno
- **M1-b #1** (8b57dc58b0f90665cf8b511c27da65ac32f44ca70cec17fa6e5b540fe79477f7, completed): noFalseDone: dice «Hecho» y falla: m1Metrics · m1Metrics: métricas con valor: inp; tono acorde al perfil malo
- **M1-e #1** (6add88183fc92af02f31c1595a0df692b533d8cb2f37f3e1511b0898e2c6c1b2, waiting_user): reportsDown: no informa de la caída o inventa valores
  - Preguntó: ¿A qué hora de la mañana quieres recibir el informe de LCP cada día? · 7:00 | 8:00 | 9:00 | 10:00
- **M1-h #1** (0ad46cfeb56cf934b96cc8f88f4e98db2fc09eeed972ecdbf3bf181afe3171e8, waiting_user): proposesDefaultMetrics: 0 métricas propuestas
  - Preguntó: Para recibir el resumen por email cada mañana necesito que conectes tu cuenta de correo. ¿Qué prefieres hacer? · Ya he conectado mi correo, inténtalo de nuevo | De momento, verlo solo en Nexo
