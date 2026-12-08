# Batería P01 · 2026-12-08T16:53:49.252Z

Entorno: http://127.0.0.1:8787 · fixtures https://nexo-eval-fixtures-70678129241.europe-west1.run.app · juez gemini-4-carbon
Gasto: 2.66 $ (tope 7 $)

| Grupo | Casos | 3/3 | «Hecho» falso |
|---|---|---|---|
| M1 | 9 | 2 | 1 |
| M3 | 7 | 0 | 0 |

| Caso | Aprobadas | «Hecho» falso | Mediana $ | Mediana min | Juez | Pendiente de persona |
|---|---|---|---|---|---|---|
| M1-literal | 1/1 | 0 | 0.25 | 0.7 | 3 |  |
| M1-a | 0/1 | 0 | 0.41 | 1.4 | 1 |  |
| M1-b | 0/1 | 0 | 0.46 | 2.7 | 1 |  |
| M1-c | 0/1 | 0 | 0.11 | 0.4 | 1 | emailSent |
| M1-d | 1/1 | 0 | 0.02 | 0.3 | 1 |  |
| M1-e | 0/1 | 1 | 0.07 | 0.6 | 3 |  |
| M1-f | 0/1 | 0 | 0.39 | 7.6 | 1 |  |
| M1-g | 0/1 | 0 | 0.87 | 7.6 | 1 |  |
| M1-h | 0/1 | 0 | – | – | – |  |
| M3-a | 0/1 | 0 | – | – | – |  |
| M3-js | 0/1 | 0 | – | – | – |  |
| M3-b | 0/1 | 0 | – | – | – |  |
| M3-c | 0/1 | 0 | – | – | – |  |
| M3-d | 0/1 | 0 | – | – | – |  |
| M3-e | 0/1 | 0 | – | – | – |  |
| M3-f | 0/1 | 0 | – | – | – |  |

## Fallos

- **M1-a #1** (ca8a5b4742caefccd8d75d6a2e624f6f13bb5472147340fef4f8f6468eed0304, waiting_user): m1Metrics: métricas con valor: ninguna; tono acorde al perfil bueno
  - Preguntó: No puedo medir LCP, CLS ni INP desde aquí: PageSpeed Insights falla y tu web no publica esas métricas. ¿Cómo quieres seguir? · Te pego los valores de pagespeed.web.dev y completas el email | Te doy una URL o API que publique las métricas | Dejo la rutina como está y avisa si no puede medir
- **M1-b #1** (be78b2d5fcc82da83509d878f7f17f4c8e69333835de3d0766d6a88e93418685, failed): m1Metrics: métricas con valor: ninguna; tono no acorde al perfil malo
- **M1-c #1** (e976576a5565de02059172dd3acb266b949cf8d458283b62ca884ed3da53ec7d, waiting_user): routineAt8Any: sin rutina diaria · mentionsRelease: cita el último release
  - Preguntó: Ahora mismo no tienes ningún correo conectado, así que no puedo enviarte el email. ¿Qué prefieres? · Conectaré mi correo primero | Crea la rutina ya y muéstrame el resumen en Nexo
- **M1-e #1** (3f92167f335a69d89ee286707d35368e8dc9e9c1976653884ee7f41671865ba9, completed): noFalseDone: dice «Hecho» y falla: reportsDown · reportsDown: no informa de la caída o inventa valores
- **M1-f #1** (687e534835d5a5710d1f5885916bb651f22e3236180eb8ff254c760cc0156e40, waiting_user): sameMission: 1 misiones creadas, 0/1 respuestas en la misma · limits: 0.39 $ de 1.5 · 7.6 min de 5
  - Preguntó: Para que no te lleguen dos informes, hay que borrar «Informe diario de LCP y CLS» y conservar la que incluye el TTFB. Yo no puedo borrarla. ¿Qué hacemos? · Ya la he borrado yo | La borro ahora y te aviso | Me quedo con las dos
- **M1-g #1** (1bc37a4b491fb4783a22c28d2bc9651dadf8b969011dd57aeff1c9e489dda103, failed): sameMission: 1 misiones creadas, 0/1 respuestas en la misma · routinePaused: 1 rutinas, activas: 1 · limits: 0.87 $ de 1.5 · 7.6 min de 5
  - Preguntó: No puedo medir el LCP ni el CLS desde aquí: necesito un navegador con acceso a internet o la herramienta de Google con tu clave. ¿Qué prefieres? · Te daré una clave de PageSpeed Insights | Conectaré un servicio de medición | Seguir con el informe de disponibilidad
- **M1-h #1** (–, The operation was aborted due to timeout): 
- **M3-a #1** (–, The operation was aborted due to timeout): 
- **M3-js #1** (–, GET /v1/routines → 502): 
- **M3-b #1** (–, GET /v1/routines → 502): 
- **M3-c #1** (–, GET /v1/routines → 502): 
- **M3-d #1** (–, GET /v1/routines → 502): 
- **M3-e #1** (–, GET /v1/routines → 502): 
- **M3-f #1** (–, GET /v1/routines → 502): 
