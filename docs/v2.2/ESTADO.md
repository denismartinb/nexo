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
| P00 Base | 🟨 | Hecho: base R4 + 58 + 60, `router.ts` y su prueba en `packages/contracts` y en el CI (job `runner`). Falta: `npm run setup` único en la raíz, tabla del estado de cada PR v2.1 (fichas 01–16) frente a esta base, pasar el e2e |
| P01 Evaluación real | ⬜ | Necesita dev19 y tope de gasto acordado |
| P02 Banderas | ⬜ | |
| P03 Registro y precios | ⬜ | |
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
