# Nexo · Arquitectura objetivo

Este documento define el destino. Las fases (`../fases/`) dicen en qué orden llegar. Donde un apartado dice «decisión», está tomada: no la reabras salvo que una prueba la invalide, y en ese caso documenta la prueba en la PR.

## 1. Principio rector

Hoy Nexo planifica un grafo por adelantado y ejecuta cada nodo como una llamada de texto sin herramientas (`services/api/engine.ts`, `model.ts:60`). El objetivo es lo contrario: **un agente con herramientas que actúa, observa y decide el siguiente paso**, ejecutándose en un proceso duradero y aislado por misión. El plan pasa a ser algo que el agente mantiene y muestra, no un esquema rígido.

Todo lo demás (aprobaciones, correcciones por chat, navegador, despliegue, rutinas) se expresa como herramientas, permisos y mensajes sobre ese bucle.

## 2. Componentes

```
┌────────────┐  SSE/HTTP   ┌──────────────┐  Cloud Tasks / K8s API  ┌──────────────────────┐
│  web (SPA) │◄───────────►│  api (Cloud  │────────────────────────►│ runner (pod por      │
│  Brisa     │             │  Run)        │◄────── eventos ─────────│ misión, gVisor)      │
└────────────┘             └──────┬───────┘                         │  bucle de agente     │
                                  │                                 │  + herramientas      │
                 Firestore ◄──────┤                                 └───┬──────────┬───────┘
                 GCS (artefactos) │                                     │          │
                 Secret Manager   │                          ┌──────────▼──┐  ┌────▼─────────┐
                 Pub/Sub          │                          │ browser     │  │ conectores   │
                                  │                          │ (pod por    │  │ (MCP: Gmail, │
                          ┌───────▼───────┐                  │ sesión)     │  │ Calendar…)   │
                          │ scheduler     │                  └─────────────┘  └──────────────┘
                          │ (rutinas)     │
                          └───────────────┘
```

| Componente | Responsabilidad | Estado actual | Cambio |
|---|---|---|---|
| `web` | SPA Brisa. Sin lógica de negocio. | `prototype/` con demo simulada y app real mezcladas | Renombrar a `apps/web`, borrar simulación, rehacer UI |
| `api` | Autenticación, CRUD, permisos, emisión de eventos, arranque de runners. **No ejecuta misiones.** | `services/api`, ejecuta misiones dentro de la petición HTTP | Extraer la ejecución al runner |
| `runner` | Un proceso por misión con el bucle de agente. Guarda estado en cada turno. | No existe. `claude-worker` es un proxy de texto (`tools: []`, `maxTurns: 1`) | Nuevo `services/runner`, sustituye a `claude-worker` |
| `browser` | Chromium real por sesión, con perfil cifrado por usuario | `browser-worker`: sin JS, sin clic, 3 acciones | Reescritura de capacidades, conservar el filtrado de red |
| `conectores` | Servidores MCP por integración, con OAuth por usuario | Solo envío por Gmail con cuenta de servicio | Nuevo |
| `scheduler` | Dispara rutinas a su hora exacta | Barrido cada minuto | Cloud Tasks con hora programada + barrido de seguridad |
| `hosting` | URL pública por proyecto generado | Bucket privado | Nuevo |

## 3. El runner (decisión)

**Decisión:** el runner usa el Claude Agent SDK (ya es dependencia de `services/claude-worker`) con herramientas habilitadas, dentro de un pod de `nexo-workspace` (gVisor, red denegada por defecto). Un pod por misión activa. El modelo se sirve por **Vertex AI o API de Anthropic con facturación del proyecto**; el inicio de sesión con suscripción personal queda como opción de desarrollo, apagada por defecto.

Antes de comprometer la fase 1, ejecuta el spike `F1-00` (ver fases) que valida, contra la documentación vigente del SDK: sesiones reanudables, entrada en streaming (inyectar mensajes del usuario en una sesión en curso), control de permisos por herramienta, servidores MCP y subagentes. Si alguna no existe como se asume, el runner implementa esa pieza a mano sobre la API de mensajes con uso de herramientas; el contrato de eventos de la sección 5 no cambia.

### 3.1 Ciclo de vida

