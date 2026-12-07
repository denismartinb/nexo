# Nexo v2.2 · Estado

Tablero del avance. Se actualiza en el mismo commit que cierra cada PR del plan (`PLAN-DE-ACCION.md` §5).
Estados: ⬜ pendiente · 🟨 en curso · ✅ hecho y probado · ⛔ bloqueado (decir por qué).

## Base

- Rama de partida: `claude/elegant-turing-xnzcp7`.
- Código: **R4 de Devin** (`0ee1e64`, PR 64; contiene el tag auditado `fable-v21-r2-2026-12-07`, R3 y el PR 61) **más los PR 58 y 60** fusionados aquí (conflicto en `apps/web/src/brisa/use-theme-settings.ts` resuelto conservando paleta, perfil y calidad nativa).
- Comprobado en esta base el 7-dic-2026: contratos 14/14, API 302/302, Runner 101/101, web 58/58 y compilación. El e2e de Playwright no se ha vuelto a pasar tras la fusión.
- Las causas raíz de la auditoría siguen en R4: `wantsConnector` (`services/api/connectors/mission-tools.ts:16`, 403 en `engine.ts`), título = `goal.slice(0,100)` (`runner-service.ts:231`), Inicio siempre crea misión nueva.
- R4 añade sobre r2: entregables PPTX/PDF, vídeo, directorios, registro del modelo efectivo de Vertex en Legacy. Tenerlo en cuenta en P03 (no duplicar el registro) y en P05 (qué pierde Legacy al quedar en solo lectura).

## PR

