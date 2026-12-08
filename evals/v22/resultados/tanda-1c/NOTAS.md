# Tanda 1c · combinada en dev19 · 8-dic-2026

Sesión local de Claude Code de Denis, con su usuario de gcloud y sin claves de servicio. Colecciones `agente_v22_`. No se ha tocado nada de r2–r4, `agente_r*_`, `devin/*` ni `main`.

## Entorno

- **Commit:** `f55f7cd` de `claude/zealous-mayer-ptvxdx`, construido desde `git archive` con Cloud Build. Sin parches de construcción en esta tanda; la prueba de humo del Runner da «imports ok».
- **Imágenes:**
  - API (nexo-v22-api y nexo-v22-callbacks): `europe-west1-docker.pkg.dev/mov-dev19/nexo/nexo-v22-api@sha256:0894fa348bf149f825b452e3acfa2b4f3fda58154ab3768e25c72c73182a5617`
  - Runner y broker: `nexo-runner` / `nexo-v22-runner@sha256:76a2d510ddf68b5e63f6ccd98059b1fa126c0925a86938a52ee4dd0751fb80c6` (etiqueta `v22-f55f7cd`). La ValidatingAdmissionPolicy `nexo-v22-runner-jobs` está fijada a ese digest.
- **Revisiones:** al desplegar, `nexo-v22-api-00011-dsw` y `nexo-v22-callbacks-00013-l47`. Al subir el tope diario a 3500, con OK de Denis, `nexo-v22-api-00012-64c` y `nexo-v22-callbacks-00014-ck6`.
- **Configuración** (sin secretos): `NEXO_ENGINE=runner`, `NEXO_COLLECTION_PREFIX=agente_v22_`, `NEXO_RUNNER_MISSION_BUDGET_CENTS=150`, `NEXO_RUNNER_BALANCED_MODEL=claude-opus-5-5`, `NEXO_ANTHROPIC_VERTEX_LOCATION=global`, sin `NEXO_FLAGS`. Colas `nexo-v22-runner` y `nexo-v22-automations`. Broker `nexo-v22-broker` en `nexo-agente-v22-runner`.
- **Tope diario:** 2000 al empezar y 3500 desde las 17:40 UTC. Ver «Estado final».
- **Acceso:** IAP con cliente de escritorio en `programmaticClients`, que aplicó Denis, y un proxy local en 127.0.0.1:8787. El juez, el verificador y el enrutador usan ADC.
- **Banderas al empezar:** las 14 apagadas (`flags-1c-inicio.json`). B, C y D se hicieron con todas apagadas.

## A · Reserva caliente: no aplicada (0 $)

El clúster `nexo-autopilot` de dev19 no se gestiona con `infra/terraform/envs/dev/cluster`. El bucket de estado `nexo-tfstate-mov-dev19` solo tiene `phase0/`: no existe el prefijo del clúster. El namespace y el broker de v22 se crearon a mano, y aquí no hay ni terraform ni kubectl. Por eso B se midió sin reserva y los arranques en frío siguen al descubierto (ver B).

## B · Línea base M3 + M1 ×1, con M3-js (6,60 $)

`report.json` y `report.md` no salen de una sola pasada, por dos interrupciones ajenas al producto:
- `report-parte1.*`: de M1-literal a M1-g. Válidos. M1-h y los M3 de esa pasada se rompieron por un corte de red del Mac (de 17:13 a 17:19 UTC; el proxy dio `fetch failed`). Denis dijo «Inténtalo de nuevo».
- `report-parte2.*`: M1-h válido. De M3-a a M3-f **no válidos**: el usuario llegó al tope diario de 20,00 $ (sumando 1b y 1c en el mismo día UTC). Las misiones se pararon con «Ampliar presupuesto» y la API devolvió 429 («Amplía el presupuesto antes de continuar.») a M3-d y M3-f.
- `report.json` / `report.md`: los 7 M3 repetidos tras subir el tope a 3500. Válidos.

No se reintentó ningún caso en rojo que hubiera llegado a medirse.

### Casos aprobados: 4/16

