# Nexo v2 · Funcionalidades nuevas (producto, backend y datos)

Esto **no existe hoy** en el repo y hay que construirlo. Se apoya en la arquitectura objetivo del paquete `nexo-plan` (F1: bucle de agente con herramientas en un pod gVisor por misión; F2: navegador y conectores; stream SSE por usuario; `AttentionItem`). Tipos en `contracts/v2.ts`.

> **Nota v2.1.** El backend de subagentes de este documento se mantiene, pero **la interfaz ya no los muestra**: el trabajo de cada subagente se presenta como un paso del plan o una sección de la ficha (`stepFromSubagent` en `contracts/v21.ts`; fichas 04, 05 y 14). Las pantallas Subagentes y Subagente no se construyen. Las aprobaciones siguen llegando al hilo principal y además a «Necesita tu OK» de Inicio y al borde vivo.

Referencias de producto que hay que igualar:
- **Proyectos de Claude Code**: un agente principal con el que se habla, que planifica, delega en subagentes con contexto propio, mantiene una lista de tareas visible, pide permiso antes de acciones con riesgo y deja artefactos.
- **Tareas de Grok**: «avísame cada X de Y» en lenguaje natural crea una tarea programada; cada ejecución deja un resultado; aviso por notificación solo cuando importa; el usuario ve y edita sus tareas en un sitio.
- **Artefactos de Claude**: resultado a pantalla completa, con versiones, compartir y descargar.

---

## 1. Misión = agente principal + subagentes

### 1.1 Comportamiento
1. El usuario escribe en Inicio o en un chat. Se crea `Chat` + `MissionV2` y el **agente principal** arranca en el runner de la misión.
2. El principal decide: responder él mismo (misión simple, sin subagentes, el botón Subagentes no aparece) o **delegar**. Delegar = llamar a la herramienta `delegate` con una lista de tareas.
3. `delegate({ tasks: [{ name, title, brief, tools, budgetCents }] })`:
   - crea un `Subagent` por tarea (estado `queued`) y un `MainThreadItem { kind: 'delegation' }`.
   - cada subagente corre como **subagente del Claude Agent SDK** (definición `agents` del SDK: prompt propio, herramientas limitadas, contexto aislado) **dentro del mismo pod** de la misión. Paralelismo máx. 4 a la vez; el resto en cola.
   - cada subagente emite `subagent.updated` al cambiar `state`, `phrase`, `steps` o artefactos (con *throttle* de 1 s por subagente).
4. Cuando un subagente necesita al usuario (riesgo `money`, `send`, `publish`, `delete`, `credentials`, `personal_data` según la política de «Permisos de Nexo», o una duda que no puede resolver), **no habla con el usuario**: devuelve un `AttentionItem` al principal (`subagentId` relleno). El principal lo publica en el hilo principal como tarjeta de aprobación (`thread.item` `kind: 'attention'`) y el subagente pasa a `waiting_user` (sus pasos siguientes esperan; los demás subagentes siguen).
5. La resolución (`POST /v1/attention/:id/resolve`) vuelve al subagente, que continúa o se pausa. Sin respuesta en 24 h → la tarjeta caduca y el subagente queda en pausa (no se rechaza).
6. Al terminar un subagente, su resumen y artefactos vuelven al principal; el principal decide qué contar en el hilo (no repite todo: un mensaje corto + `ArtifactCard` si hay artefacto nuevo relevante).
7. Mensajes del usuario a mitad de misión: van al principal. El principal puede reenviar instrucciones a subagentes en curso (herramienta `instruct_subagent({ subagentId, text })`, que se muestra como nuevo bloque de encargo en el detalle) o detenerlos (`stop_subagent`).
8. La misión termina cuando no queda subagente en `queued|running|waiting_user`; el principal escribe el cierre. `MissionV2.state = completed`.
9. Estado `ready_for_review`: un subagente que ha producido un artefacto que el usuario debería mirar antes de darlo por bueno (lo marca el propio subagente con `submit_for_review`). Pasa a `done` cuando el usuario abre el artefacto o lo da por bueno en el hilo.

### 1.2 Prompt del agente principal (añadir al de F1)
- Eres Nexo. Hablas con el usuario en un único hilo. Cuando una petición tiene partes independientes, delega con `delegate` y dilo en una frase. Nunca pidas al usuario que hable con un subagente. Lo que un subagente necesite del usuario, pídelo tú en el hilo con una frase en segunda persona, con importes y condiciones. Escribe poco: una frase al delegar, una al llegar cada resultado importante, una al terminar.
- Nombres de subagente: una o dos palabras de lo que hacen («Vuelos», «Hotel», «Itinerario»).

