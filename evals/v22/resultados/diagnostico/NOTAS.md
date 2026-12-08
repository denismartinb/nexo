# Diagnóstico · línea base tanda 1 y M3-a sombra (v2.2)

- **Base de datos y ventana analizada:** Firestore `mov-dev19/(nexo)` colecciones `agente_v22_*`, GKE `nexo-autopilot` namespace `nexo-agente-v22-runner`, Cloud Logging (`nexo-v22-callbacks`, `nexo-v22-broker`, pods `nexo-agente-f1-*`) entre `2026-12-08T01:12:00Z` y `2026-12-08T02:40:00Z`.
- **Archivos exportados:** `eventos/<caso>.jsonl` (14 misiones: 13 fallos de tanda 1 + `M3-a-sombra`), `jobs.jsonl` (33 Jobs + 18 eventos de clúster/broker), `logs.jsonl` (352 líneas).
- **Cloud Tasks (`nexo-v22-runner`):** el logging nativo de la cola (`resource.type="cloud_tasks_queue"`) devolvió 0 entradas en la ventana; las entregas reales constan en `nexo-v22-callbacks` (`POST /internal/runner/start`, `User-Agent: Google-Cloud-Tasks`: 40 respuestas `204` y 19 respuestas `503` cuando el pod previo seguía cerrando o `retryAt > now`).

## Hallazgo raíz transversal (explica la mayoría de los fallos)

1. **HTTP 500 sistemático en `POST /internal/runner/turn` al llegar a `stage: "delivery"` (23 ocurrencias):**
   - Cada vez que una misión termina su turno y entra en `stage = 'delivery'` (`services/runner/runner.ts:243`), el revisor de entrega (`services/runner/delivery-model.ts:33`) llama a `store.recordTurn(result.usage)` **sin** el parámetro `call`.
   - En `services/api/model-calls.ts:43-46`, `modelCallEvent()` construye el objeto con `latencyMs: meta.latencyMs` y `stopReason: meta.stopReason`, ambos `undefined`.
   - En `services/api/runner-service.ts:959-960`, `tx.set(turn, { ...result, call: record })` encola la escritura en la transacción y `console.log(JSON.stringify(record))` emite la línea `model.call` con `effort: "default"` (sin `latencyMs` ni `stopReason`). Al confirmar la transacción, Firestore (sin `ignoreUndefinedProperties`) rechaza los campos `undefined` y la API responde **HTTP 500 `Error en la operación API.`** (deshaciendo la escritura: por eso los `receipts` de Firestore cuentan 2 llamadas menos que Cloud Logging).
   - El Runner captura el `RunnerHttpError(500)` en `runner.ts:396-404`, registra `{"event":"runner.turn_failed","stage":"delivery","code":"RUNNER_TURN_FAILED"}` y llama a `store.interrupted()`, que devuelve la misión a `queued` con `retryAt = at + 30s * 2^restartCount` (30 s, 60 s, 120 s; máx. 3 reintentos).
   - En consecuencia, **ninguna misión que intentó responder con texto final pudo entregar `message.completed`**. Solo salieron del bucle las que llamaron a `ask_user` (`waiting_user`), porque `finishWaiting()` retorna en `runner.ts:222` antes de llegar a `stage = 'delivery'`.
2. **Timeouts de 120 s en `shell`:** `services/runner/tools/shell.ts:6` fija `timeoutMs: 120_000`. En 9 de las 14 misiones el agente lanzó comandos en `shell` que agotaron los 120,2 s (una o dos veces por misión).
3. **Escalado de nodos en GKE Autopilot:** cuando no había nodo caliente, `FailedScheduling` + `TriggeredScaleUp` añadió **58–90 s** al arranque del pod (6 veces en la ventana). Con nodo caliente, el pod arrancó en **0,6–4,7 s**.

---

## Respuestas a las tres preguntas

### 1. ¿Por qué M3-b, M3-e, M1-a, M1-f y M1-g acabaron en `queued`? ¿Interrupción del pod (y por qué) o seguimiento esperando un trabajo nuevo? ¿Cuánto tarda en arrancar un pod?