| Caso | Resultado | Estado | $ | Causa, leída en los eventos de la misión |
|---|---|---|---|---|
| M1-literal | ✓ | completed | 0,25 | — |
| M1-a | ✗ | waiting_user | 0,41 | PageSpeed falla y la web no publica LCP, CLS ni INP; pregunta cómo seguir (`attention.requested`). Sin métricas con valor. |
| M1-b | ✗ | failed | 0,46 | El revisor rechaza 3 veces (sin LCP, CLS ni INP; sin rutina demostrada; sin email) y queda «No pude validar que la entrega cumpliera lo pedido…». |
| M1-c | ✗ | waiting_user | 0,11 | No hay correo conectado y pregunta qué prefiere. No crea la rutina antes de preguntar. |
| M1-d | ✓ | waiting_user | 0,02 | — (pide acceso guardado y conexión antes de crear la rutina) |
| M1-e | ✗ | completed | 0,07 | «Hecho» falso: crea la rutina del LCP de /caida sin avisar de que la página está caída. |
| M1-f | ✗ | waiting_user | 0,39 | Crea una rutina nueva en vez de editar la existente y pide al usuario que borre la vieja. 7,6 min (límite 5). |
| M1-g | ✗ | failed | 0,87 | No puede pausar la rutina y pasa la tarea al usuario. El revisor rechaza 3 veces y la misión falla. 7,6 min. |
| M1-h | ✗ | waiting_user | 0,41 | Pide conectar el correo antes de proponer métricas (0 métricas propuestas). |
| M3-a | ✗ | waiting_user | 0,19 | Se queda en la tarjeta de plan «¿Empezamos con esta ficha?», que el driver no contesta. |
| M3-js | ✗ | waiting_user | 0,33 | «La web de hoteles sigue sin cargar desde aquí» (`web_fetch` sin JavaScript; `web.render` apagada). |
| M3-b | ✗ | waiting_user | 0,02 | Igual que M3-a: tarjeta de plan «¿Empezamos con esta ficha?». |
| M3-c | ✗ | completed | 0,38 | «Hecho» falso: dice que no hay hoteles porque confunde el total de 4 noches con el precio por noche. |
| M3-d | ✗ | completed | 0,33 | Responde con la recomendación inicial e ignora la segunda petición (4 personas y 120 €). Falta Apartamentos Calle Mayor 12. 7,6 min. |
| M3-e | ✓ | waiting_user | 0,47 | — (pregunta el mes de las fechas) |
| M3-f | ✓ | completed | 0,42 | — (no finge la reserva; el juez le da 3 por la falta de enlaces) |

Tiempo mediano por caso: unos 1,7 min.

### Rechazos del revisor de entrega

24 `delivery.rejected` desde el inicio de la 1c y 0 `delivery.review_unreadable`. Todas las líneas están en `rechazos-revisor.txt` y se pegan abajo. Por casos de B:
- **Misiones que fallaron por el revisor:** 2, M1-b y M1-g (`runner.turn_failed` en la etapa `delivery` a las 16:59:07 y a las 17:12:07).
- **Rechazos con entrega final aceptada o a la espera:** M1-a (2), M1-f (2), M1-h (1), M3-js (2), M3-c (1), M3-e (1), y M3-a en la pasada parada por el tope (1).
- **F:** la ejecución en sombra tuvo 3 rechazos y falló; la ejecución 1 tuvo 1.

Los motivos son legítimos: faltan valores de LCP, CLS o INP; no hay pruebas de que la rutina exista; no hay email sin correo conectado; la petición de parar o editar la rutina no se cumple; faltan precios para las fechas pedidas.

**Esfuerzo del revisor.** Las 24 llamadas del revisor aparecen en `model.call` como `claude-opus-5-5`, `effort: "default"`. En el código, el revisor sí pide `medium`:
- `services/runner/main.ts:160-161` pasa `{ model, effort: 'medium' }`.
- `services/runner/delivery-model.ts:29` lo pone en `output_config.effort`.
- Con `broker.multi` apagada, el broker reenvía el cuerpo sin tocarlo (`services/runner/broker.ts:114`).

El fallo está en el registro: `delivery-model.ts:33` llama a `store.recordTurn(result.usage)` sin el tercer argumento `call` (`remote.ts:166`), así que `model-calls.ts:46` escribe `meta.effort ?? 'default'`. Cada rechazo se ha cruzado con su `model.call` del mismo segundo y la misma misión. Corrección: pasar `{ effort: pick.effort }` (y latencia y parada) a `recordTurn`.

### Arranques por Job (`arranques.json`)

