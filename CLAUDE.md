# Nexo · guía para quien implementa

Nexo es un agente personal: recibe un encargo, trabaja aunque cierres la web y pide OK antes de actuar fuera. Dueño y único usuario por ahora: Denis. Todo el texto de producto y los commits van en español.

## Qué se está construyendo

La versión 2.2. El plan manda sobre cualquier otra nota del repo:

1. `docs/v2.2/PLAN-DE-ACCION.md`: decisiones, arquitectura de destino, 33 PR (P00–P32) en 8 hitos y reglas.
2. `docs/v2.2/PLAN-DE-PRUEBAS.md`: qué prueba cada PR y los criterios de salida.
3. `docs/v2.2/ESTADO.md`: por dónde vamos. **Actualízalo en el mismo commit que cierra cada PR.**
4. `docs/v2.2/AUDITORIA-R2.md`: por qué (hallazgos con archivo:línea). Las líneas son del tag `fable-v21-r2-2026-12-07`; esta rama parte de R4, así que busca por símbolo, no por número.
5. `docs/v2.2/funcionalidades/`: fichas de interfaz 01–16 y la 17 (enrutador y equipo). `docs/v2.2/PREGUNTAS-ABIERTAS.md`: decisiones con su valor por defecto.

## Mapa

| Ruta | Qué es |
|---|---|
| `apps/web` | Web Brisa (React, Vite, PWA). `src/brisa/` es Inicio y la misión |
| `services/api` | API, motor **Legacy** (`engine.ts`), rutinas, conectores, email |
| `services/runner` | Motor **Runner** (Claude Agent SDK): `runner.ts`, `broker.ts`, `vertex.ts`, `session.ts` |
| `services/projects`, `workspace`, `browser-worker`, `pdf-renderer` | Apps generadas, espacio de trabajo, navegador, PDF |
| `packages/contracts` | Tipos y funciones puras compartidas. `src/router.ts` es el contrato del enrutador y del equipo de modelos (v2) |
| `evals` | Batería actual (30 encargos sintéticos). P01 la sustituye por una real |
| `infra` | Terraform (dev19 = `mov-dev19`) |

## Comandos

Node 24 (`.nvmrc`; en este contenedor está en `/opt/node24/bin`). La raíz solo orquesta: cada paquete conserva su lockfile.

```sh
npm run setup                                 # npm ci de los 11 paquetes + compilación de contratos y web
npm test                                      # L0 + L1: reglas propias, secretos, tipos y unitarias (--no-browser para saltar los que usan Chromium;
                                              #   con NEXO_CHROMIUM=/opt/pw-browsers/chromium corren también navegador y PDF)
npm run check:rules                           # reglas propias; la deuda vive en scripts/check-rules.mjs con su PR
npm run audit                                 # vulnerabilidades altas de producción
NEXO_CHROMIUM=/opt/pw-browsers/chromium npm run test:e2e   # Playwright con el Chromium preinstalado; no lo reinstales
```

Arranque local sin credenciales: ver `README.md` (`NEXO_MODEL=scripted`).

## Reglas que no se negocian

- Nada se da por hecho sin un verificador a favor. Si no aprueba: escalar y, después, «Necesito algo». Nunca aceptar por agotamiento.
- Ninguna expresión regular decide el destino de un encargo; solo da una pista.
- Cada llamada a un modelo lleva modelo y esfuerzo explícitos, pasa por la lista permitida y deja registro con coste. Una sola tabla de precios: `MODELS` en `packages/contracts/src/router.ts`.
- No se reanuda una sesión con otro modelo: cambio de modelo = hilo nuevo con traspaso escrito.
- Email sin OK solo al propio usuario, con el destinatario fijado en el servidor. Pagar, publicar, borrar y enviar a terceros, siempre con OK.
- Lo nuevo que cambia el comportamiento del agente nace detrás de una bandera y primero en sombra (verificador, enrutador, equipo).
- Todo dato nuevo: usuario propietario, caducidad y ruta de exportación y borrado.
- No imitar marcas reales en la interfaz ni en las apps generadas.

## Límites de esta sesión

- Las ramas `devin/*`, sus PR y sus despliegues (`v21-r2`, `r3`, `r4`, colecciones `agente_r*_`) son de otra sesión: se leen, no se tocan.
- Pruebas reales contra dev19 (Vertex, Firestore, Cloud Run): solo con autorización expresa de Denis en la conversación, y con tope de gasto acordado.
- Modelos medidos en dev19 el 7-dic-2026: Opus 5.5 y Haiku 5.5 responden; Fable 5.2 sin cuota (429); Sonnet 5.5 sin activar (404); Gemini 4 (Carbon, Neon, Hydrogen, Argon) responde solo en `global`. El código debe funcionar con lo disponible y mejorar solo cuando haya más (`available` en `PolicyCtx`).