1. `api` crea la misión (`queued`) y encola el arranque del runner (Cloud Task → `api` interno → crea el Job de Kubernetes). No hay pods en reposo.
2. El runner arranca, carga la misión, la memoria del usuario y los mensajes pendientes, y abre (o reanuda) la sesión.
3. En cada turno: persiste el evento, actualiza `heartbeatAt`, comprueba mensajes del usuario y señales de control (pausa, cancelación).
4. Si necesita una aprobación o una respuesta, emite `attention.requested`, guarda el punto de reanudación y **termina el pod**. La misión queda en `waiting_user` sin consumir cómputo. La respuesta del usuario vuelve a encolar el arranque.
5. Al terminar, emite `mission.completed` con los artefactos y finaliza.
6. Si el pod muere, un vigilante (barrido cada 5 min sobre `heartbeatAt`) lo relanza desde el último turno guardado. Máximo 3 relanzamientos seguidos sin progreso; después, `attention.requested` de tipo bloqueo.

### 3.2 Herramientas

| Herramienta | Qué hace | Política por defecto |
|---|---|---|
| `web_search`, `web_fetch` | Buscar y leer páginas | Permitida. Contenido marcado como no fiable |
| `files` (leer, escribir, listar) | Sistema de archivos del pod (`/work`) | Permitida |
| `shell` | Comandos dentro del pod | Permitida dentro del sandbox, sin red salvo proxy de paquetes |
| `browser.*` | Navegar, clic, escribir, capturar, descargar | Lectura permitida. Enviar formularios, pagar, publicar: aprobación |
| `subagent` | Delegar una subtarea con su propio contexto | Permitida, máximo 4 en paralelo |
| `artifact.save` | Registrar un entregable (documento, tabla, web, archivo) | Permitida |
| `ask_user` | Pregunta con opciones → bandeja de atención | Permitida |
| `memory.read/write` | Memoria a largo plazo del usuario | Lectura permitida. Escritura visible en el hilo |
| `routine.create/update` | Crear rutinas desde lenguaje natural | Aprobación la primera vez |
| `deploy.preview/publish` | Vista previa y publicación | Vista previa permitida. Publicar: aprobación |
| Conectores MCP | Gmail, Calendar, Drive, Slack… | Leer: permitido tras conectar. Enviar, borrar, modificar: aprobación |

### 3.3 Permisos y aprobaciones

Cada llamada a herramienta pasa por una función de política `decide(tool, input, contexto) → allow | ask | deny`:

- `allow`: se ejecuta.
- `ask`: se crea un elemento de atención con **la acción concreta y legible** («Enviar este correo a ana@… con asunto…», «Pagar 49,00 € en …»), una vista previa del contenido, y las opciones Aprobar / Rechazar / Editar. El runner se detiene (3.1 paso 4).
- `deny`: se devuelve al agente un error explicativo.

Reglas fijas, no configurables por el modelo:
- Toda acción con riesgo `money`, `send`, `publish`, `delete`, `credentials` es `ask`, salvo regla explícita del usuario («aprueba siempre enviar correos a mi equipo») guardada en `policies`.
- Toda acción derivada de contenido no fiable (web, correo entrante, archivo subido) que tenga efecto externo es `ask`, aunque exista regla de auto-aprobación.
- Las aprobaciones **no caducan en rechazo**. A las 24 h y a los 3 días se recuerda; a los 14 días la misión pasa a `paused` (no `failed`).

### 3.4 Correcciones del usuario

Un mensaje del usuario en una misión activa se guarda en `messages` y se entrega al runner:
- Si el runner está vivo: se inyecta en la sesión al final del turno en curso. Si el mensaje empieza una orden de control (`pausa`, `para`, `cancela`, o los botones equivalentes), se interrumpe la llamada en vuelo.
- Si la misión está en espera o terminada: el mensaje reabre la misión (`running`) con la sesión reanudada. Una misión completada se puede continuar; no hay límite de 10 mensajes.

### 3.5 Presupuesto y coste

- Cada evento `turn.completed` registra tokens de entrada, salida, caché y coste estimado. `missions.usage` acumula.
- Presupuesto por misión (por defecto configurable por usuario; valor inicial 5 USD) y diario por usuario. Al 80 % se avisa en el hilo; al 100 % el runner se detiene y pide ampliar.
- Caché de prompts activado para el prefijo estable (instrucciones + herramientas + memoria).
- Compactación de contexto cuando la sesión supere el 70 % de la ventana.
- Cancelar aborta la llamada en vuelo y mata el pod.

## 4. Modelo de datos (Firestore)

Todo cuelga del usuario. Ningún documento crece sin tope.