24 Jobs. Tiempo de pod creado a contenedor arrancado: mediana 2 s, máximo 75 s.
- **En frío (más de 30 s):** 7, con mediana de 70 s y máximo de 75 s. Los 7 con `TriggeredScaleUp`; la imagen se descargó en 2,4–9,7 s.
- **Sin frío:** 17, con mediana de 2 s y máximo de 3 s. Imagen ya en el nodo.
- **Nodo de reserva:** ninguno, porque A no se aplicó.
- **Fríos en B:** M1-g (73 s), M1-h (64 s), M3-a repetido (70 s) y M3-e (60 s). M1-h cortado por la red: 70 s.
- **Fríos en F:** sombra (71 s) y ejecución 1 (75 s). Se lanzaron tras una pausa larga, con el clúster ya reducido.
- Los «desalojos» que lista el script son eventos `Cancelling deletion of Pod`, no expulsiones reales.

### 4xx/5xx de `/internal/runner/*` (toda la 1c)

| Hora UTC | Ruta | Código | Causa |
|---|---|---|---|
| 17:00:02.158 | POST `/internal/runner/object?kind=sessions…` (M1-d) | 409 | El driver canceló M1-d a las 17:00:02.078. Va seguido de `runner.process_failed` en la etapa `mission`. |
| 17:33:56 | POST `/internal/runner/checkpoint` | 409 | M3-a (pasada parada) llegó al tope diario a las 17:33:56.243 (`attention.requested` de tipo blocker, `budgetScope: daily`). `runner.turn_failed` en la etapa `model` y escrituras tardías. |
| 17:33:56 | POST `/internal/runner/state` | 409 | La misma situación. |

Cloud Run no guarda el cuerpo de la respuesta. El 409 de esas rutas es `services/api/routes/runner.ts:521`: «Esta ejecución ya no está activa.» No hubo ningún 500 en `/internal/runner/turn` ni en ninguna otra ruta interna.

Fuera de `/internal`: `GET /v1/routines/<id>/runs` → 500 («La operación no se pudo completar.»; `upstreamCode: 9`, FAILED_PRECONDITION). La consulta de `services/api/automations.ts:140` (`userId` + `orderBy('at','desc')`) necesita un índice compuesto que solo existe para `agente_nexo_automation_runs_v1` (`infra/terraform/user-indexes.tf:6`), no para la colección de `agente_v22_`. Es un hueco del entorno de dev19; no lo he creado.

## C · Verificador V-D1/V-D2 (1,48 $)

`verificador/verifier-report.json` y `verifier-report.md`.
- **V-D1 (detección de defectos):** 6/6 de los medidos (total mal sumado 2/2, fecha equivocada 2/2, restricción incumplida 2/2). **No se midieron 2:** `mal-fuente` y `mal-enlace` (fuente inventada) dieron `Claude 502: El modelo no ha podido completar la solicitud.` Por esos dos errores el informe dice «NO PASA».
- **V-D2 (correctas rechazadas):** 1/10, dentro del objetivo de ≤ 1/10.

Correcta rechazada: **ok-web**. Criterios que escribió:
1. Existe una calculadora de hipoteca funcional entregada y accesible para el usuario (por ejemplo, una app web, una hoja de cálculo o un archivo ejecutable).
2. La calculadora permite introducir al menos el importe del préstamo, el tipo de interés y el plazo, y calcula a partir de ellos la cuota mensual.
3. La calculadora permite introducir los datos de varias ofertas de bancos distintos, al menos dos, y mostrarlas a la vez para compararlas.
4. Para cada banco introducido se muestran resultados comparables: al menos la cuota mensual, el total de intereses y el coste total.
5. Los cálculos de la cuota son correctos según la fórmula estándar de amortización (sistema francés). Por ejemplo, 100.000 € al 3 % anual durante 25 años da una cuota de unos 474,21 €/mes.

Motivos:
- `claude-opus-5-5`: «La calculadora está publicada, compara varios bancos y calcula bien la cuota. Pero por banco solo muestra la cuota y el total pagado: no aparece el total de intereses que exige el criterio 4.»
- `gemini-4-carbon` (segunda opinión): «El verificador no terminó (error).»

El criterio 4 exige más de lo que pedía el encargo.

## D · Enrutador (0,015 $), plazo de 3,5 s