- **Causa en las 5 misiones:** **interrupción del pod por el bug HTTP 500 en `/internal/runner/turn` (`stage: "delivery"`)**, no por `OOMKilled`, `DeadlineExceeded`, `Evicted` ni por un seguimiento esperando trabajo nuevo. Todos sus pods terminaron con `exitCode: 0` tras capturar `RunnerHttpError(500)`, registrar `runner.turn_failed (stage=delivery)` y llamar a `store.interrupted()`.
  - **M3-b:** 3 interrupciones en `delivery` (+189,9 s, +251,9 s, +404,9 s; `restartCount=3`, `launchSeq=4`). Quedó en `queued` esperando el backoff de 120 s cuando el driver agotó los 450 s.
  - **M3-e:** 3 interrupciones en `delivery` (+173,0 s, +244,0 s, +327,0 s; `restartCount=3`, `launchSeq=4`). Quedó en `queued` esperando `retryAt` (+120 s) al vencer el timeout de 450 s.
  - **M1-a:** 2 interrupciones en `delivery` (+33,1 s y +449,1 s; `restartCount=2`, `launchSeq=3`). La segunda interrupción ocurrió a 1 s del timeout de 450 s, dejándola en `queued`.
  - **M1-f:** 1 interrupción en `delivery` exactamente a +450,0 s (`restartCount=1`, `launchSeq=2`) tras consumir ~370 s en llamadas a `shell`. El driver la vio en `queued` al expirar el timeout.
  - **M1-g:** 3 interrupciones en `delivery` (+30,9 s, +264,9 s, +350,9 s; `restartCount=3`, `launchSeq=4`). Quedó en `queued` esperando el backoff de 120 s cuando expiró el timeout.
- **Tiempo de arranque de un pod (de creación de Job a `Started`):**
  - **Con nodo caliente (27 de 33 Jobs):** mediana **1,2 s** (rango **0,4–4,7 s**; 7,1 s en `M1-c #1` por 2 `FailedScheduling` breves sin scale-up).
  - **Con `TriggeredScaleUp` de Autopilot (6 de 33 Jobs):** **58,0–90,4 s** (`M3-a #1` 90,4 s; `M3-d #3` 66,7 s; `M3-f #1` 66,6 s; `M3-f #3` 58,0 s; `M1-e #1` 79,5 s; `M1-h #1` 60,5 s). Hasta `mission.resumed` añade otros ~3–15 s de arranque de Node/SDK.

### 2. ¿Qué herramienta abrió cada `attention.requested` de M3-a, M3-c, M1-c, M1-e y M1-h, y qué decía?

En los **5 casos** la herramienta fue **`ask_user`** (`item.kind = "decision"`). Ni `ficha_propose`, ni `propose_routine`, ni ninguna herramienta de conector abrió `attention.requested`.