```
users/{uid}
  profile: { name, email, locale, timezone, createdAt }
  settings: { quality: 'rapida'|'equilibrada'|'maxima', budgets, notifications }
  policies/{policyId}        reglas de auto-aprobación
  memory/{memoryId}          { text, source, createdAt, lastUsedAt }
  connections/{provider}     { status, scopes, secretRef, connectedAt }   (el token vive en Secret Manager)
  devices/{deviceId}         suscripciones push
  missions/{missionId}
    { title, goal, state, createdAt, updatedAt, heartbeatAt, origin: 'user'|'routine', routineId?,
      status: { phrase, startedAt }, plan: [{ id, title, state }], usage, sessionRef, attentionCount }
    events/{seq}             registro de eventos, inmutable (sección 5)
    messages/{messageId}     { role, text, attachments[], createdAt, deliveredAt? }
    artifacts/{artifactId}   { kind, title, version, gcsPath, previewPath?, publicUrl?, createdAt }
    attention/{itemId}       { kind, title, action, preview, options[], state, createdAt, resolvedAt?, resolution? }
  routines/{routineId}
    { title, instruction, trigger, timezone, active, nextRunAt, lastRunAt, createdBy: 'user'|'agent' }
    runs/{runId}             { at, state, missionId? }
  projects/{projectId}       { name, slug, activeVersion, versions[], publicUrl }
```

Estados de misión: `queued → running ⇄ waiting_user → completed | failed | cancelled`, más `paused`.

Reglas:
- Salidas grandes van a Cloud Storage; Firestore guarda la referencia.
- La lista de misiones lee solo el documento raíz (ligero). Nunca se leen eventos para pintar una lista.
- Índices: `missions` por `updatedAt desc`; `attention` por grupo de colección con `state == 'open'`; `routines` por `nextRunAt`.
- Migración desde `nexo_missions_v1`: script único que asigna todo al titular actual. Ver `F0-09`.

## 5. Contrato de eventos

Fuente de verdad para la interfaz. Tipos en `../starter/contracts/events.ts`. Cada evento: `{ seq, at, type, ...payload }`, con `seq` monótono por misión.

| Tipo | Cuándo | Para qué lo usa la UI |
|---|---|---|
| `mission.started`, `mission.resumed` | Arranca o se reanuda el runner | Estado |
| `status.changed` | El agente cambia su frase de estado | Frase viva junto a la Z |
| `plan.updated` | El agente publica o cambia su lista de pasos | Línea de pasos |
| `message.delta`, `message.completed` | Texto del agente | Hilo |
| `tool.started`, `tool.completed` | Uso de herramienta, con resumen legible | Actividad plegable |
| `browser.frame` | Nueva captura del navegador (referencia, no bytes) | Panel de navegador en vivo |
| `artifact.created`, `artifact.updated` | Entregable nuevo o nueva versión | Panel de resultado |
| `attention.requested`, `attention.resolved` | Aprobación, decisión o bloqueo | Bandeja y tarjeta en el hilo |
| `subagent.started`, `subagent.completed` | Delegación | Sub-hilos |
| `usage.updated` | Fin de turno | Coste |
| `mission.completed`, `mission.failed`, `mission.cancelled`, `mission.paused` | Final | Estado |

Transporte: `GET /v1/stream` es **una conexión SSE por usuario** que multiplexa eventos de todas sus misiones y los contadores globales (atención, rutinas). Reanuda con `Last-Event-ID`. Implementación: listeners de Firestore en `api` (no sondeo). El cliente no hace polling.

## 6. API

Detalle en `API.md`. Resumen de principios:
- REST bajo `/v1`, JSON, errores `{ error: { code, message } }` con mensajes para humanos en español.
- Autenticación: sesión de Google (Identity Platform). IAP puede seguir delante en dev19, pero la API ya no compara contra un correo constante: resuelve `uid` y aplica reglas por usuario. Lista de admisión por correo mientras sea beta.
- Idempotencia con `Idempotency-Key` en toda creación.
- Subida de adjuntos por URL firmada a Cloud Storage.

## 7. Rutinas y proactividad

- Disparadores: `cron` (expresión + zona horaria IANA), `interval`, `webhook`, `watch` (vigilar una página o una consulta: el agente decide si hay cambio relevante), `event` (de un conector: correo nuevo que cumple un filtro, evento de calendario).
- Creación en lenguaje natural: «cada lunes a las 9 resúmeme el correo» → el agente llama a `routine.create` con cron `0 9 * * 1` y la zona del usuario; la UI muestra «Todos los lunes a las 9:00».
- **El contexto del disparo llega al agente**: cuerpo del webhook, diferencia detectada, correo que lo activó. Marcado como no fiable.
- Planificación: al crear o ejecutar, se programa una Cloud Task para `nextRunAt`. Un barrido cada 15 min repara tareas perdidas. Se eliminan los dos trabajos por minuto.
- Solape: si la ejecución anterior sigue activa, la nueva se salta y se registra.
- **Proactividad sin rutina:** un «repaso» diario opcional por usuario (misión ligera con modelo rápido) que revisa conectores y memoria y propone, no ejecuta: sus propuestas llegan como tarjetas a Inicio.