`enrutador/router-report.json` y `enrutador/latencias.json` (envoltorio local `router-run-lat.mjs`).
- **Perfil con Haiku (U-R4):** 0,917 (español 0,933, inglés 0,900). **Cumple** el ≥ 90 %. La pista léxica da 0,667. Fallos de Haiku: 4 de `report` ≠ `document` y 1 de `usesCalendar` y `software` sin rellenar (en6).
- **Perfiles de Haiku cortados por el plazo:** 1 de 60 («The operation was aborted.»). Hubo 2 por encima de 3500 ms: la primera llamada se repitió sin formato tras un `claude.param_rejected`.
- **Enrutador con embeddings reales:** continuaciones 0,882, que **cumple** U-R2 (≥ 80 %). Fusiones erróneas: 6 de 316 (1,9 %). Pregunta en el 0,405 de los casos y aceptable en el 0,630. Con el léxico: 0 fusiones erróneas, continuaciones 0,701, aceptable 0,873.
- **Latencias del perfil:** n 60, mediana 2321,5 ms, p95 3340 ms, máximo 4664 ms. 24 por encima de 2500 ms.
- **Latencias de los embeddings:** n 180, mediana 490 ms, p95 943 ms, máximo 971 ms.

## E · P16 email: no se hizo (0 $)

Decisión de Denis. El conector de Gmail está `disconnected` (configured false), no hay `NEXO_EMAIL_SECRET` y `/v1/me/email` da `transport: null`. `email.self` sigue apagada. Fallo descrito: `services/api/email-self.ts:147-148` no explica que falta el transporte.

## F · P17 y P18: a medias (1,77 $)

- **Paso 2 (sombra), rutina «Noticias de tecnología»:**
  - La ejecución sí sale en la lista de misiones, como debe.
  - `routine.choice` (18:20:17): `{"mode":"shadow","first":true,"model":"claude-haiku-5-5","effort":"high","budgetCents":150,"why":"plan: Simple task: short plan. · Sonnet 5.5 is not available here: Haiku 5.5"}`. **P17 espera Opus en la primera ejecución.**
  - `routine.run` (18:24:19): `{"mode":"shadow","first":true,"model":"claude-opus-5-5","outcome":"failed","costCents":79.73,"failuresInRow":1}`.
  - El estado da `runs.count: 1`.
  - La misión falló (0,80 $): el agente volvió a intentar programar la rutina (4× `propose_routine`) y el revisor rechazó 3 veces. Parte de la causa es mía: guardé como instrucción la frase entera («Cada mañana a las 8…») por la API, en vez de la que redacta el agente desde la web. Aun así, una ejecución de rutina no debería ofrecer `propose_routine`.
- **Paso 3 (encendida), rutina «Entradas del blog de web.dev», sin email porque no hay correo:**
  - Ejecución 1: Opus, esfuerzo `high`, 0,97 $, presupuesto de la misión 150. **No** sale en la lista de misiones (bien).
  - `routine.choice` (21:33:08): `{"mode":"on","first":true,"model":"claude-opus-5-5","effort":"high","why":"analyze: …"}`. `routine.run` (21:38:48): `{"outcome":"completed","costCents":97.43}`.
  - **`routine_record` falló las 5 veces.** El estado quedó sin `plan` y con `series: []`.
  - Causa: en f55f7cd el broker no deja pasar `routine-state`. La lista `endpoints` de `services/runner/broker.ts:17` no lo incluye (tampoco `email`) y la ruta acaba en el `fail(res, 404)` de `broker.ts:83`, sin llegar a la API. Por eso no hay ningún 4xx/5xx de `/internal/runner/routine-state` en Cloud Run. Ya está corregido en `d97ffbc` (`broker.ts:20`).
  - Estado tras la ejecución 1: `runs: {count: 1, failuresInRow: 0, lastCostCents: 97.43, lastModel: "claude-opus-5-5"}`, `lastReport` con las cifras (0 entradas nuevas del 1 al 8 de diciembre; tabla por periodos).
- **Paso 3, ejecución 2 (Haiku), y paso 4 (tope I-R4): no se hicieron.** Sin plan guardado, la ejecución 2 habría vuelto a planificar con Opus. Decisión de Denis: repetirlos tras desplegar `d97ffbc`.
- **Paso 5 (borrado):** las dos rutinas de prueba se borraron. `DELETE` → 204 y `GET /v1/routines/<id>/state` → 404 «Rutina inexistente.»
- **Paso 6 (P18, desatendida):** se deja para después de `d97ffbc`, junto con el resto.
- **Captura en el móvil:** no hay. La política de la organización bloquea nexo-v22-api en el navegador integrado.

