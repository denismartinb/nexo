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
| P01 Evaluación real | ⬜ | Necesita dev19 y tope de gasto acordado |
| P02 Banderas | ✅ | `services/api/flags.ts`: 10 banderas del plan (`engine.runner`, `broker.multi`, `verify.block`, `router.shadow`, `router.live`, `email.self`, `routine.unattended`, `apps.publish`, `apps.data`, `team.live`), modos `off`/`shadow`/`on`, todas apagadas por defecto. Precedencia: `NEXO_FLAGS_KILL` › usuario › global (Firestore `nexo_user_flags_v1`) › `NEXO_FLAGS` › defecto. Caché de 10 s; Firestore caído nunca enciende nada. `gate()` ejecuta la sombra aparte y la registra (`flag.shadow`) sin cambiar el resultado. `GET /v1/me/flags`, `PATCH /v1/flags` solo para el dueño. Exportar y borrar la cuenta incluyen las banderas. 7 pruebas en `flags.test.ts`. Aún no hay ninguna bandera conectada al agente: cada PR conecta la suya |
| P03 Registro y precios | ✅ | Una tabla de precios: `MODELS` de `router.ts` (las de `config.ts` y `runner/budget.ts` estaban con precios de la generación anterior: Opus a 5/25 $ en vez de 4/20 $). Evento `model.call` por respuesta del modelo en el Runner (modelo, esfuerzo pedido o `default`, tokens, caché, latencia hasta cabeceras, `stop_reason`, reintentos del SDK por `x-stainless-retry-count`, coste) guardado en el recibo del turno y en Cloud Logging; llamadas fallidas también se registran. La búsqueda Gemini registra su llamada con la tarifa de búsqueda. Recibo por modelo en la misión (`receipts`). Pruebas: U-C1 (`model-calls.test.ts`), I-B1 (`runner.test.ts`), `usage-receipts.test.ts`, `search-log.test.ts`. Pendiente fuera de P03: Legacy sigue con sus tarifas por entorno (`NEXO_VERTEX_RATES`) hasta quedar en solo lectura en P05; el campo `thread` vale `mision` hasta P25; el panel de coste pasa a P27 |
| P04 Modelos | ⬜ | Cuota de Fable y alta de Sonnet las pide Denis |
| P05 Runner por defecto | ⬜ | |
| P06 Broker multimodelo | ⬜ | |
| P07 Fiabilidad | ⬜ | |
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
  - **Bloqueo para P01:** el tope de gasto en dev19 no está fijado (el mensaje de arranque dejó el marcador «[PON AQUÍ EL TOPE…]»). No se gasta nada en dev19 hasta que Denis lo fije.