### 1.3 Datos (Firestore)
```
users/{uid}/chats/{chatId}                       ChatSummary
users/{uid}/missions/{missionId}                 MissionV2
users/{uid}/missions/{missionId}/thread/{itemId} MainThreadItem   (orden por at)
users/{uid}/missions/{missionId}/subagents/{id}  Subagent
users/{uid}/missions/{missionId}/subagents/{id}/log/{entryId}   registro del subagente
```
El registro del subagente guarda mensajes, uso de herramientas resumido y miniaturas de navegador (en GCS, URL firmada).

### 1.4 API
| Método | Ruta | Uso |
|---|---|---|
| POST | `/v1/missions` | `{ text, attachments? }` → `{ missionId, chatId }` |
| GET | `/v1/missions/:id` | misión + hilo (paginado hacia atrás, 50) + subagentes |
| POST | `/v1/missions/:id/messages` | mensaje al principal (idempotente con `clientId`) |
| GET | `/v1/missions/:id/subagents/:sid` | subagente + registro (paginado) |
| POST | `/v1/missions/:id/stop` | `{ subagentId? }` |
| POST | `/v1/attention/:id/resolve` | `{ choice, edit? }` |

---

## 2. Chats (historial) y borrado

- `ChatSummary` se actualiza en cada mensaje (título = el de la misión, que el principal fija tras el primer intercambio; antes, las primeras 6 palabras del usuario).
- `GET /v1/chats?cursor=` (30 por página, por `lastAt` desc, excluye `deletedAt`). `GET /v1/chats?q=` busca en título y última línea (índice simple; Firestore no tiene texto completo: guarda `searchTokens` normalizados sin tildes).
- `DELETE /v1/chats/:id`: borrado suave. Si hay trabajo en marcha, cancela la misión primero (`mission.cancelled`). Emite `chat.removed`. Un job diario purga lo borrado hace > 30 días (chat, misión, hilo, subagentes, registros, artefactos y sus ficheros en GCS; despublica webs).
- `POST /v1/chats/:id/restore` existe para el «Deshacer» tardío (dentro de los 30 días; sin UI por ahora).

---

## 3. Rutinas y sus resultados

### 3.1 Crear (siempre hablando)
1. El usuario escribe «comprueba cada 10 minutos el precio del BTC» (en Inicio o en un chat).
2. El principal detecta la intención de rutina y llama a `propose_routine({ title, instruction, trigger, notify, shape, metric? })`. En el hilo aparece una tarjeta **«Nueva rutina»** (inferido, mismo estilo que la aprobación pero con `Frost`): título, «Cada 10 min», «Te aviso solo si cambia más de un 2 %», y botones «Ahora no» / «Crear rutina». No se crea nada sin ese OK.
3. Al crear: `Routine` + primera ejecución inmediata (para que Novedades tenga algo enseguida). La tarjeta del hilo pasa a «Rutina creada · Ajustar».
4. Defaults de `propose_routine`: métrica numérica → `shape: 'metric'`, `notify: change 2 %`; informes → `shape: 'artifact'`, `notify: always`; resúmenes → `shape: 'summary'`, `notify: always`. Intervalo mínimo 10 min; si piden menos, Nexo propone 10 y lo explica.

### 3.2 Ejecutar
- **Programación**: un documento por próxima ejecución en una cola; Cloud Scheduler cada minuto llama a `/internal/routines/tick`, que toma las rutinas con `nextRunAt <= now` (consulta ordenada y con límite, transacción para no duplicar) y encola una Cloud Task por ejecución (`id = routineId + nextRunAt` → idempotente). Recalcula `nextRunAt` en la zona del usuario (cambios de hora incluidos).
- **Camino rápido para métricas** (clave de coste en «cada 10 min»): si la rutina es `metric` y tiene una `fetchPlan` guardada (la primera ejecución completa la produce: URL/API, selector o ruta JSON, transformación), las siguientes ejecuciones **no lanzan el agente**: ejecutan el plan en el worker ligero (HTTP + extracción) en < 2 s y sin LLM. Si el plan falla 2 veces, se vuelve a la ejecución completa con agente, que regenera el plan.
- **Ejecución completa**: misión de origen `routine` **sin hilo visible** (no aparece en Chats ni en el mosaico salvo que pida aprobación). Si necesita aprobación, sí se convierte en misión visible y la aprobación sale en su hilo y en el mosaico como destacada.
- **Forma `artifact`**: cada ejecución añade una **versión** al mismo artefacto (`ArtifactVersion` con `provenance: routine`). El documento se genera con la plantilla de informe del runner (estilo del informe de ejemplo, siempre claro).
- **Resultado**: se guarda `RoutineResult`, se emite `routine.result`, se actualiza `Routine.lastResultId/lastRunAt/nextRunAt`.
- **Aviso**: `shouldNotify(rule, value, lastNotifiedValue)` (función pura de `contracts/v2.ts`). Si `true` y `prefs.notifications !== 'none'`: Web Push (PWA, VAPID) con título = `metric.label` o título de la rutina y cuerpo = valor + variación o `headline`; toque → `/?resultado={id}` (Inicio hace scroll a la tarjeta y la resalta). Agrupar avisos de la misma rutina: `tag = routineId` (el nuevo sustituye al anterior en el centro de notificaciones).
- **Fallos**: `status: failed` con mensaje corto para el usuario. Reintento automático 1 vez a los 2 min. `failures` consecutivos = 3 → `enabled = false` y resultado `shape: 'error'` visible en Novedades.
- **Coste**: `budgetCentsPerRun` (por defecto 5 c para completa; el camino rápido no cuenta LLM). Se suma al gasto mensual. Si el gasto del mes llega al límite, las rutinas se pausan y Novedades lo dice («He pausado tus rutinas: has llegado al límite de este mes. Cambiar límite.»).