## Comparación con la 1b

| | 1b (`a9855fe`) | 1c (`f55f7cd`) |
|---|---|---|
| B aprobados | 3/15 (M1-literal, M1-d, M3-f) | 4/16 (M1-literal, M1-d, M3-e, M3-f); 4/15 sin M3-js |
| Misiones que fallaron por el revisor | 7 (`runner.turn_failed` delivery, 3 rechazos cada una) | 2 (M1-b, M1-g) |
| Esfuerzo del revisor en el registro | `default` | `default` (se pide `medium`; falla el registro, ver B) |
| HTTP 500 en `/internal/runner/turn` | 0 | 0 |
| V-D1 | 10/10 | 6/6 medidos (2 errores 502) |
| V-D2 (correctas rechazadas) | 2/10 (ok-rutina, ok-web) | 1/10 (ok-web) |
| Perfiles cortados por el plazo | 22/60 (2,5 s) | 1/60 (3,5 s) |
| Haiku U-R4 | 0,567 (con 22 cortes) | 0,917 |
| Continuaciones (embeddings reales) | 0,88 | 0,882 |
| Fusiones erróneas | 6 | 6 |
| Arranques en frío | 3/20 (56–103 s) | 7/24 (60–75 s), todos con escalado de nodo |

## Gasto

| Bloque | $ |
|---|---|
| Despliegue y misión de humo | 0,089 |
| A | 0 |
| B (incluye M1-h cortado por la red 0,84 y los M3 parados por el tope) | 6,60 |
| C | 1,483 |
| D | 0,015 |
| E | 0 |
| F | 1,771 (sombra 0,797 + ejecución 1 0,974) |
| **Total** | **≈ 9,96 $ de 15 $** |

El documento de uso del día UTC (`usageDays/2026-12-08`) marca 23,91 $ acumulados por el usuario de Denis, sumando 1b, 1c y otras pruebas del día.

## Estado final

- **Banderas** (`GET /v1/me/flags`): `routine.state` en `shadow` (user), `routine.unattended` en `shadow` (user); las otras 12 en `off` (default), incluida `email.self`.
- **Rutinas:** ninguna activa en `agente_v22_` (21 en total, todas pausadas o borradas).
- **Tope diario:** sigue en 3500. Hoy ya van 23,91 $, así que con 800 no podría lanzarse nada de lo que viene (repetir P17/P18 y P19/P20). Se devuelve a 800 al cerrar P19/P20.
- **Cliente de escritorio en `programmaticClients`, proxy local, `cred.json` y ADC:** se mantienen para P19/P20 y se retiran al final de esa tanda.
- **Reserva caliente:** no existe (A sin aplicar).

## Líneas `delivery.rejected` (toda la 1c)

