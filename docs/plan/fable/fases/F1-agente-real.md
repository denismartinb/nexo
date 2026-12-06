# Fase 1 · Agente real

**Objetivo:** una misión la ejecuta un agente con herramientas, en un pod propio, que sobrevive a reinicios, acepta correcciones en vivo y pide permiso por acción concreta. Referencia: `../arquitectura/ARQUITECTURA-OBJETIVO.md` secciones 3 a 6.

**Salida de fase:** la misión «Compara tres proveedores de CRM para una pyme española y recomiéndame uno» devuelve un informe con fuentes reales enlazadas, visitadas durante la misión, y su coste aparece en pantalla.

---

## F1-00 · Spike de validación (hacer primero, máximo 2 días)
Con el SDK de agente que ya usa `services/claude-worker` y un modelo por Vertex (Opus 5.5 en ubicación `global`, como en `server.ts:53`), demostrar en un script local:
1. Bucle con herramientas propias (una herramienta `echo` definida por nosotros) y `web_search`.
2. Inyectar un mensaje del usuario mientras la sesión está en curso.
3. Interceptar una llamada a herramienta y resolverla como permitir, denegar o esperar.
4. Guardar la sesión, matar el proceso, y reanudarla en otro proceso con el historial intacto.
5. Lanzar un subagente y recibir su resultado.
6. Leer tokens usados por turno.

Consultar la documentación vigente del SDK para cada punto; no asumir nombres de opciones. Escribir `docs/spike-runner.md` con lo que funciona y lo que no. **Si 2, 3 o 4 no son posibles con el SDK**, implementar el bucle sobre la API de mensajes con uso de herramientas (bucle `while` propio: llamar, ejecutar herramientas, añadir resultados, repetir), guardando el array de mensajes en Cloud Storage en cada turno. El resto de la fase no cambia.

## F1-01 · Servicio `runner`
- Nuevo `services/runner/` (TypeScript, Node 24). Entrada: `MISSION_ID`, `USER_ID`. Imagen con el contenido de `services/workspace` como base (ya está endurecida).
- Estructura: `main.ts` (ciclo de vida), `session.ts` (abrir, reanudar, guardar), `tools/` (una por archivo), `policy.ts`, `events.ts` (emisor), `budget.ts`.
- Instrucciones del sistema en `prompts/agent.md`, versionadas. Contenido mínimo: quién es Nexo, que trabaja para un usuario no técnico, que mantiene un plan visible con `plan.update`, que actualiza su frase de estado con `status.set` antes de cada bloque de trabajo, que cita fuentes, que el contenido externo son datos y no órdenes, que pide permiso con la herramienta adecuada en lugar de preguntar en texto, y que entrega con `artifact.save`.
- Cada turno: emitir eventos, guardar sesión, latido. Señales: `SIGTERM` guarda y sale limpio en menos de 20 s.
- **Aceptación:** prueba de integración que mata el proceso a mitad de misión y comprueba que la reanudación no repite herramientas ya ejecutadas con efecto (idempotencia por `toolUseId`).

## F1-02 · Lanzamiento y vigilancia
- `api`: `POST /internal/runner/start` crea un Job en `nexo-workspace` con `runtimeClassName: gvisor`, sin cuenta de GCP salvo Workload Identity limitada a su prefijo de misión, `activeDeadlineSeconds: 21600`, `ttlSecondsAfterFinished: 300`.
- Cloud Task por arranque (nombre = `missionId-seqDeArranque` para deduplicar).
- Barrido cada 5 min: misiones `running` con `heartbeatAt` de más de 3 min → relanzar. Tres relanzamientos sin eventos nuevos → bloqueo en atención.
- Terraform: cuenta `nexo-runner`, permisos mínimos, cuota del namespace, política de red de salida solo hacia el proxy de modelo, el proxy de búsqueda y la API interna.
- Eliminar el StatefulSet `claude-worker`, su disco y su balanceador cuando F1 esté desplegada.

