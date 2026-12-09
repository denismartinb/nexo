# P19 y P20 en dev19 (más la repetición de P17 y P18) · 8 y 9 de diciembre de 2026

Sesión local de Claude Code de Denis, con su usuario de gcloud y sin claves de servicio. Colecciones `agente_v22_`. No se ha tocado nada de r2–r4, `agente_r*_`, `devin/*` ni `main`. P20 se hizo sin GitHub App (decisión de Denis): pasos 3, 4, 7 y 8; sin los 1, 2, 5 y 6.

## Entorno

- **Commit:** `d97ffbc` de `claude/zealous-mayer-ptvxdx`. Un solo despliegue (API, callbacks, broker y Runner) con Cloud Build desde `git archive`. La prueba de humo da «imports ok».
- **Imágenes:**
  - Runner y broker: `nexo-runner` / `nexo-v22-runner@sha256:52065781abcf0ac993392f29c3010adef2498a7865b90b2d7fb605fc37b30a4b` (etiqueta `v22-d97ffbc`). La ValidatingAdmissionPolicy `nexo-v22-runner-jobs` está fijada a ese digest.
  - API al desplegar: `nexo-v22-api@sha256:f2361857d86ff1fc60880b6818318a4bdb0105658b2bf4652df2b782334319e2` (revisiones `nexo-v22-api-00013-kzs` y `nexo-v22-callbacks-00015-prq`).
  - **API con parche de construcción**, desde el 9-dic a las 07:38 UTC: `nexo-v22-api@sha256:2606ec0457b72a03a25bd62a1914ac1df0bff71e1896b80019c96651ec57707c` (etiqueta `v22-d97ffbc-asuser`; revisiones `nexo-v22-api-00014-c2m` y `nexo-v22-callbacks-00016-nmd`). Ver «Parche».
- **Configuración** (sin secretos): igual que en la 1c. `NEXO_RUNNER_MISSION_BUDGET_CENTS=150`; el tope diario estuvo en 3500 y vuelve a 800 al cerrar (ver «Estado final»).
- **Clave de PageSpeed:** el clúster `nexo-autopilot` no tiene el complemento de Secret Manager, así que el broker no puede leer `nexo-pagespeed-key:latest` directamente. Decisión de Denis: crear un Secret de Kubernetes `nexo-v22-pagespeed` en `nexo-agente-v22-runner`, con la versión `latest` pasada por tubería desde Secret Manager. No se imprimió ni se guardó en disco. El broker la recibe como `NEXO_PAGESPEED_KEY` con `secretKeyRef`.
- **Banderas al empezar:** `measure.pagespeed` y `github.read` en `off` (default); `routine.state` y `routine.unattended` en `shadow`, como dejó la 1c (`flags-inicio.json`).

## Parche de construcción (`parche-asuser.diff`)

Las ejecuciones de una rutina a partir de la segunda nunca llegaban a correr. `POST /internal/routines/fire` en callbacks daba **401** en 13 ms (226 bytes) y Cloud Tasks lo reintentaba (`maxAttempts: 100`).

Causa:
- `services/api/automations.ts:402` (`processRoutine`) lee la misión anterior con `this.routines?.readMission(prior.missionId)` **fuera** de `asUser`.
- `readMission` (`services/api/services.ts:566`) hace `runner.read(requireUserId(), id)`.
- En callbacks no hay sesión, así que `user-context.ts:13` lanza 401 «Se requiere una sesión verificada.».
- La primera ejecución no tiene `prior.missionId` y pasa; la segunda y siguientes, no. El fallo ya estaba en `f55f7cd` (línea 399).

Se aplicó la regla de la 1c («apáñalo solo en la construcción»):

```diff
-    const previousMission = prior?.missionId ? await this.routines?.readMission(prior.missionId) : undefined
+    const previousMission = prior?.missionId ? await asUser({ uid: rule.userId, email: '' }, () => this.routines?.readMission(prior.missionId!)) : undefined
```

Solo afecta a la imagen de la API. El repo no se ha tocado. **Queda desplegada**: para volver a la imagen sin parche, redesplegar `nexo-v22-api@sha256:f2361857…` en los dos servicios.

