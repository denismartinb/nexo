# Plan de trabajo · Nexo v2.1

22 bloques, en este orden. **Implementa directamente la forma v2.1**: cuando un bloque v2 tenga su sustituto v2.1, construye solo el v2.1. Por ejemplo, no hagas la pantalla Subagentes ni la píldora negra para quitarlas luego.

Requisito previo (de `nexo-plan.zip`): **F0** (repo, CI, despliegue a mov-dev19) y **F1** (bucle de agente con herramientas y stream SSE). Si F1 no está, empieza por ahí: C, D, E y L dependen de él.

| # | PR | Qué entrega | Leer | Depende de |
|---|---|---|---|---|
| 0 | **Contratos** | `packages/contracts/src/v2.ts` y `v21.ts` + tests de todas las funciones puras | `contracts/`, «Aceptación» de cada ficha | — |
| 1 | **V2-A · Tema y base** | Tokens de las 6 combinaciones, `data-palette`/`data-theme` sin parpadeo, lint de colores, Storybook con 6 temas, job visual | SPEC §0–1, `tokens-v2.css` | 0 |
| 2 | **V21-A · Liquid Glass y nativo** | `glass.css`, `Glass`, `Lens`, hojas con vaul, muelles, hápticos, View Transitions, PWA | ficha 01 | 1 |
| 3 | **V2-C · Perfil** | Foto, nombre, color, modo, ajustes | SPEC §3 | 2 |
| 4 | **V21-B · Inicio y Misiones** | Héroe, «Necesita tu OK» accionable, Novedades, Rutinas, Recordatorios, pestañas con lente, `/misiones` con filtros, papelera con Deshacer | fichas 02 y 03, SPEC §2 y §4 (Chats → Misiones) | 2 |
| 5 | **V21-C · Misión en 4 niveles** | `set_display`, `plan_set`, `line_update`, `suggest`, `ask_user`, `report_progress`; respuesta, línea, ficha y plan; redirecciones de lo retirado | fichas 04 y 14, `FUNCIONALIDADES.md` §1 | 0, F1 |
| 6 | **V21-D · Fichas** | Plantillas viaje, compra, trámite, evento, informe y genérica | ficha 05 | 5 |
| 7 | **V2-F + V21-E · Rutinas y borde vivo** | `propose_routine`, planificador, camino rápido de métricas, `shouldNotify`, Web Push, Editar rutina, de misión a rutina, borde vivo | fichas 06 y 07, SPEC §7, `FUNCIONALIDADES.md` §3 | 4, 5 |
| 8 | **V21-L · Misiones largas** | Bucle por turnos con `MissionCheckpoint`, `wait_until`, `milestone`, Cloud Tasks, OK con caducidad, «Mientras no estabas», silencio nocturno, tope de gasto, sección de Inicio | ficha 15 | 5, 7 |
| 8b | **V21-M · Navegador en directo y control** | `browser-worker`, vista en vivo WebRTC/JPEG, toma de control, códigos, guardián de intenciones, proxy sin telemetría, sesiones guardadas. **Corrige lo de `capturas/actual/`** | ficha 16 | 5, 8, F2 (navegador en GKE) |
| 9 | **V21-F · Visor de artefactos** | Visor común, versiones, compartir, chip de contexto, exportaciones (`ExportJob`) | ficha 08, SPEC §8 | 4 |
| 10 | **V21-G · PDF** | Servicio `pdf-renderer` (Paged.js + Chromium), 6 plantillas, vista previa paginada | ficha 09 | 9 |
| 11 | **V21-H · Documento** | TipTap + Yjs + Hocuspocus, presencia, propuestas de Nexo, tareas → recordatorios, exportar | ficha 10 | 9, 10 |
| 12 | **V21-I · Hoja** | Rejilla virtualizada, fórmulas en español, `sheet_apply`, Explícame, ExcelJS | ficha 11 | 9 |
| 13 | **V21-J · Lienzo** | react-konva, marcos, selección, `canvas_patch`, cursor de Nexo, variantes, exportar | ficha 12 | 9 |
| 14 | **V21-K · Galería de salidas** | Herramienta `show` y los 20 componentes | ficha 13 | 5 |
| 15 | **V2-H · Pulido** | Conteo de cifras, FLIP, movimiento reducido, escritorio (PREGUNTAS §6), pantallas de Ajustes | SPEC, PREGUNTAS §6–7 | todos |
| 16 | **Prueba real** | Las 20 misiones de `flujos/16-galeria-misiones.png` contra Opus 5.5 en Vertex (mov-dev19, `global`), con registro de turnos, coste y capturas | `ACEPTACION.md` | todos |

Bloques v2 que **no** se hacen por separado:
- **V2-B** queda dentro de V21-B.
- **V2-D** queda dentro de V21-B.
- **V2-E** se divide: su backend va en V21-C y su interfaz Subagentes se retira.
- **V2-G** queda dentro de V21-F.

Por eso son 18 PR, más los 4 absorbidos (22 bloques en total).

## Paralelismo
Con varias sesiones:
- **Sesión frontend:** 1 → 2 → 3 → 4 → 9 → 12 → 13.
- **Sesión backend:** 0 → 5 → 6 → 7 → 8 → 8b → 10 → 11.
- **Al final:** 14, 15 y 16.

Los PR 5–8b cambian el bucle del agente: **que no los toquen dos sesiones a la vez.**

## Definición de hecho (cada PR)
- CI en verde: tipos, lint (incluido «sin colores sueltos» y «sin `backdrop-filter` fuera de `glass.css`»), unitarias, e2e y comparación visual de las pantallas que toca.
- Historias de Storybook de todos los estados que aparecen en las láminas de su ficha, en Brisa claro y en un tema oscuro.
- Los criterios de **Aceptación** de su ficha, uno a uno, marcados en la descripción del PR.
- Textos literales del diseño en `apps/web/src/copy/es.ts`. Ninguna pantalla contiene «subagente», «agente», «worker», nombres de modelo ni rutas.
- Desplegado en mov-dev19 y probado al menos una vez con el modelo real si el PR toca el agente.
- Desviaciones (si las hay) con captura antes y después, y una fila nueva en `PREGUNTAS-ABIERTAS.md` si es una decisión.

## Ramas y PR
- Una rama por PR: `v21/<numero>-<nombre-corto>` (por ejemplo, `v21/08-misiones-largas`).
- PR pequeños y en orden, con la plantilla del repo si existe.
- No se fusiona nada que rompa el PR anterior.

## Fase v2.2 · De demo a producto

El plan de construcción completo está en **`PLAN-DE-ACCION.md`** (33 PR, P00–P32, en 8 hitos) y sus pruebas en **`PLAN-DE-PRUEBAS.md`**. El diagnóstico está en `AUDITORIA-R2.md`.

Orden respecto a v2.1:
- **P00–P08 (cimientos y motor fiable) van antes que cualquier PR v2.1 pendiente que toque el agente.**
- V21-L (misiones largas) y V21-M (navegador en vivo) van después de P08: comparten puntos de control y esperas.
- Los PR de interfaz v2.1 se intercalan por la sesión de frontend.