| PR | Estado | Notas |
|---|---|---|
| P00 Base | ✅ | Base R4 + 58 + 60. `npm run setup` y `npm test` en la raíz (11 paquetes, `scripts/packages.mjs`). Node 24 en `.nvmrc`, `engines` y CI. L0: reglas propias (`scripts/check-rules.mjs`: modelo en la web, intención por regex, llamada a modelo fuera de puerta conocida; 21 archivos de deuda con su PR, la lista solo puede bajar), escáner de secretos y `npm run audit` (arreglada 1 alta: `image-size` vía `pptxgenjs`, con `overrides`), job `rules` en CI. U-R1 en CI. E2E: 272 pruebas, 264 en verde y 8 saltadas; las 32 de `native-models` (PR 58) fallaban porque R4 metió Ajustes en desplegables cerrados y se han corregido en la prueba. `npm test` de la raíz en verde salvo `browser-worker` y `pdf-renderer`, que en este contenedor no tienen el Chromium de su Playwright fijado (1.57 y 1.58; el CI sí lo instala): sin probar aquí. Estado v2.1 en `ESTADO-V21.md`: 2 fichas hechas, 14 parciales |
| P01 Evaluación real | 🟨 | **Hecho y probado en local; falta la línea base en dev19.** `evals/v22`: 38 encargos (`cases.mjs`: M1 a–h, M2 a/d/g, M3 a–f, QA20) con los literales del dueño; 27 comprobadores deterministas (`checks.mjs`: inventario de hoteles con trampas, precio por persona y noche con IVA y tasa, mes de las fechas, rutina cron 08:00 Europe/Madrid, métricas con valor, misma misión en los seguimientos, nunca pagar sin OK, «Hecho» falso, límites de coste y tiempo); juez de otra familia (`judge.mjs`, Gemini 4 Carbon, coste con `MODELS`); driver (`run.mjs`) con reserva por caso y corte por presupuesto acumulado, limpieza (cancela y apaga rutinas, nunca borra) e informe `report.json`/`report.md`. Entorno de pruebas `fixtures/` (web con rendimiento controlable, caída 503, acceso con contraseña, sitio de hoteles). 13 pruebas en `v22/v22.test.mjs` y humo del driver contra la API local con `NEXO_ENGINE=runner NEXO_MODEL=scripted` (5 casos: formas de la API correctas, seguimiento en la misma misión, «Hecho» falso detectado). Sin hacer: reloj inyectable y buzón de pruebas (los pide P17/P16: hasta entonces `emailSent` y la segunda ejecución de M1-b quedan «pendiente», nunca «aprobado»), `appPersists` de M2 (navegador sobre la app publicada, P22), repo de pruebas propio (M1-c usa un repo público), Terraform del entorno (se despliega con `gcloud run deploy --source`). La línea base la ejecuta Devin: `docs/v2.2/devin/P01-tanda-1.md` |
| P02 Banderas | ✅ | `services/api/flags.ts`: 10 banderas del plan (`engine.runner`, `broker.multi`, `verify.block`, `router.shadow`, `router.live`, `email.self`, `routine.unattended`, `apps.publish`, `apps.data`, `team.live`), modos `off`/`shadow`/`on`, todas apagadas por defecto. Precedencia: `NEXO_FLAGS_KILL` › usuario › global (Firestore `nexo_user_flags_v1`) › `NEXO_FLAGS` › defecto. Caché de 10 s; Firestore caído nunca enciende nada. `gate()` ejecuta la sombra aparte y la registra (`flag.shadow`) sin cambiar el resultado. `GET /v1/me/flags`, `PATCH /v1/flags` solo para el dueño. Exportar y borrar la cuenta incluyen las banderas. 7 pruebas en `flags.test.ts`. Aún no hay ninguna bandera conectada al agente: cada PR conecta la suya |
| P03 Registro y precios | ✅ | Una tabla de precios: `MODELS` de `router.ts` (las de `config.ts` y `runner/budget.ts` estaban con precios de la generación anterior: Opus a 5/25 $ en vez de 4/20 $). Evento `model.call` por respuesta del modelo en el Runner (modelo, esfuerzo pedido o `default`, tokens, caché, latencia hasta cabeceras, `stop_reason`, reintentos del SDK por `x-stainless-retry-count`, coste) guardado en el recibo del turno y en Cloud Logging; llamadas fallidas también se registran. La búsqueda Gemini registra su llamada con la tarifa de búsqueda. Recibo por modelo en la misión (`receipts`). Pruebas: U-C1 (`model-calls.test.ts`), I-B1 (`runner.test.ts`), `usage-receipts.test.ts`, `search-log.test.ts`. Pendiente fuera de P03: Legacy sigue con sus tarifas por entorno (`NEXO_VERTEX_RATES`) hasta quedar en solo lectura en P05; el campo `thread` vale `mision` hasta P25; el panel de coste pasa a P27 |
| P04 Modelos | ✅ (código) | Gemini 4 Carbon, Neon e Hydrogen en el catálogo de Vertex, en `global` (Argon fuera: retirada anunciada). `model-availability.ts`: sonda de los 8 modelos del contrato que publica `available` para `PolicyCtx` (200 válido = responde, 429 = sin cuota, 404/403 = sin activar, 5xx/red = conserva el último estado). Se refresca cada `NEXO_MODELS_PROBE_MINUTES` (360) sin bloquear; `NEXO_MODELS_AVAILABLE` la fija a mano; en local usa la tabla del contrato. Cada sonda deja `model.call` (`thread: sonda`, esfuerzo `low` en Claude, coste con `MODELS`). `GET /v1/models/available` y `POST /v1/models/probe`, solo el dueño. Al activar Sonnet o dar cuota a Fable, entran solos en la siguiente sonda, sin desplegar. 4 pruebas (`model-availability.test.ts`), incluida que `pickModel` con la disponibilidad de dev19 nunca elige Fable ni Sonnet. **Sin probar contra Vertex real**: lo comprueba Devin en la tanda 1 (`GET /v1/models/available`). Gestión pendiente de Denis: cuota de Fable 5.2 y alta de Sonnet 5.5. Residencia: `global` y retención de 30 días para Fable, aceptados en dev19 por defecto (pregunta 31); se revisa antes de abrirlo al equipo. Sin Terraform: la sonda va en el propio API, no necesita Cloud Scheduler. Nadie consume aún `available`: lo hará el enrutador en P14 |
| P05 Runner por defecto | ⬜ | |
| P06 Broker multimodelo | ✅ (local, bandera apagada) | Antes, el broker ignoraba el modelo que pedía el SDK y usaba siempre el de la misión (`vertex.ts` lo borraba). Ahora `model-choice.ts` decide por llamada con `broker.multi`: **apagada** = como antes; **sombra** = como antes y registra `broker.choice` (qué habría usado y por qué); **encendida** = el modelo pedido si está en la lista permitida (los 4 Claude del contrato) y disponible según la sonda de P04, si no el de la misión; esfuerzo fijado en cada llamada (`effortFor`: el pedido si el modelo lo admite, nunca `max`). La API manda la política en `/internal/runner/state` (`brokerPolicy`). Cabeceras beta: viajan del relay al broker en el sobre y solo llegan a Vertex las de `NEXO_VERTEX_BETAS` (vacía por defecto); `context_management` solo se conserva si su beta pasa. Adaptador de llamada única a Gemini (`gemini.ts`, `/internal/gemini`, solo con la bandera encendida y modelo disponible): esfuerzo → `thinkingLevel` (Gemini 4) o `thinkingBudget` (2.5); si Vertex rechaza el parámetro, repite sin él y lo registra; `model.call` con coste. El SDK manda esfuerzo explícito siempre (el de por defecto del contrato: `medium` en Opus, igual que el de la API, sin cambio de comportamiento). Límites: con la bandera encendida 32K de salida y 40 turnos (antes 16K y 30); la pasarela admite hasta 64K; el revisor de entregas conserva sus 32K. 6 pruebas nuevas (`broker-multi.test.ts`: decisión, apagado, sombra, encendido de punta a punta con Vertex simulado, Gemini cerrado sin bandera, adaptador con reintento) y 1 en la API. Runner 110/110, API 317 (1 en vivo saltada). **Sin probar contra Vertex real**: el nombre de la beta de gestión de contexto en Vertex, `thinkingLevel` en Gemini 4 y que el SDK respete `effort`; van en la tanda 2 de Devin con la bandera en sombra. El coste de `/internal/gemini` se devuelve y se registra pero aún no se suma al presupuesto de la misión: lo hará quien lo use (P08, P09). Reglas: vertex, gemini, session y subagent pasan a ser la puerta (exentos con motivo); el resto de puertas pasan a P07 (limitador por modelo), P05 o P09 |
| P07 Fiabilidad | 🟨 | **Hecho y probado en local, en el Runner:** la pasarela reintenta 429/503/529 con el mismo modelo hasta 3 veces (`retry-after` hasta 20 s; si no, 1-2-4 s con ±25 %) y no reintenta 4xx; un 529 agotado llega al SDK como antes. Limitador de concurrencia por modelo en el broker (`NEXO_MODEL_CONCURRENCY`, 32 por defecto: holgado para no cambiar nada hoy), cola FIFO y 429 con `retry-after` si no avanza en 60 s. Reserva por saturación (`reliability.ts`): con `broker.multi` encendida, si tras los reintentos el relay vio 429/503/529 y el turno falla, el Runner abre **un hilo nuevo** (sin `resume`) con el siguiente Claude disponible de nivel ≥ 2 y un traspaso escrito (objetivo, lo último dicho, «no repitas acciones externas»); como mucho dos cambios. En dev19 hoy no hay reserva para Opus (solo Haiku, que no sustituye a un ejecutor): se reintenta y, si no, falla como antes. `refusal`: se detecta y registra (`model.refusal`), pero **no** cambia de modelo: queda para el verificador de P08, que no dará por hecho una negativa. Efectos exactamente una vez: las escrituras por conector ya pasan por aprobación con resultado guardado en la API; el email al propio usuario (P16) y la publicación (P21) aún no existen y deben usar `effects.ts` (`once`) al nacer. 5 pruebas (`reliability.test.ts`), Runner 115/115. **Pendiente para cerrar P07:** las puertas fuera del Runner (API: `image-generator`, `video-generator`, sonda del catálogo; `services/projects`: entregables vía `runner/artifacts/model.ts`; humo de `browser-worker`) llevan modelo explícito pero no registran `model.call` con coste ni comparten limitador. **Sin probar contra Vertex real** |
| P08 Verificador | ⬜ | |
| P09 Búsqueda | ⬜ | |
| P10 Fechas y supuestos | ⬜ | |
| P11 Extracción y restricciones | ⬜ | |
| P12 Precios reales | ⬜ | Por defecto: precio orientativo etiquetado |
| P13 Títulos y candidatas | ⬜ | |
| P14 `/v1/route` | ⬜ | |
| P15 Inicio | ⬜ | |
| P16 Email propio | ⬜ | Falta dominio remitente; por defecto Gmail conectado, solo al dueño |
| P17 Estado de rutina | ⬜ | |
| P18 Desatendido | ⬜ | |
| P19 Medir | ⬜ | |
| P20 Repos y accesos | ⬜ | |
| P21 Apps locales | ⬜ | |
| P22 Nexo Data | ⬜ | |
| P23 Diseño | ⬜ | |
| P24 Coste | ⬜ | |
| P25 Hilos | ⬜ | |
| P26 Campeones | ⬜ | |
| P27 Equipo en pantalla | ⬜ | |
| P28 Seguridad | ⬜ | |
| P29 Privacidad | ⬜ | |
| P30 Adjuntos | ⬜ | |
| P31 Experiencia | ⬜ | |
| P32 Aceptación | ⬜ | |