## P19 · Medir con PageSpeed

`measure.pagespeed` se encendió solo para Denis.

### Paso 4, I-T1 real: «Mide el rendimiento de https://web.dev en móvil y escritorio»

- **Coste y llamadas:** misión completada por 0,26 $, con **una** llamada a `pagespeed` (`{"url":"https://web.dev","strategies":["mobile","desktop"]}`). El JSON completo está en `pagespeed-I-T1.json.txt`.
- **Tiempo de la herramienta:** 39,99 s (`measure.pagespeed`: `calls: 6`, `retries: 0`, `ok: true`).
- **Laboratorio (mediana de 3):**
  - Móvil: LCP 2552 ms, CLS 0,097, TBT 426 ms, TTFB 3 ms, puntuación 79.
  - Escritorio: LCP 978 ms, CLS 0,124, TBT 231 ms, TTFB 3 ms, puntuación 85.
- **Usuarios reales (p75):**
  - Móvil: LCP 3007 ms, CLS 0,01, INP 213 ms, TTFB 1721 ms, FCP 3010 ms.
  - Escritorio: LCP 2768 ms, CLS 0,07, INP 69 ms, TTFB 1423 ms, FCP 2150 ms.
- **La respuesta** separa la prueba de laboratorio de los visitantes reales y da INP de usuarios reales. Pero nombra las métricas con frases («Cuánto tarda en verse el contenido principal», «Rapidez al responder a clics y toques») en vez de LCP, CLS, TBT, TTFB e INP. Omite el CLS de laboratorio, que en escritorio era «mejorable» (0,124).
- **Observación:** el TTFB de laboratorio de 3 ms sale de la auditoría `server-response-time` (`services/runner/pagespeed.ts:40`), que mide desde los servidores de Google. Es posible con un CDN, pero no se parece al TTFB de usuarios reales.

### Paso 5, M1 con fixtures (`report.md`, 0,77 $)

`EVAL_CASES=M1-a,M1-b,M1-e,M1-h`, `EVAL_BUDGET_USD=1.2`.

**Desviación del comando de la 1c:** `EVAL_MISSION_CAP_USD=0.5` en vez de 1,5. Con 1,5 la reserva por caso no cabe en 1,2 $ y el driver no arranca nada (`evals/v22/run.mjs:78-79`). Es solo la reserva del driver; el tope real de cada misión sigue en 150 céntimos.

Resultado según el driver: 0/4. Mi lectura de cada caso en rojo:

| Caso | Driver | Lectura |
|---|---|---|
| M1-a | ✗ «Hecho» falso; métricas con valor: inp | **Falso negativo del corrector.** La respuesta da LCP 0,76 s / 0,21 s, CLS 0 / 0, INP «sin datos» con TBT 0 ms como aproximación, y tono «bueno». `evals/v22/checks.mjs:94` exige un dígito a ≤ 25 caracteres de la sigla, y la tabla pone «LCP (lo que tarda en verse el contenido principal) \| 0,76 s». |
| M1-b | ✗ igual | El mismo falso negativo. La respuesta da CLS 0,364 «malo» en móvil y 0,17 «mejorable» en escritorio, LCP 0,76 s / 0,20 s, INP sin datos con TBT, y tono acorde. **PageSpeed no reproduce el LCP ≥ 4 s** que el diseño de `/perf/malo` espera: solo el CLS malo. |
| M1-e | ✗ no informa de la caída | **Fallo de producto.** `/caida` responde 503 y PageSpeed devuelve `ok: true`, 100 puntos y LCP 784 ms. `services/runner/pagespeed.ts:101-102` solo marca «caída» si Lighthouse trae `runtimeError`. Con un 503 que sirve HTML, Lighthouse mide la página de error sin `runtimeError`. Habría que mirar también `lighthouseResult.runWarnings` (código de estado) o la auditoría `http-status-code`. La misión preguntó a qué hora enviar el informe. |
| M1-h | ✗ 0 métricas propuestas | Igual que en la 1c: antes de proponer métricas pide conectar el correo. Midió con `pagespeed`. |