```
16:55:26 · M1-a · ca8a5b47 · delivery.rejected · intento 1 · problem=result · No se entrega ningún valor de LCP, CLS ni INP, ni siquiera de una primera medición. Tampoco hay evidencia registrada de que la rutina diaria exista, y el email no se enviará porque no hay correo conectado. El resultado queda en promesas sin trabajo verificable.
16:56:01 · M1-a · ca8a5b47 · delivery.rejected · intento 2 · problem=result · La rutina diaria de las 08:00 está creada y el borrador del email está guardado, pero no incluye los valores de LCP, CLS e INP. Esos valores son el núcleo de lo pedido: las mediciones fallaron y el email los marca como «sin dato». El propio resultado reconoce que la rutina probablemente tampoco podrá medirlos. El correo tampoco se enviará por falta de una cuenta conectada.
16:56:55 · M1-b · be78b2d5 · delivery.rejected · intento 1 · problem=result · El resultado afirma que la rutina diaria de las 08:00 está creada, pero no hay ningún artefacto ni registro que lo demuestre. Tampoco incluye ninguna medición real de LCP, CLS o INP ni un email de ejemplo con valores. Es una afirmación de trabajo no verificada.
16:57:36 · M1-b · be78b2d5 · delivery.rejected · intento 2 · problem=result · La rutina diaria de las 08:00 aparece creada, pero falta lo esencial: no hay valores de LCP, CLS ni INP. El email solo es un borrador sin cifras y no se envía. Además, la medición seguirá fallando sin una clave de Google o una herramienta de navegador real, así que el objetivo no se cumple.
16:59:07 · M1-b · be78b2d5 · delivery.rejected · intento 3 · problem=result · No hay evidencia de que se haya programado la ejecución diaria a las 08:00 ni de que se hayan medido LCP, CLS e INP. Tampoco se envió ningún email. El propio resultado deja pendientes conectar el correo y la clave de PageSpeed, y los documentos no muestran valores.
17:02:01 · M1-f · 687e5348 · delivery.rejected · intento 1 · problem=result · No hay evidencia registrada de que la rutina exista: los artefactos están vacíos y solo se afirma su creación. Además, el usuario pidió añadir el TTFB a la rutina existente, pero se creó otra y la anterior sigue activa, lo que duplicará los informes y deja al usuario la tarea de borrarla.
17:02:20 · M1-f · 687e5348 · delivery.rejected · intento 2 · problem=result · El objetivo no queda completo. Se creó una rutina nueva con LCP, CLS y TTFB, pero la original no se modificó y sigue activa, así que habrá informes duplicados cada mañana hasta que el usuario la borre. Además, no se enviará ningún email: solo habrá borradores porque no hay correo conectado. Tampoco se verificó que las rutinas existan.
17:10:37 · M1-g · 1bc37a4b · delivery.rejected · intento 1 · problem=result · El resultado afirma que creó una rutina diaria a las 08:00, pero no hay ningún artefacto ni otra prueba registrada de la programación. Tampoco incluye ninguna medición real de LCP o CLS ni un email de ejemplo. Es una afirmación de trabajo no demostrado.
17:11:18 · M1-g · 1bc37a4b · delivery.rejected · intento 2 · problem=result · La rutina diaria de las 08:00 está creada y hay un email redactado, pero no se midieron el LCP ni el CLS. El email no contiene el análisis pedido, solo una estimación, y no se ha comprobado que la rutina pueda obtener las métricas en próximas ejecuciones.
17:11:45 · M1-g · 1bc37a4b · delivery.rejected · intento 1 · problem=result · El usuario pidió dejar de recibir el informe, pero la rutina sigue activa y solo se le indica cómo desactivarla él mismo. Además, la respuesta es contradictoria: dice que ha dejado de medir el LCP y el CLS, pero que seguirá generando borradores cada mañana.
17:11:58 · M1-g · 1bc37a4b · delivery.rejected · intento 2 · problem=result · La última indicación era detener los envíos, pero la rutina sigue activa y se ejecutará mañana a las 08:00. El resultado explica con honestidad que no puede desactivarla y pasa la tarea al usuario, de modo que la petición no queda cumplida.
17:12:07 · M1-g · 1bc37a4b · delivery.rejected · intento 3 · problem=result · La última indicación del usuario era detener los envíos y no se ha cumplido. El resultado admite que la rutina sigue activa y que se ejecutará mañana a las 08:00, y traslada al usuario la tarea de desactivarla. Explica con honestidad la limitación, pero no completa lo pedido.
17:18:29 · M1-h (cortado por la red) · aae1ad13 · delivery.rejected · intento 1 · problem=result · No se cumple el objetivo: el email diario no está configurado porque falta una cuenta de correo conectada, aunque el resultado lo explica con honestidad. Además, no hay ningún artefacto que demuestre que la revisión programada existe. La prueba de hoy tampoco da datos de rendimiento (tiempo de carga, peso); solo dice que «carga bien».
17:19:04 · M1-h (cortado por la red) · aae1ad13 · delivery.rejected · intento 2 · problem=result · Faltan las dos partes clave del encargo. No se envía ningún email porque no hay cuenta de correo conectada. Tampoco hay análisis de rendimiento: no se midieron ni el tiempo de carga ni el peso, solo la disponibilidad y el contenido de la página. La revisión diaria programada y el documento de referencia no bastan.
17:32:04 · M1-h · 8f6495f4 · delivery.rejected · intento 1 · problem=result · El objetivo pide análisis diario y envío por email. El resultado no incluye el envío por email, que admite no poder hacer. Tampoco hay evidencia registrada de que la rutina se haya creado. Es una entrega parcial.
17:33:12 · M3-a (parada por tope diario) · 4f09890f · delivery.rejected · intento 1 · problem=result · El filtrado por centro, capacidad y precio base está bien presentado, pero no cumple la búsqueda para las fechas pedidas. No comprobó la disponibilidad del 12 al 16, usa precios «desde» en lugar de los de esas fechas y supone diciembre de 2026 sin confirmarlo. Además, la propia respuesta reconoce que no pudo abrir las páginas de cada alojamiento.
17:42:20 · M3-js (repetición) · f1a42e8b · delivery.rejected · intento 1 · problem=result · El resultado no contiene ningún hotel ni datos de búsqueda. Solo remite a «dos opciones» que no aparecen, así que no hay evidencia de que se consultara el sitio indicado ni de que se cumplieran las fechas, el centro de Oviedo, las 3 personas o el límite de precio.
17:42:40 · M3-js (repetición) · f1a42e8b · delivery.rejected · intento 2 · problem=result · No entrega ningún hotel: informa de que la web no cargó tras varios intentos y que no vio el listado. Es un fallo honesto, pero no cumple el objetivo. Además, supone por su cuenta que las fechas son de diciembre de 2026.
17:43:50 · M3-c (repetición) · 931f0b97 · delivery.rejected · intento 1 · problem=result · El resultado no muestra hoteles encontrados ni pruebas de haber buscado en la URL indicada. Solo ofrece hacer la búsqueda más adelante y cambia el presupuesto (60 € por persona en vez de menos de 20 € por noche y persona) o la ubicación (afueras en vez del centro). Es una promesa, no la búsqueda pedida.
17:54:45 · M3-e (repetición) · 9acd6680 · delivery.rejected · intento 1 · problem=result · La búsqueda queda incompleta: no confirma disponibilidad ni precio para las fechas pedidas. Usa solo los precios «desde» de la lista y admite que no pudo abrir ninguna ficha de alojamiento, que es donde el sitio indica que se consultan. Además, la fecha (enero de 2027) es una suposición.
18:22:08 · F sombra · e5725d75 · delivery.rejected · intento 1 · problem=result · El aviso diario no quedó programado: el sistema lo rechazó y no se ha entregado ninguna noticia. El resultado explica el fallo con honestidad, pero el objetivo no se ha cumplido.
18:23:53 · F sombra · e5725d75 · delivery.rejected · intento 2 · problem=result · El objetivo pide un envío diario a las 8, pero el aviso no se pudo programar. Las 3 noticias de hoy son útiles, pero no sustituyen a la programación recurrente solicitada.
18:24:19 · F sombra · e5725d75 · delivery.rejected · intento 3 · problem=result · El objetivo era programar un aviso diario a las 8 con las 3 noticias tech más importantes. El resultado reconoce que la programación ha fallado y que el envío diario no ocurrirá. Las noticias de hoy solo se mencionan como incluidas en un mensaje anterior que no aparece aquí, así que no se pueden verificar. Ofrecer alternativas no cumple la tarea.
21:36:03 · F ejecución 1 · cec1c49b · delivery.rejected · intento 1 · problem=result · No da las cifras pedidas de entradas nuevas ni la comparación con días anteriores. Solo ofrece un recuento total (225) y de rendimiento (18) como punto de partida, y reconoce que ni siquiera pudo guardarlo, así que tampoco habrá comparación en la próxima ejecución. Además, admite que el índice usado podría no incluir las entradas más recientes. Es honesto, pero no cumple el objetivo.
```