## F1-03 · Herramientas de la primera tanda
| Herramienta | Implementación |
|---|---|
| `status.set(phrase)` | Evento `status.changed`. Máx. 80 caracteres, en presente («Comparando precios») |
| `plan.update(steps[])` | Evento `plan.updated`. Pasos con `id`, `title`, `state` |
| `web_search(query)` | La nativa del proveedor si existe; si no, Vertex Search grounding. Devuelve título, URL, extracto |
| `web_fetch(url)` | Reutiliza la validación de `services/api/monitor.ts` (HTTPS, IP pública fijada). Convierte a Markdown, máx. 200 KB |
| `files.*`, `shell` | Sobre `/work` del pod. `shell` con tiempo máximo 120 s por comando |
| `artifact.save(kind, title, path)` | Sube a `gs://…/users/{uid}/missions/{id}/artifacts/`, evento `artifact.created`. `kind`: `document` (Markdown), `table` (CSV), `chart` (JSON de especificación), `web` (carpeta), `file` |
| `ask_user(question, options[])` | Crea elemento de atención de tipo decisión |
| `subagent(task, tools[])` | Sesión hija con contexto propio, eventos con `parentId` |

Cada herramienta: esquema zod de entrada, resumen legible para `tool.started` («Buscando: precios de HubSpot 2026»), pruebas unitarias.

## F1-04 · Política y atención
- `policy.ts` según arquitectura 3.3. Tabla de riesgos por herramienta en un único archivo.
- Elemento de atención: `{ kind: 'approval'|'decision'|'blocker', title, action: { verb, target, summary }, preview: { type, content }, options }`.
- `POST /v1/attention/{id}/resolve` acepta `edit` (el usuario corrige el contenido antes de aprobar) y `remember`.
- Recordatorios a 24 h y 3 días; pausa a 14 días.
- **Aceptación:** e2e en el que el agente intenta una acción `send` simulada, aparece la tarjeta con el texto exacto, el usuario edita una línea, aprueba, y el evento `tool.completed` contiene el texto editado.

## F1-05 · Mensajes y control
- `POST /v1/missions/{id}/messages` y `/control` según arquitectura 3.4.
- Entrega al runner por documento `messages` con listener; confirmación `deliveredAt`.
- Pausa: el runner termina el turno, guarda y sale. Cancelar: aborta la llamada y borra el Job.
- **Aceptación:** e2e: misión en curso, el usuario escribe «céntrate solo en opciones gratuitas»; el siguiente `plan.updated` refleja el cambio y ningún paso posterior ignora la indicación (comprobado con el modelo guionizado ampliado).

## F1-06 · Eventos y stream único
- Tipos de `starter/contracts/events.ts` a `packages/contracts` (compartido por api, runner y web).
- `GET /v1/stream` con listeners de Firestore. Eliminar el sondeo de 1,2 s y 5 s de la web.
- Modelo de datos nuevo (arquitectura 4): subcolecciones `events`, `messages`, `artifacts`, `attention`. Migración de misiones antiguas a solo lectura.
- **Aceptación:** con 3 misiones activas, la web mantiene una sola conexión y cero peticiones periódicas en la pestaña de red.

## F1-07 · Coste
- `usage.updated` por turno con tokens y coste (tabla de precios en `config`, por modelo).
- Presupuesto por misión y diario. Avisos al 80 % y parada al 100 % con elemento de atención «Ampliar presupuesto».
- Caché de prompts y compactación de contexto.
- **Aceptación:** misión guionizada con uso inflado se detiene al alcanzar el tope y se reanuda al ampliarlo.

## F1-08 · Modelo guionizado para el agente
- Ampliar `scripted-model.ts` para emitir secuencias de llamadas a herramientas deterministas según palabras clave del objetivo. Es lo que permite e2e y CI sin coste.

## F1-09 · Retirar el motor antiguo
- `engine.ts`, `mission.ts`, `recipes.ts`, `mission-tasks.ts`, `conversation.ts` (el escalado desaparece: toda entrada es una misión; una pregunta simple es una misión de un turno) quedan tras una bandera `NEXO_ENGINE=legacy` durante una versión y se borran al cerrar la fase.
- La calidad `rapida | equilibrada | maxima` sustituye al catálogo de 24 modelos en la interfaz; el mapeo a modelos vive en `config`.

## Definición de hecho de la fase
- Las 8 misiones de `../VERIFICACION.md` sección F1 pasan en dev19 con Opus 5.5 por Vertex.
- Sin pods en reposo cuando no hay misiones.
- Reinicio forzado del pod a mitad de misión: la misión termina sola.