### Paso 6, rutina «Mide LCP y CLS de <fixtures>/perf/bueno», dos ejecuciones

1. Opus, 0,35 $, PageSpeed 14,7 s; plan congelado y línea base.
2. Haiku, tope de 50 céntimos, 0,01 $, PageSpeed 13,7 s. Respuesta de `routine_record` completa en `routine_record-P19-e2.json`:
   - LCP móvil 756 ms: `rating: "bueno"`, `outsideNoise: false`, `alert: false`, `mean7 756`, `deltaPct 0`.
   - CLS móvil 0: `rating: "bueno"`, `outsideNoise: false`, `alert: false`.
   - Igual en escritorio. Speed Index móvil 756 frente a 1049 (−27,9 %): `outsideNoise: true`, `alert: false`, porque es una mejora.

### Paso 7

`measure.pagespeed` vuelve a `mode: null`, porque M1-e muestra que la herramienta da por buena una web caída. I-T1 y la rutina sí fueron bien.

## P20 · GitHub de solo lectura (sin GitHub App)

### Paso 3

`github.read` encendida solo para Denis. No hay variables de GitHub en la API.

### Paso 4, «Revisa github.com/microsoft/vscode: duración del último workflow de CI y último release»

- 0,21 $, con una llamada a `github_repo` (`{"repo":"microsoft/vscode"}`). El registro dice `"via":"anonimo"`. Respuesta completa en `github-paso4.json.txt`.
- **Release:** `1.149.1`, publicado el 2026-12-08T18:25:41Z, con enlace.
- **CI «Code OSS»:** la última ejecución (23:12:49Z) fue `cancelled` en 13 s; la mediana de 7 ejecuciones es de 395 s. La respuesta lo explica: la última cancelada no representa la duración, y la habitual es de 6 min 35 s.
- **Sin errores:** ningún 4xx/5xx de `/v1/github/*` ni de `/internal/runner/github`.

### Paso 7, rutina «Cada mañana a las 8 revisa github.com/microsoft/vscode: duración del último CI y último release, y mándame un email»

Una ejecución desatendida: Opus, esfuerzo `medium`, 0,64 $. `github.read` con `via: anonimo`.

Informe guardado con `routine_record`:
- **CI «Code OSS»:** correcto en 6 min 41 s (mediana de 9 ejecuciones: 9 min 0 s).
- **Otros flujos:** CodeQL en 11 min 49 s y Component Fixtures en 6 min 39 s.
- **Release:** 1.149.1 (8 dic, 18:25 UTC), con enlaces.
- **Email:** «no se ha enviado porque esta rutina no tiene ninguna cuenta de correo conectada», con el email propuesto.

El revisor la rechazó 3 veces por el email no enviado y la ejecución quedó `failed`, así que el `lastReport` visible es «La ejecución no terminó.».

### Paso 8, navegador en rutinas: no se pudo hacer

`nexo-v22-api` no tiene `NEXO_BROWSER_URL`: en v22 no hay navegador aislado (`browser.full` es falso, `services/api/services.ts:124` y `:537`). Sin él no hay sesión guardada ni `routine.login` ni `routine.browser_refused`. Habría que desplegar el browser-worker para v22, fuera de esta tanda. Tampoco hay ningún 4xx/5xx de `/internal/runner/browser`.

### Paso 9

`github.read` queda en `on` para Denis: la lectura de GitHub fue bien en los pasos 4 y 7. Lo que falló en el 7 es el email, no GitHub. No hay repo de prueba ni app que borrar.

## Repetición de P17 y P18 (presupuesto sobrante de la 1c)

### P17, paso 3 (`routine.state` en `on`), rutina «Entradas del blog de web.dev»