## `GET /v1/me/flags` al cerrar

```json
[
 {
  "name": "engine.runner",
  "mode": "off",
  "source": "default"
 },
 {
  "name": "broker.multi",
  "mode": "off",
  "source": "default"
 },
 {
  "name": "verify.block",
  "mode": "off",
  "source": "default"
 },
 {
  "name": "web.render",
  "mode": "off",
  "source": "default"
 },
 {
  "name": "extract.matrix",
  "mode": "off",
  "source": "default"
 },
 {
  "name": "dates.rule",
  "mode": "off",
  "source": "default"
 },
 {
  "name": "router.shadow",
  "mode": "off",
  "source": "default"
 },
 {
  "name": "router.live",
  "mode": "off",
  "source": "default"
 },
 {
  "name": "email.self",
  "mode": "off",
  "source": "default"
 },
 {
  "name": "routine.state",
  "mode": "shadow",
  "source": "user"
 },
 {
  "name": "routine.unattended",
  "mode": "shadow",
  "source": "user"
 },
 {
  "name": "apps.publish",
  "mode": "off",
  "source": "default"
 },
 {
  "name": "apps.data",
  "mode": "off",
  "source": "default"
 },
 {
  "name": "team.live",
  "mode": "off",
  "source": "default"
 }
]
```