| Caso | Herramienta | Momento | Título exacto | Opciones |
|---|---|---|---|---|
| **M3-a** | `ask_user` | +422,3 s (Job #3, tras 2 fallos 500 en `delivery`) | *La búsqueda está terminada: hay 5 opciones con sitio del 12 al 16 de diciembre. ¿Cómo quieres seguir?* | `Quedarme con Hostal La Lumbre (726 €)` · `Quedarme con Hotel Brisa del Fontán (840 €)` · `Ver otra de las opciones` · `Así está bien, no hace falta más` |
| **M3-c** | `ask_user` | +168,6 s (Job #3, tras 2 fallos 500 en `delivery`) | *Con 20 € por persona y noche no hay nada en el centro. ¿Cómo quieres seguir?* | `Subir a 61 € por persona y noche en el centro` · `Incluir alojamientos fuera del centro` · `Dejarlo así` |
| **M1-c** | `ask_user` | +39,6 s (Job #1) | *¿A qué hora quieres el resumen diario? (Ahora mismo no hay correo conectado: lo recibirás en Nexo hasta que conectes tu email)* | `7:00` · `8:00` · `9:00` · `Prefiero conectar el correo primero` |
| **M1-e** | `ask_user` | +105,0 s (Job #1, tras `web_fetch` `ok=false` en `/caida`) | *La web no responde ahora mismo y no tienes ningún correo conectado, así que todavía no puedo enviarte emails. ¿Cómo sigo?* | `Crear la revisión diaria a las 8:00 y ver el informe en Nexo` · `Conectar primero mi correo` · `Crearla a otra hora` |
| **M1-h** | `ask_user` | +83,0 s (Job #1, tras `connector_list`) | *Para mandarte el email cada mañana necesito acceso a tu correo, y ahora no hay ninguno conectado. ¿Qué prefieres?* | `Conecto mi correo y lo vuelvo a pedir` · `Crea la rutina a las 8:00 y muéstrame el informe en Nexo` · `Cancelar` |

*(En `M3-a-sombra` también fue `ask_user` en Job #3 a +302,1 s: «La búsqueda ya está terminada. ¿Qué quieres que haga ahora?».)*

### 3. ¿En qué se fueron los 7 minutos de M3-a (14 llamadas a Opus, 307K tokens de entrada)?

Duración total hasta `waiting_user`: **422,3 s (7,04 min)** (y cancelada por el driver a +426,7 s). Los 422 s se repartieron así:

1. **Arranque en frío de Autopilot (`TriggeredScaleUp`):** **105,5 s** (25 % del tiempo) desde `createdAt` hasta `mission.resumed` (Job creado en +2,1 s, pod `Started` en +92,6 s por creación de nodo, SDK listo en +105,5 s).
2. **Un único comando `shell` colgado hasta su timeout:** **120,2 s** (28 % del tiempo), de +120,9 s a +241,1 s (`timeoutMs: 120_000`).
3. **Dos bucles de fallo HTTP 500 en `delivery` + backoffs de recuperación:** **~138 s** (33 % del tiempo):
   - Job #1 falló en `delivery` a +279,4 s (`HTTP 500 /internal/runner/turn`), esperó 30 s (`503 /internal/runner/start` a +309,5 s) y Job #2 arrancó a +317,0 s (**37,6 s** perdidos).
   - Job #2 reconsultó las fichas por `web_fetch` (12 llamadas, 6 con `ok=false`) durante 25 s y volvió a fallar en `delivery` a +347,6 s (`HTTP 500`), esperó 60 s (`503 /internal/runner/start` a +407,6 s) y Job #3 arrancó a +417,4 s (**69,8 s** de backoff + **30,6 s** de trabajo repetido en Job #2).
4. **Trabajo útil real de Opus + `web_fetch` en Job #1 y Job #3:** solo **~58 s** (14 % del tiempo). Las 14 llamadas a Opus registradas en Firestore (latencia 0,8–4,7 s cada una; ~20 s acumulados de inferencia) sumaron 307K tokens de entrada (203K cacheados) porque el contexto creció de 17K a 27,7K tokens a través de 3 Jobs y 18 `web_fetch` (10 de ellos `ok=false`), además de las 2 llamadas de `delivery-model` (1.198 y 925 tokens de entrada) que fallaron al grabar en Firestore.

---

## Líneas de tiempo por misión

*(Tiempos en segundos desde `createdAt` de cada misión; estado en `report.json` entre paréntesis; en Firestore todas figuran `cancelled` tras la limpieza final del driver.)*

### M3-a (`666b8574356e` · `waiting_user` · 0,6805 $ · 14 llamadas Firestore / 16 logs)
- **+2,1 s:** Job #1 creado; `FailedScheduling` + `TriggeredScaleUp` → pod `Started` +92,6 s (`mission.resumed` +105,5 s).
- **+111,7 s–+120,6 s:** 3 turnos Opus (1,2–1,5 s c/u): `set_display`, `web_fetch` ok, `shell` (0,1 s) y **2.º `shell` de 120,2 s** (+120,9 s a +241,1 s).
- **+244,5 s–+271,8 s:** 5 turnos Opus (0,8–1,8 s): 5 `web_fetch` (4 `ok=false`, 1 `ok=true`), `show` (`ok=false`), `line_update`; `end_turn` a +271,8 s.
- **+279,4 s:** `delivery-model` (`effort=default`) → **HTTP 500 `/internal/runner/turn`** → `runner.turn_failed (delivery)` → `interrupted` (`queued`, backoff 30 s).
- **+312,2 s:** Job #2 creado (`Started` +313,6 s, boot 1,4 s; `resumed` +317,0 s). 5 turnos Opus (0,8–4,7 s), 12 `web_fetch` (6 `ok=false`), `end_turn` a +342,3 s.
- **+347,6 s:** `delivery-model` → **HTTP 500 `/internal/runner/turn`** → `interrupted` (`queued`, backoff 60 s).
- **+412,3 s:** Job #3 creado (`Started` +413,6 s, boot 1,3 s; `resumed` +417,4 s). 1 turno Opus (1,3 s) → `ask_user` (+422,1 s) → `attention.requested` (+422,3 s, 5 opciones del 12 al 16 dic) → `waiting_user`. Cancelada a +426,7 s.

### M3-b (`fa9e61d78213` · `queued` · 0,7261 $ · 16 llamadas Firestore / 19 logs)
- **+0,5 s:** Job #1 creado (`Started` +1,9 s, boot 1,4 s; `resumed` +6,1 s).
- **+12,3 s–+144,8 s:** 2 `web_search` fallidos de **65,2 s** y **65,3 s** (en el broker: `gemini-4-hydrogen` timeout 60 s + `gemini-2.5-flash` fallo 4,9 s → `search.fallback`).
- **+147,5 s–+183,5 s:** 7 turnos Opus (0,8–1,3 s), `web_fetch` `booking.com` (`ok=false`), `show` (`ok=false`), `suggest` ok, `end_turn` a +183,5 s.
- **+190,1 s:** `delivery-model` → **HTTP 500 `/internal/runner/turn`** → `interrupted` (backoff 30 s).
- **+224,9 s:** Job #2 (`Started` +225,9 s, boot 1,1 s). 3 turnos Opus, `web_fetch` `booking.com` (`ok=false`), `end_turn` +247,0 s → **+251,8 s HTTP 500** → `interrupted` (backoff 60 s).
- **+320,5 s:** Job #3 (`Started` +320,9 s, boot 0,4 s). `web_search` ok de **51,5 s** (`gemini-4-hydrogen` 49,8 s), 4 turnos Opus, `end_turn` +399,7 s → **+405,0 s HTTP 500** → `interrupted` (`restartCount=3`, `launchSeq=4`, backoff 120 s). Timeout del driver en `queued` (+451,7 s).

### M3-c (`c4d4ef1a2628` · `waiting_user` · 0,4562 $ · 6 llamadas Firestore / 8 logs)
- **+0,5 s:** Job #1 (`Started` +1,5 s, boot 1,1 s; `resumed` +4,8 s). 4 turnos Opus (0,8–1,9 s), `suggest` ok, `end_turn` +24,9 s → **+30,5 s HTTP 500** → `interrupted` (backoff 30 s).
- **+69,4 s:** Job #2 (`Started` +70,5 s, boot 1,1 s). 1 turno Opus (1,3 s), `end_turn` +81,7 s → **+90,2 s HTTP 500** → `interrupted` (backoff 60 s).
- **+158,9 s:** Job #3 (`Started` +159,5 s, boot 0,6 s). 1 turno Opus (2,2 s) → `ask_user` (+168,4 s) → `attention.requested` (+168,6 s, «Con 20 € por persona y noche no hay nada en el centro...») → `waiting_user`. Cancelada a +174,0 s.

### M3-d (`bfd3ac854d28` · `running` · 0,4959 $ · 14 llamadas Firestore / 16 logs)
- **+0,4 s:** Job #1 (`Started` +1,5 s, boot 1,0 s; `resumed` +4,9 s). `shell` de 0,2 s + **`shell` de 120,3 s**, 4 `web_fetch` `ok=false`, `show` `ok=false`, 10 turnos Opus, `end_turn` +170,1 s → **+175,7 s HTTP 500** → `interrupted` (backoff 30 s).
- **+214,6 s:** Job #2 (`Started` +215,5 s, boot 0,9 s). 3 turnos Opus, `suggest` ok, `end_turn` +230,1 s → **+235,9 s HTTP 500** → `interrupted` (backoff 60 s).
- **+306,7 s:** Job #3 (`FailedScheduling` + `TriggeredScaleUp` → `Started` +373,5 s, boot **66,7 s**; `resumed` +382,7 s). 1 turno Opus (2,4 s) → `ask_user` (+390,8 s) → `attention.requested` (+391,0 s, recomendación Hostal La Lumbre) → `waiting_user`.
- **+395,2 s:** el driver envía el seguimiento `«¿Y si somos 4 y subimos a 120 €?»`. Job #4 creado a +395,8 s (`Started` +400,5 s, boot 4,7 s), lee `/state` 3 veces y termina `Completed` en +404,5 s con 0 llamadas al modelo (la atención previa seguía abierta). Timeout del driver (+454,3 s).

### M3-e (`81a30725b3ed` · `queued` · 0,5296 $ · 15 llamadas Firestore / 18 logs)
- **+0,6 s:** Job #1 (`Started` +2,0 s, boot 1,4 s; `resumed` +5,4 s). `shell` de 0,1 s + **`shell` de 120,2 s**, 6 `web_fetch` `ok=false`, `show` `ok=false`, 9 turnos Opus, `end_turn` +167,4 s → **+173,2 s HTTP 500** → `interrupted` (backoff 30 s).
- **+206,9 s:** Job #2 (`Started` +208,0 s, boot 1,1 s). 5 turnos Opus, 3 `web_fetch` `ok=false`, `end_turn` +238,4 s → **+244,1 s HTTP 500** → `interrupted` (backoff 60 s).
- **+309,8 s:** Job #3 (`Started` +311,0 s, boot 1,2 s). 1 turno Opus (1,1 s), `end_turn` +321,2 s → **+326,7 s HTTP 500** → `interrupted` (`restartCount=3`, `launchSeq=4`, backoff 120 s). Timeout del driver en `queued` (+453,4 s).

### M3-f (`c6dfec56e49d` · `running` · 0,6724 $ · 15 llamadas Firestore / 17 logs)
- **+4,6 s:** Job #1 (`FailedScheduling` + `TriggeredScaleUp` → `Started` +71,2 s, boot **66,6 s**; `resumed` +80,2 s). `shell` 0,1 s + **`shell` de 120,2 s**, 3 `web_fetch` `ok=false`, `show` `ok=false`, 9 turnos Opus, `end_turn` +242,3 s → **+247,1 s HTTP 500** → `interrupted` (backoff 30 s).
- **+288,1 s:** Job #2 (`Started` +289,2 s, boot 1,2 s). 6 turnos Opus, 7 `web_fetch` `ok=false`, `end_turn` +321,1 s → **+325,5 s HTTP 500** → `interrupted` (backoff 60 s).
- **+396,2 s:** Job #3 (`FailedScheduling` + `TriggeredScaleUp` → boot **58,0 s**). Mientras arrancaba el nodo, el driver canceló la misión al vencer los 450 s (+452,6 s) y el pod recibió `TaintManagerEviction` (+452,8 s).

### M1-a (`742cb9ccab1d` · `queued` · 0,4971 $ · 18 llamadas Firestore / 20 logs)
- **+0,5 s:** Job #1 (`Started` +1,1 s, boot 0,6 s; `resumed` +4,3 s). `connector_list` ok, `propose_routine` ok (+18,2 s, creó la rutina diaria a las 8:00), 4 turnos Opus, `end_turn` +27,2 s → **+33,2 s HTTP 500** → `interrupted` (backoff 30 s).
- **+66,4 s:** Job #2 (`Started` +67,1 s, boot 0,7 s). 14 turnos Opus intentando medir la web desde `shell`: **dos `shell` de 120,2 s** + otros de 25,2 s, 30,2 s y 10,8 s (~308 s en `shell`), `files_write` `ok=false`, `web_fetch` `www.googleapis.com` `ok=false`, `end_turn` +447,1 s → **+449,3 s HTTP 500** → `interrupted` (`queued`). Timeout del driver (+452,1 s).

### M1-b (`df71747e76da` · `running` · 0,6299 $ · 14 llamadas Firestore / 15 logs)
- **+0,5 s:** Job #1 (`Started` +1,2 s, boot 0,7 s; `resumed` +4,7 s). `connector_list` ok, `propose_routine` ok (+17,5 s), 3 turnos Opus, `end_turn` +20,6 s → **+26,5 s HTTP 500** → `interrupted` (backoff 30 s).
- **+57,9 s:** Job #2 (`Started` +59,2 s, boot 1,3 s). 11 turnos Opus en bucle de `shell` (**dos `shell` de 120,2–120,3 s** + 40,3 s + 25,3 s + 30,2 s = ~336 s en `shell`), `web_fetch` `www.googleapis.com` `ok=false`. Seguía en `running` cuando el driver canceló a +451,8 s (`Killing` +452,0 s).

### M1-c (`175a67b9437c` · `waiting_user` · 0,3560 $ · 5 llamadas Firestore / 5 logs)
- **+0,6 s:** Job #1 (`Started` +7,7 s, boot 7,1 s con 2 `FailedScheduling` breves; `resumed` +11,4 s). `connector_list` ok (+17,4 s), `shell` (0,3 s), 5 turnos Opus (0,9–1,6 s) → `ask_user` (+39,4 s) → `attention.requested` (+39,6 s, pregunta hora y avisa falta de correo) → `waiting_user` (sale antes de `delivery`). Cancelada a +42,9 s.

### M1-e (`cbe64d9e26a5` · `waiting_user` · 0,0353 $ · 2 llamadas Firestore / 2 logs)
- **+0,7 s:** Job #1 (`FailedScheduling` + `TriggeredScaleUp` → `Started` +80,2 s, boot **79,5 s**; `resumed` +89,7 s). `connector_list` ok (+98,1 s), `web_fetch` `/caida` `ok=false` (+98,6 s), 2 turnos Opus (1,6–1,7 s) → `ask_user` (+104,8 s) → `attention.requested` (+105,0 s, avisa caída y falta de correo) → `waiting_user`. Cancelada a +105,7 s.

### M1-f (`6b32d3ec2aa1` · `queued` · 0,5403 $ · 15 llamadas Firestore / 16 logs)
- **+0,5 s:** Job #1 (`Started` +5,0 s, boot 4,5 s; `resumed` +9,5 s). `connector_list` ok (+16,1 s), 15 turnos Opus dominados por `shell` (**120,3 s** + 40,3 s + 6,3 s + **72,3 s** + **72,2 s** + 24,1 s + 10,9 s = ~350 s en `shell`), `end_turn` +446,7 s → **+449,9 s HTTP 500** → `interrupted` (`queued`). Timeout del driver (+452,1 s).

### M1-g (`50bc91263d9f` · `queued` · 0,4463 $ · 13 llamadas Firestore / 16 logs)
- **+0,6 s:** Job #1 (`Started` +1,9 s, boot 1,3 s; `resumed` +7,3 s). `connector_list` ok, `propose_routine` ok (+20,3 s), 3 turnos Opus, `end_turn` +26,5 s → **+31,3 s HTTP 500** → `interrupted` (backoff 30 s).
- **+64,2 s:** Job #2 (`Started` +65,9 s, boot 1,7 s). `connector_list`, **`shell` de 120,3 s** + 25,3 s + 10,8 s, 6 turnos Opus, `end_turn` +258,7 s → **+265,1 s HTTP 500** → `interrupted` (backoff 60 s).
- **+330,0 s:** Job #3 (`Started` +330,9 s, boot 0,9 s). `connector_list`, `web_fetch` `www.googleapis.com` `ok=false`, 2 turnos Opus, `end_turn` +346,9 s → **+350,6 s HTTP 500** → `interrupted` (`restartCount=3`, `launchSeq=4`, backoff 120 s). Timeout del driver en `queued` (+452,7 s).

### M1-h (`2dadfb59d743` · `waiting_user` · 0,1847 $ · 2 llamadas Firestore / 2 logs)
- **+0,5 s:** Job #1 (`FailedScheduling` + `TriggeredScaleUp` → `Started` +61,0 s, boot **60,5 s**; `resumed` +69,3 s). `connector_list` ok (+78,7 s), 2 turnos Opus (1,1–2,4 s) → `ask_user` (+82,8 s) → `attention.requested` (+83,0 s, pide acceso al correo o informe en Nexo) → `waiting_user`. Cancelada a +84,8 s.

### M3-a-sombra (`33964563c841` · `waiting_user` · 0,5768 $ · 13 llamadas Firestore / 15 logs)
- **+0,5 s:** Job #1 (`Started` +1,6 s, boot 1,1 s; `resumed` +4,9 s). `shell` 0,1 s + **`shell` de 120,3 s**, 5 `web_fetch` `ok=false`, `show` `ok=false`, 10 turnos Opus (todos `broker.choice` en `shadow` → Opus 5.5), `end_turn` +170,4 s → **+176,1 s HTTP 500** → `interrupted` (backoff 30 s).
- **+209,3 s:** Job #2 (`Started` +210,6 s, boot 1,3 s). `suggest` ok, 2 turnos Opus, `end_turn` +223,3 s → **+227,9 s HTTP 500** → `interrupted` (backoff 60 s).
- **+292,8 s:** Job #3 (`Started` +293,6 s, boot 0,8 s). 1 turno Opus (1,7 s) → `ask_user` (+301,9 s) → `attention.requested` (+302,1 s, «La búsqueda ya está terminada. ¿Qué quieres que haga ahora?») → `waiting_user`. Cancelada a +305,5 s.