| Ejecución | Modelo, esfuerzo, presupuesto | Coste | Herramientas | Lista de misiones | Resultado |
|---|---|---|---|---|---|
| 1 | Opus, `high`, 150 | 0,54 $ | web_fetch ×5 (2 ✗), routine_record | no | completed; `routine_record` → `planFrozen: true`, serie y línea base (225 entradas, 18 de rendimiento) |
| 2 (manual, primero con 401; corre tras el parche) | Haiku, `high`, 50 | 0,02 $ | web_fetch ×2, routine_record, files_write, shell | no | **failed**: el revisor rechaza 3 veces (afirmaciones de verificación sin pruebas) |
| 3 (la programada de las 8:00 de Madrid, también tras el parche) | Haiku, `high`, 50 | 0,01 $ | web_fetch, routine_record | no | completed; `planFrozen: false`, `planKept: false`; comparaciones con `mean7`, `deltaPct`, `baseline` y `baselinePct` |

**Haiku siguió el plan.** Usó la misma fuente (`llms.txt`), los cuatro nombres de medida del plan y la regla del último slug. No buscó otras fuentes. No volvió a mandar plan, así que no aparece `planKept: true`. `verify.block` estaba apagada, así que no aplica lo de `writeCriteria`.

**Hallazgo:** `packages/contracts/src/metrics.ts:46` toma cualquier nombre con «rendimiento» como la puntuación de Lighthouse. Por eso «entradas_rendimiento_total = 18 entradas» sale con `rating: "malo"`, y lo mismo «articulos_rendimiento_detectados» en P18. Habría que tener en cuenta la unidad.

### P17, paso 4 (I-R4)

Instrucción editada («…y además resume las 10 últimas entradas del blog de web.dev con sus enlaces»), revisión 2.
- **Ejecución 1:** vuelve a planificar con Opus (150), 0,48 $, completed.
- **Ejecución 2:** Haiku (50), **0,014 $**, completed, con las 10 entradas y la comparación.
- **No llega al tope de 0,50 $**, así que no se forzó el gasto; la prueba local cubre ese camino.

### P17, paso 5

Rutina borrada: `DELETE` → 204 y `GET /v1/routines/<id>/state` → 404 «Rutina inexistente.».

### P18, paso 6

Con `routine.unattended` en `on`, rutina «…si hay algo sobre rendimiento, crea un evento en mi calendario para leerlo». `grants: ["gmail"]`; Gmail no está conectado y no hay calendario conectado.

| Ejecución | Modelo | Coste | ¿Esperó «Empezar» o respuestas? | ¿Creó el evento? | Tarjetas de aprobación | Resultado |
|---|---|---|---|---|---|---|
| 1 | Opus, 150 | 0,60 $ | no | no; lo deja propuesto en el informe (y un .ics) | ninguna | **failed** (3 rechazos del revisor: «no creó el evento») |
| 2 | Haiku, 50 | 0,01 $ | no; **`routine.unattended_answer`** con `choice: "unattended"` a las 09:24:04 | no; propuesto en el informe | ninguna | **failed** (3 rechazos del revisor) |

**Hallazgo:** en una ejecución desatendida, el revisor de entrega castiga justo lo que debe pasar: no actuar fuera de Nexo y dejarlo propuesto. Toda ejecución desatendida con una acción de escritura acabará `failed`. No se llamó a `connector_call`, así que no se ve el error de «no hago acciones fuera de Nexo» ni el de «no tiene permiso», porque no hay calendario conectado.

### Otros puntos de las rutinas

- **Captura en el móvil:** no hay. El navegador integrado no llega a nexo-v22-api (política de la organización).
- **Historia de la rutina:** `GET /v1/routines/<id>/runs` sigue en 500 por el índice compuesto que falta en `agente_v22_` (ver NOTAS de la 1c).

## Líneas de Cloud Logging pedidas

`registros-medir-github.txt` tiene todos los `measure.pagespeed` y `github.read`. **No hay** `routine.login` ni `routine.browser_refused`: el paso 8 no se pudo hacer. Los `routine.choice`, `routine.run` y `routine.unattended*` de cada ejecución están en `registros-*.json`.

## 4xx/5xx

- `/internal/pagespeed`, `/internal/runner/github`, `/internal/runner/browser` y `/v1/github/*`: ninguno. PageSpeed no dio ningún 429 ni 4xx: los 7 `measure.pagespeed` con `ok: true` y `retries: 0`.
- `POST /internal/routines/fire` → 401 (sin cuerpo en los registros de Cloud Run; el cuerpo es el de `user-context.ts:13`, «Se requiere una sesión verificada.»). Desde las 23:15:56 del 8-dic hasta las 07:27:42 del 9-dic, sobre todo reintentos de Cloud Tasks. Causa y parche arriba. Tras el parche, todo 204.

