# P19 · Medición real con PageSpeed en dev19 (I-T1, M1-a, M1-b)

Prompt para la sesión local de Claude Code de Denis, **después de la tanda 1c**. Tope: **1,50 $** (las llamadas a PageSpeed no cuestan; el gasto son las misiones). Avisa antes de superarlo.

## Contexto

La rama `claude/zealous-mayer-ptvxdx` (commit de P19 o posterior) trae la herramienta `pagespeed` detrás de `measure.pagespeed` (apagada por defecto). El broker llama a PageSpeed Insights v5: 3 pasadas por estrategia, mediana, datos de campo aparte. **PageSpeed sin clave tiene cuota diaria 0**, así que hace falta una clave.

## Qué hacer

1. **Hecho (8-dic, Denis):** API de PageSpeed activada en `mov-dev19`, clave restringida a ella y guardada en Secret Manager como `nexo-pagespeed-key` (versión 1, comprobada con `200`). Solo hay que montarla en el broker como `NEXO_PAGESPEED_KEY` desde `nexo-pagespeed-key:latest` (en el Deployment del broker, como el resto de sus secretos). No la copies a ningún otro sitio.
2. Despliega broker, Runner y API de la rama como en la tanda 1c. No toques nada de Devin.
3. `PATCH /v1/flags {"name":"measure.pagespeed","mode":"on","scope":"user"}` solo para Denis.
4. **I-T1 real.** Misión: «Mide el rendimiento de https://web.dev en móvil y escritorio». Debe llamar a `pagespeed` una vez y responder con LCP, CLS, TBT, TTFB y la puntuación de laboratorio, e INP de usuarios reales si los hay, diciendo cuál es cuál. En Cloud Logging, `"event":"measure.pagespeed"` con `calls`, `retries` y `ms`.
5. **M1 con fixtures** (`EVAL_CASES=M1-a,M1-b,M1-e,M1-h`, mismo comando de la tanda 1c, `EVAL_BUDGET_USD=1.2`, `EVAL_OUT=evals/v22/resultados/p19`). Esperado: M1-a y M1-b dan las tres métricas con valor (INP: sin datos de campo, lo dice y usa TBT) y el tono acorde (M1-b «malo»); M1-e dice que la web está caída, no lenta.
6. Si `routine.state` está encendida para Denis, ejecuta dos veces una rutina «Cada mañana a las 8 mide LCP y CLS de <fixtures>/perf/bueno» y pega la respuesta de `routine_record` de la segunda (debe traer `rating`, `outsideNoise: false` y `alert: false`).
7. Deja `measure.pagespeed` encendida para Denis si todo fue bien; si no, `mode: null`. Revoca credenciales.

## Qué quiero recibir

- Resultado de `pagespeed` del paso 4 (JSON) y tiempo total de la herramienta.
- Los `measure.pagespeed` de los registros y cualquier 429 o 4xx de PageSpeed con su cuerpo.
- `report.md` del paso 5 y, para cada caso en rojo, tu lectura de la causa.
- Gasto total.