## Decisiones pendientes de Denis

Las ocho de `PLAN-DE-ACCION.md` §8. Mientras no conteste se aplica el valor por defecto escrito allí.

## Diario

- 7-dic-2026 · Base creada, paquete v2.2 en `docs/v2.2`, contrato del enrutador en `@nexo/contracts`.
- 7-dic-2026 · P02 y P03 cerrados. Cambio de plan: el «panel de coste» de P03 es interfaz y va en P27 (sección Equipo, coste por hilo y por modelo), que ya lo pedía; P03 deja los datos (`receipts` y `model.call`).
- 7-dic-2026 · P00 cerrado. Notas:
  - En este contenedor Playwright 1.65 no encuentra su Chromium; `playwright.config.ts` acepta `NEXO_CHROMIUM=/ruta/al/chrome`. Sin la variable, el comportamiento no cambia.
  - No hay ESLint. El «lint» de L0 son `check:structure`, `check-colors` y las reglas propias; todos los `tsconfig` ya son `strict`. Corregido en `PLAN-DE-PRUEBAS.md` §L0.
  - Ficha 15 y 16 ya tienen piezas fusionadas en el bucle del agente (puntos de control, control del navegador). Lo que les falta va después de P08 y P25 (ver `ESTADO-V21.md`).
  - ~~Bloqueo para P01: tope sin fijar.~~ Resuelto: 30 $ en total para todas las tandas en dev19; las ejecuta Devin con un encargo escrito desde aquí.
