# Fase 0 · Sanear la base

**Objetivo:** dejar el repositorio en un estado en el que cada cambio posterior se pueda verificar solo. No añade funciones. Todo se hace sobre la rama `devin/1796515696-nexo-agente-ux`.

**Salida de fase:** CI verde en cada PR; los fallos conocidos de motor e interfaz corregidos con prueba; simulación fuera del bundle de producción; datos con `userId`.

---

## F0-01 · CI
- **Qué:** copiar `starter/.github/workflows/ci.yml` a la raíz y ajustarlo.
- **Trabajos:** `api` (npm ci, `npm run check`, `npm test`), `web` (npm ci, build, `npm test`), `workers` (pruebas de `browser-worker`, `claude-worker`, `workspace`), `terraform` (`fmt -check`, `init -backend=false`, `validate` en `infra/terraform`; el stack `cluster` solo `fmt` porque `kubernetes_manifest` necesita API server), `e2e` (ver F0-08).
- **Node:** fijar 24 con `.nvmrc` y `engines` en todos los `package.json`.
- **Aceptación:** una PR con un test roto falla; `main` protegido exige los cinco trabajos.

## F0-02 · Sacar el build y la simulación
- Borrar `prototype/dist/` del repo y añadirlo a `.gitignore`. El Dockerfile de la API ya construye la web: comprobarlo.
- Mover `main.tsx` (demo), `simulation.ts`, `mission-view.tsx`, `mission-plan.ts`, `welcome.tsx`, `output-demo.tsx`, `agenda.tsx` y sus pruebas a `prototype/demo/` con su propio `index.html`, fuera del bundle de producción. Se borrará en F4 cuando Brisa esté completo.
- `screenshots/`: borrar las capturas de la simulación. Se regeneran desde la app real en F0-08.
- **Aceptación:** el bundle de producción no contiene la cadena «Conexiones simuladas».

## F0-03 · Fallos de interfaz verificados
1. **Bandeja que se vacía** — `prototype/src/live.tsx:364`: el sondeo de detalle escribe `pending: next.pending` y `blocked: next.blocked`, campos que `summary()` no devuelve. Calcular a partir de `next.decisions.filter(d => !d.choice).length + Number(!!next.block)` o no tocar esos campos. Prueba de regresión en Playwright: con una misión abierta y una aprobación pendiente, la bandeja muestra la tarjeta durante 15 s seguidos.
2. **Progreso «0 de 0 · 100 %»** durante la planificación y «2 de 2 · 50 %»: mostrar «Preparando el plan…» sin barra cuando no hay plan, y contar pasos hechos sobre total.
3. **Compositor que tapa la entrega** en la vista de misión: reservar `padding-bottom` igual a la altura del compositor más 24 px.
- **Aceptación:** tres pruebas e2e, una por fallo.

## F0-04 · Guardado por paso en el motor
- `services/api/engine.ts:319-383`: cada paso, al terminar (éxito o error), persiste su resultado en su propia transacción (`store.change`) verificando que el `lease.id` sigue siendo el propio. `finish()` deja de ser el único punto de escritura.
- Prueba: tres pasos en paralelo, el tercero lanza tras 200 ms un error de proceso simulado (se abandona `work` sin `finish`); al releer la misión, los dos primeros están `done` con su salida.

## F0-05 · Consulta de misiones vencidas
- `services/api/store.ts:38`: `orderBy('nextRunAt').limit(20)`, y `tick` procesa con concurrencia 4. Índice compuesto en Terraform.
- `server.ts:533-536`: `/internal/tick` no usa `Promise.all` sin límite.
- Prueba: 10 misiones vencidas en `MemoryStore`, todas avanzan en un `tick`.

## F0-06 · Aprobaciones que no fracasan
- `engine.ts:313-317`: al vencer, no marcar `reject`. Renovar `expiresAt` y emitir `decision.reminded`. Tras 14 días, misión a `waiting` con bloqueo «En pausa por falta de respuesta».
- Actualizar las pruebas que asumen el rechazo a 24 h.

## F0-07 · Pequeños fallos
- `browser.ts:86` y `canvas.ts:82`: usar `parseModelJson`.
- `conversation.ts:88-99`: tratar «MISION» o «PROYECTO_WEB» seguido de texto como escalado.
- `model.ts:310`: el diagnóstico de `AnthropicVertex` pasa a ser por llamada, no estado de instancia.
- `model-catalog.ts:88`: caché con caducidad de 60 s e invalidación al conectar o desconectar Claude.
- `engine.ts:354` frente a los 16.000 tokens de salida: un único límite configurable, y salidas mayores de 28 KB a Cloud Storage en lugar de error.
- `engine.cancel`: propagar un `AbortSignal` a las llamadas en vuelo.
- `Threads` con implementación en memoria para que `NEXO_STORE=memory` no necesite Firestore.
- **Aceptación:** una prueba unitaria por punto.

## F0-08 · Pruebas de extremo a extremo
- Playwright contra la API en `NEXO_STORE=memory NEXO_MODEL=scripted` (ya arranca sin nube). Casos: crear misión y verla terminar; aprobar; rechazar; corregir por chat; crear rutina; móvil a 390 px.
- Añadir `@axe-core/playwright` (ya instalado) con cero violaciones graves por pantalla.
- Script `npm run screenshots` que regenera `screenshots/` desde la app real.

## F0-09 · Usuario en los datos
- Añadir `userId` a misiones, hilos, reglas y ejecuciones. `Owner` deja de comparar contra una constante: lista de admisión en variable `NEXO_ALLOWED_EMAILS`, y `uid` = `sub` de la aserción.
- Todas las consultas filtran por `userId`. Script `services/api/scripts/backfill-user.ts` para los documentos existentes.
- `requireOwner` como middleware único para todo `/v1`, con independencia de `NEXO_ENTRYPOINT`. Arranque falla si no hay modo de autenticación configurado.
- **Aceptación:** prueba que crea datos con dos usuarios y comprueba que ninguno ve los del otro.

## F0-10 · Estructura del código
- `services/api/server.ts` → `app.ts` (composición), `config.ts` (todas las `process.env`, validadas con zod al arrancar), `routes/{missions,threads,automations,projects,browser,claude,internal}.ts`.
- `prototype/` → `apps/web/`. Dentro: `src/app/` (rutas), `src/features/{inicio,chat,lienzo,ajustes}/`, `src/ui/` (componentes), `src/lib/api.ts`.
- Sustituir el enrutado por hash por React Router, y el estado de servidor por TanStack Query. El sondeo se elimina cuando llegue el stream único (F1-06); hasta entonces, centralizado en hooks.
- **Aceptación:** ningún archivo de `apps/web/src` supera 300 líneas; `live.tsx` desaparece.

## F0-11 · Seguridad inmediata
- Cuenta de servicio propia para `nexo-callbacks` (`infra/terraform/callbacks.tf`), sin las variables de workers.
- `browser-worker/server.mjs:76-77`: no confiar en `actor` del cuerpo; exigir un token de aprobación firmado por la API (HMAC con secreto en Secret Manager) para `decision`.
- `NetworkPolicy` de denegación por defecto en el namespace `nexo`; DNS solo a kube-dns.
- Quitar roles de las cuentas `orchestrator` y `operator` si no tienen cargas.

## F0-12 · Documentación
- README raíz con arranque local en tres comandos.
- Corregir `prototype/README.md` y `services/api/README.md` (afirmaciones obsoletas).
- `infra/README.md`: coste real en reposo.