## 8. Notificaciones

Canales: push web (PWA), correo, y opcionalmente Telegram/WhatsApp más adelante. Se notifica: `attention.requested`, `mission.completed`, `mission.failed`, presupuesto al 80 %. Agrupación: como máximo una notificación por misión cada 2 minutos. Las notificaciones de aprobación llevan acciones directas (Aprobar / Ver).

## 9. Navegador

- Chromium con JavaScript, pestañas, descargas y subida de archivos, un pod por sesión, creado bajo demanda y destruido al terminar o tras 15 min sin uso.
- Observación para el modelo: árbol de accesibilidad con referencias estables + captura. Acciones: navegar, clic, escribir, tecla, desplazar, seleccionar, esperar, subir, descargar, pestaña.
- **Perfil por usuario**: cookies y almacenamiento cifrados con una clave por usuario (KMS), guardados en GCS, montados solo en su pod.
- **Tomar el control**: vista en directo en la UI (stream de capturas + reenvío de entrada). Contraseñas, 2FA y captchas los resuelve siempre el usuario; el modelo no ve lo que se teclea en modo manual.
- Se conserva el filtrado de red actual (`services/browser-worker/network.mjs`): sin IP privadas ni metadatos, IP fijada, y ahora con redirecciones revalidadas en lugar de rechazadas. Lista de dominios bloqueados en vez de lista de permitidos.
- Antes de enviar un formulario con pago, datos personales o acción irreversible: `ask`.

## 10. Construir y desplegar

- Imagen del sandbox con plantilla lista: Vite + React + TypeScript + Tailwind + shadcn/ui + lucide + Recharts + motion, con `node_modules` precargado. El agente parte de la plantilla y edita.
- Paquetes adicionales por un proxy de npm (Artifact Registry remoto) como única salida de red del sandbox.
- Sin límite de 24 KB: límite de 50 MB por proyecto y 10 min por build.
- Verificación: build, pruebas, y revisión visual con el navegador (capturas a 1440 y 390) antes de entregar.
- Vista previa: URL privada firmada por versión. Publicación: `https://{slug}.{dominio-de-sitios}` servido desde GCS + balanceador con certificado comodín. Versiones inmutables, vuelta atrás con un clic (se reutiliza la mecánica de `project-delivery.ts`).
- Apps con backend (fase posterior): un servicio de Cloud Run por proyecto, mínimo 0.

## 11. Seguridad

- Identidades separadas: `api-web`, `api-internal`, `runner`, `browser`. El servicio de callbacks no comparte cuenta con la web.
- Los workers no aceptan el campo `actor` del cuerpo: la aprobación se verifica contra el documento `attention` firmado por `api`.
- `default-deny` de red en todos los namespaces. DNS solo hacia kube-dns.
- Secretos y tokens OAuth en Secret Manager, nunca en disco de pod ni en Firestore.
- Inyección de instrucciones: contenido no fiable envuelto y etiquetado; regla 3.3; el runner no tiene credenciales de GCP más allá de escribir en su prefijo de misión.
- Registro de auditoría: toda acción externa ejecutada queda en `events` con quién la aprobó.

## 12. Coste en reposo (objetivo)

| Recurso | Hoy | Objetivo |
|---|---|---|
| Cloud Run | 2 servicios con mínimo 1 | `api-web` mínimo 1, `api-internal` mínimo 0 |
| GKE | 3 pods fijos (2,5 vCPU, 5 Gi) | 0 pods sin misiones |
| Scheduler | 2 trabajos por minuto | 1 barrido cada 15 min |
| Vertex | Sin medir | Medido por misión, con tope y caché |

## 13. Observabilidad

Logs JSON estructurados con `missionId`, `uid`, `seq`. Métricas: misiones por estado, duración, coste, tasa de reintentos, tiempo hasta primera respuesta, tiempo de espera en atención. Trazas de extremo a extremo por misión. Un panel y cuatro alertas (runner sin latido, tasa de fallo > 10 %, coste diario, cola atascada).