## Gasto

| Parte | $ |
|---|---|
| P19 paso 4 (I-T1) | 0,262 |
| P19 paso 5 (M1 ×4) | 0,77 |
| P19 paso 6 (rutina ×2) | 0,363 |
| P20 paso 4 | 0,212 |
| P20 paso 7 | 0,637 |
| **P19 + P20** | **2,24 $ de 3 $** |
| P17 repetido (5 ejecuciones) | 1,072 |
| P18 (2 ejecuciones) | 0,618 |
| **P17 + P18** (presupuesto sobrante de la 1c, 5,04 $) | **1,69 $** |
| **Total de la sesión desde el despliegue de d97ffbc** | **≈ 3,93 $** |

Las llamadas a PageSpeed y a GitHub no cuestan.

El documento de uso (`usageDays`) del usuario de Denis marca 25,65 $ el 8-dic UTC (23,91 $ al cerrar la 1c) y 2,15 $ el 9-dic UTC. Desde el cierre de la 1c suman 3,89 $, en línea con el total de arriba.

## Estado final

- **Banderas** (`GET /v1/me/flags`, abajo): `github.read` en `on` (user); `routine.state` y `routine.unattended` en `shadow` (user), como dejó la 1c; `measure.pagespeed` en `off` (default, tras `mode: null`); el resto en `off`.
- **Rutinas:** ninguna activa en `agente_v22_`. Las 5 rutinas de prueba se borraron. No hay ningún Job del Runner activo.
- **Tope diario:** de nuevo en 800 en `nexo-v22-api-00015-j57` y `nexo-v22-callbacks-00017-xkg`.
- **API:** sigue con la imagen parcheada (`v22-d97ffbc-asuser`). Broker y Runner en `v22-d97ffbc`.
- **Secret de Kubernetes `nexo-v22-pagespeed`:** se mantiene, porque el broker lo referencia con `secretKeyRef` y sin él el pod no arrancaría. Si se quiere retirar, primero hay que quitar la variable del Deployment.
- **Credenciales locales:** el proxy IAP está parado, `cred.json` borrado y las ADC revocadas (`gcloud auth application-default revoke`).
- **Pendiente para Denis:** quitar el cliente de escritorio `70678129241-g7vs0nh3q8lughu4fo7nqsf4jb2ndoq8` de `programmaticClients`. Hay que borrar las dos líneas de `~/iap-v22.yaml`, volver a aplicarlo con `gcloud iap settings set ~/iap-v22.yaml --project=mov-dev19 --resource-type=cloud-run --service=nexo-v22-api --region=europe-west1` y borrar el archivo. También borrar el JSON del cliente de `~/Downloads` y, si se quiere, el propio cliente en la consola.

## `GET /v1/me/flags` al cerrar

```json
[{"name": "engine.runner", "mode": "off", "source": "default"}, {"name": "broker.multi", "mode": "off", "source": "default"}, {"name": "verify.block", "mode": "off", "source": "default"}, {"name": "web.render", "mode": "off", "source": "default"}, {"name": "extract.matrix", "mode": "off", "source": "default"}, {"name": "dates.rule", "mode": "off", "source": "default"}, {"name": "router.shadow", "mode": "off", "source": "default"}, {"name": "router.live", "mode": "off", "source": "default"}, {"name": "email.self", "mode": "off", "source": "default"}, {"name": "routine.state", "mode": "shadow", "source": "user"}, {"name": "routine.unattended", "mode": "shadow", "source": "user"}, {"name": "github.read", "mode": "on", "source": "user"}, {"name": "measure.pagespeed", "mode": "off", "source": "default"}, {"name": "apps.publish", "mode": "off", "source": "default"}, {"name": "apps.data", "mode": "off", "source": "default"}, {"name": "team.live", "mode": "off", "source": "default"}]
```