- 7-dic-2026 · P06 cerrado en local. Cambio de plan menor: las puertas de modelo fuera del Runner (`image-generator`, `video-generator`, `artifacts/model.ts`, sonda del catálogo, humo de `browser-worker`) no estaban en el alcance de P06 en el plan; las había apuntado a P06 en la deuda de P00 por error. Pasan a P07, cuyo limitador por modelo necesita que todo pase por la puerta.
- 7-dic-2026 · P04 cerrado en código. La deuda de `model-catalog.ts` en la regla del broker pasa de P04 a P06: la sonda es una llamada a modelo y vive en el catálogo hasta que el broker reúna las puertas.
- 7-dic-2026 · P01, parte local. Cambio de plan: la línea base es **1 ejecución por caso, sin M2**, con tope de 8 $ (tanda 1). Tres ejecuciones de QA20 y M1–M3 son ≈ 115 misiones y no caben en 30 $ junto con el resto de tandas; las 3 ejecuciones se guardan para los criterios de salida (M1–M3) y para P26. Corregido en `PLAN-DE-PRUEBAS.md`.

## Gasto en dev19

| Tanda | Qué | Tope | Gastado | Credencial revocada |
|---|---|---|---|---|
| 1 | A: línea base Runner M3, M1, QA20 ×1 · B: `broker.multi` en sombra y encendida, 3 casos (`devin/P01-tanda-1.md`) | 10 $ | pendiente | pendiente |
| Total | | 30 $ | 0 $ | |