### 3.3 Retención
- Resultados `metric`: 30 días (la serie de la sparkline usa los últimos 12).
- `summary` y `error`: 30 días.
- Versiones de artefacto: todas (las que no son la última se pueden purgar a los 180 días salvo que se hayan compartido).

### 3.4 API
| Método | Ruta | Uso |
|---|---|---|
| GET | `/v1/routines` | todas, con su último resultado embebido |
| GET | `/v1/routines/:id` | rutina + últimos 3 resultados |
| GET | `/v1/routines/:id/results?cursor=` | historial |
| PATCH | `/v1/routines/:id` | `title, instruction, trigger, notify, enabled` (cambiar `instruction` re-valida con el agente y puede invalidar `fetchPlan`) |
| POST | `/v1/routines/:id/run` | ejecutar ya («Reintentar») |
| DELETE | `/v1/routines/:id` | borrado suave diferido (patrón Deshacer) |
| GET | `/v1/feed` | Novedades: rutinas con resultado en 24 h o sin ver, ordenadas (§2.4 de la spec) |
| POST | `/v1/feed/seen` | `{ resultIds[] }` en lote |

---

## 4. Recordatorios
- Se crean hablando («recuérdame mañana llamar al gestor a las 5»): herramienta `create_reminder({ text, dueAt })` con confirmación en una frase en el hilo («Hecho: mañana a las 17:00.»).
- `GET /v1/reminders?from&to`, `PATCH /v1/reminders/:id { done }`, `DELETE`.
- A la hora: Web Push «{texto}» con acciones «Hecho» y «En 1 h» (posponer). `urgent` lo calcula el cliente.

---

## 5. Artefactos versionados
- `GET /v1/artifacts/:id` (metadatos + versiones), `GET /v1/artifacts/:id/v/:n` (HTML servido desde un dominio de contenido aislado con CSP estricta y `sandbox`), `POST /v1/artifacts/:id/v/:n/pdf` (render en el browser-worker con Playwright → GCS → `pdfHref`), `POST /v1/artifacts/:id/share` (`{ public: boolean }` → URL pública de solo lectura con token).
- El visor carga el HTML en `<iframe sandbox="allow-scripts">`; el documento avisa su altura por `postMessage({ type: 'nx:height', h })`.

---

## 6. Perfil, foto y preferencias
- `GET/PATCH /v1/me` (`displayName`, `prefs`). El cambio de `prefs` emite `profile.updated` para sincronizar otros dispositivos al instante.
- Foto: `POST /v1/me/photo` → `{ uploadUrl, objectPath }` (URL firmada PUT, 5 min, `image/webp`, ≤ 2 MB tras recorte); el cliente sube; `POST /v1/me/photo/commit { objectPath }` valida (tipo real, dimensiones 512×512) y fija `photoUrl`. `DELETE /v1/me/photo` vuelve a iniciales.
- `prefs.notifications` gobierna los Web Push. «Activar avisos en este dispositivo» registra la suscripción (`POST /v1/push/subscriptions`).

---

## 7. Stream y contadores
- Un único `EventSource('/v1/stream')` por pestaña (con `Last-Event-ID` para reanudar). Eventos de `events.ts` (v1) + `V2StreamEvent`.
- Contadores (`counters`) alimentan: línea de estado del héroe, estado de la Z, punto de la pestaña Chats.
- El cliente mantiene una caché normalizada (por ejemplo TanStack Query + reducers de eventos) para que una misma entidad (subagente, rutina) se actualice a la vez en todas las vistas que la pintan.

---

## 8. Seguridad y límites
- Todo por `uid` (reglas de Firestore + comprobación en API). El owner fijo de `owner.ts` desaparece (F0).
- Un subagente hereda la política de permisos del usuario; nunca puede aprobar por el usuario.
- Contenido de artefactos y registros = no confiable: se muestra aislado y nunca se inyecta en prompts sin vallado.
- Límites por defecto: 3 misiones en paralelo por usuario, 4 subagentes simultáneos por misión, 20 rutinas activas, intervalo mínimo 10 min, gasto mensual 50 €.
