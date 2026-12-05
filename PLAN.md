# Nexo · Plan de desarrollo en Google Cloud

**Objetivo:** convertir el [prototipo](prototype/) en un asistente privado que recibe un objetivo, trabaja aunque el usuario cierre la app y pide ayuda solo cuando una acción sale de lo autorizado. Primer despliegue para un solo titular en **`mov-dev19`**, el proyecto de desarrollo de Movistar Studio. Región principal **`europe-west1` (Bélgica)**. La disponibilidad del servicio no equivale a cuota ilimitada de Claude ni a mantener un navegador abierto todo el día. El [análisis de producto](ANALISIS.md) recoge la investigación de referencia.

## 1. Experiencia que hay que entregar

- **Inicio y bienvenida.** Conservar el frontend Vite/React, su navegación, agenda, diseño y movimiento reducido. Configuración guiada: «Iniciar sesión con Claude» → «qué puede hacer» → correo de avisos → primer objetivo. Plantillas: «Crear mi web», «Revisar mi correo cada mañana» (con Operador autorizado, no un canal de entrada) y «Avísame si baja el precio». Jergas, trazas y modelos por paso quedan en «Ver detalle técnico».
- **Misiones.** Objetivo en lenguaje natural, salida elegida, plan versionado y agentes con pasos paralelos y secuenciales. Resumen del estado y del próximo paso; detalle plegable con dependencias, registros saneados y Operador. Si una prueba detecta un problema de contraste, insertar un paso con motivo, dependencias y badge «Replanificado» (v1 → v2). Solo pedir una nueva decisión si cambian alcance, coste o riesgo fuera de los permisos otorgados.
- **Atención.** Tarjetas de aprobación, bloqueo y elección; resolver en un clic desde la app autenticada. El email avisa y enlaza a Nexo; ni un enlace ni una respuesta al correo autorizan la acción por sí solos. Mostrar qué va a ocurrir, con qué cuenta, destino e importe cuando aplique.
- **Operador.** Usar una web como una persona, no solo con conectores: navegar, leer, rellenar y comprobar el resultado. Uso personal: correo, documentos, registro y compra. Uso profesional: operar las herramientas que requiera el encargo, validar el resultado en sus interfaces y, si procede, preparar su publicación. Mostrar URL, estado, capturas y toma de control para login, MFA o CAPTCHA; nunca sortearlos.
- **Automatizaciones.** Horarios con zona horaria, eventos/webhooks y monitores con umbrales. Lenguaje natural → regla explícita → simulación → activar/pausar. Cada disparo produce una ejecución visible, con deduplicación, límites y resumen de novedades. Interacción solo en la webapp; email solo saliente. WhatsApp, Telegram, Slack y correo entrante quedan para una fase futura, sin estimar. Los webhooks de automatización no son canales de conversación.
- **Resultados.** Chat con respuestas y fuentes, Lienzo aislado y versionado con vista ampliada, y Entregables (PR, informe, archivos, URL de preview o publicada). Toda entrega lleva versión, autor/proveedor y enlaces con acceso controlado.

**Agnóstico de la misión.** El usuario marca el resultado, las restricciones y el nivel de autonomía; no tiene que escoger herramientas, stack ni pasos. El planificador descompone el objetivo, compara capacidades disponibles, elige el enfoque y registra en el detalle técnico por qué. Las plantillas son ejemplos de entrada, no flujos obligatorios. Si una herramienta falla o aparece trabajo nuevo, el planificador prueba una alternativa permitida y actualiza el plan; si no hay una opción segura que cumpla el objetivo, pregunta por el bloqueo concreto, no por preferencias técnicas que pueda resolver por sí solo.

## 2. Arquitectura objetivo

```mermaid
flowchart LR
    User["Titular"]
    Source["Fuentes de eventos autorizadas"]
    Edge["HTTPS LB · Cloud Armor · IAP"]
    Web["Cloud Run · React + API/SSE"]
    In["Cloud Run · ingreso de webhooks"]
    Sched["Cloud Scheduler / Eventarc"]
    Bus["Pub/Sub · eventos / DLQ"]
    Core["Cloud Run · orquestador"]
    State["Firestore · estado / outbox"]
    Tasks["Cloud Tasks · ejecución / reintentos"]
    Models["Vertex AI · Gemini / Claude"]
    Pro["Claude Subscription Runner · CLI oficial"]
    Mail["Gmail API · avisos salientes"]
    Sandbox["GKE Autopilot · gVisor · Chrome / código"]
    View["Gateway privado · WebRTC / noVNC"]
    Store["Cloud Storage · artefactos"]
    Ship["Cloud Build → Artifact Registry → Hosting / Cloud Run"]
    Memory["AlloyDB + pgvector · memoria opcional"]
    User --> Edge --> Web
    Source --> In
    In --> Bus
    Sched --> Bus --> Core
    Web --> State
    State <--> Core
    Core --> Tasks --> Sandbox
    Tasks --> Mail --> User
    Tasks --> Models
    Tasks -.-> Pro
    Sandbox --> Store
    Web --> View --> Sandbox
    Core --> Ship --> Store
    Core -.-> Memory
```

| Pieza | Decisión y responsabilidad |
|---|---|
| Proyecto y región | `mov-dev19`, confirmado en `docs/gcp.md` de Movistar Studio (ref local `origin/deploy-dev-9gvsev`); Studio usa Madrid para sus cargas, Nexo usa Bélgica. Recursos, estado Terraform, identidades y presupuestos identificados como Nexo; no importar ni modificar recursos de Studio. Usar `europe-west1` donde el servicio lo permita (incluido Firestore nuevo con ID dedicado, Cloud Run, GKE, KMS y buckets); inventariar servicios globales o multirregionales y verificar políticas compartidas de dev19 antes de aprovisionar. |
| Borde e identidad | Cloud Run sirve React y API del mismo origen. IAP detrás del balanceador HTTPS para el piloto privado; restringir ingreso directo y validar la configuración de OAuth/IAP permitida en dev19. Si se abre a usuarios sin cuenta Google, evaluar Identity Platform, sin confundirlo con Claude. Webhooks de automatización en servicio separado, con firma, antirreplay y límites; Cloud Armor en el borde público. SSE reanudable; una desconexión no cancela el trabajo. |
| Orquestación | Máquina de estados persistente en Cloud Run + Firestore: permite cambiar el grafo, esperar decisiones sin pagar un proceso vivo y reanudar desde checkpoints. Cloud Tasks ejecuta pasos con concurrencia, plazos y reintentos acotados; los trabajos largos solo se arrancan desde la tarea y reportan después. Workflows es opcional para recetas fijas de infraestructura (no para mantener el plan mutable); ADK/Vertex Agent Engine pueden alojar agentes concretos si aportan valor, no son el estado de misión. |
| Proactividad | Cloud Scheduler activa despachos periódicos de reglas vencidas; Eventarc lleva eventos GCP y el servicio de webhooks verifica eventos externos. Pub/Sub desacopla productores y consumidores; dead-letter y reconciliador. Las reglas guardan zona IANA, próximo vencimiento UTC, comportamiento tras caída, ventana y clave por ocurrencia; los monitores aplican debounce y periodo de silencio. Alerta por atraso de cola y ausencia de disparos; opción de pausa global. |
| Estado y memoria | Firestore para estado transaccional, auditoría e índice de próximos trabajos; Cloud Storage privado para HTML, documentos, trazas y capturas. MVP sin memoria vectorial: preferencias explícitas y fuentes autorizadas. AlloyDB + pgvector solo cuando haya demanda de recuperación semántica, con filtros por titular, procedencia, caducidad y borrado; evitar su coste fijo inicial. |
| Operador y código | GKE Autopilot con GKE Sandbox (gVisor), sujeto a validar compatibilidad con Chrome y la configuración regional elegida. Un aislamiento por misión, identidades separadas para navegador y código, red de salida mediada, límites y TTL. Chrome headless se controla por CDP interno; vista inicial por imágenes saneadas, luego WebRTC o noVNC autenticado para sesión en vivo y toma de control, nunca exponiendo CDP. Persistir checkpoints cifrados solo si procede; renovar sesión si el sitio lo exige. |
| Avisos por email | Recomiendo [Gmail API](https://developers.google.com/workspace/gmail/api/guides/sending) con un buzón remitente autorizado, OAuth de alcance `gmail.send` (no acceso al correo entrante) y credenciales en Secret Manager accesibles solo al notificador. Validar que la política de Workspace y el tipo de publicación OAuth admiten uso desatendido antes del piloto; verificar al destinatario, limitar volumen y deduplicar por notificación. Enviar resúmenes mínimos con enlaces a la app; nunca códigos, secretos o adjuntos sensibles por defecto. |
| Registro de capacidades | Capacidades versionadas con esquemas de entrada/salida, límites, permisos, red/datos, coste y riesgo: lectura/conectores, navegador, trabajo con código, pruebas, manejo de archivos y entrega. Antes de ejecutar, filtrar por permisos, disponibilidad, residencia y presupuesto; el planificador elige entre las restantes por adecuación, fiabilidad y coste. Preferir alternativas de lectura, entorno de pruebas y reversibles. Validar el plan y cada llamada con un guard independiente: el agente no puede instalar herramientas fuera del catálogo, darse permisos ni aprobar sus propias acciones. |
| Construcción y publicación | Si el objetivo lo requiere, el agente trabaja en rama y sandbox; Cloud Build ejecuta las pruebas pertinentes con identidad sin privilegio de producción. Artifact Registry conserva imágenes por digest; Cloud Storage conserva otros entregables versionados. Usar Cloud Run para entregables dinámicos y Firebase Hosting para estáticos si la CDN global está permitida. El destino es una elección del planificador dentro de destinos habilitados, no un requisito del producto. Preview separado, aprobación vinculada a digest/destino y rollback a revisión anterior cuando sea viable. |
| Plataforma | Terraform por entorno; primera etapa en dev19 y proyecto separado para producción si se aprueba. Workload Identity sin claves, Secret Manager + Cloud KMS/CMEK donde proceda. Controles VPC Service Controls para servicios compatibles, sin presentarlo como aislamiento de internet. Cloud Logging, Monitoring y Trace correlacionados por misión; alarmas de SLO, colas y fallos. Budgets alertan; Nexo aplica los topes de ejecución, concurrencia y gasto estimado. |

**Recuperación.** Firestore confirma estado y outbox en la misma transacción. Un publicador con lease reintenta y un reconciliador detecta leases expiradas; no se asume entrega única ni orden global. Consumidores deduplican por ID y versión. Un timeout de una compra, formulario o publicación no significa que no se ejecutó: verificar el efecto con un identificador externo o bloquear para revisión; no repetir a ciegas. Respaldos y restauración se prueban en un entorno separado.

## 3. Claude Pro: flujo A, pegar el código en Nexo

**Referencia comprobada.** En OpenBot [`provider-drivers.ts`](https://github.com/nightly-labs/openbot/blob/f767c0e509fd1388fa2d94556b0db5d121de69c4/src/backend/provider-drivers.ts) arranca `claude auth login --claudeai`. En un host sin navegador, [`cli-code-login.ts`](https://github.com/nightly-labs/openbot/blob/f767c0e509fd1388fa2d94556b0db5d121de69c4/src/backend/agent/cli-code-login.ts) detecta la URL impresa por el CLI y reenvía el código recibido de la app al proceso; [la guía de servidores](https://github.com/nightly-labs/openbot/blob/f767c0e509fd1388fa2d94556b0db5d121de69c4/docs/hosted-servers.md#providers) describe la experiencia. [`claude-client.ts`](https://github.com/nightly-labs/openbot/blob/f767c0e509fd1388fa2d94556b0db5d121de69c4/src/backend/claude-client.ts) consulta el estado y usa el Agent SDK con el binario oficial. `setup-token` no es el mecanismo de inicio de sesión normal de OpenBot.

**Decisión del titular: A, como OpenBot, para uso personal.** Se adopta como diseño y flujo del prototipo. **Riesgo de términos:** el consentimiento del titular no sustituye el permiso de Anthropic para [intermediar el inicio de sesión](https://code.claude.com/docs/en/legal-and-compliance) o para el [uso del SDK con suscripciones](https://code.claude.com/docs/en/agent-sdk/overview); validar esa modalidad antes de habilitarla con códigos reales. Si no se permite, ofrecer conexión directa al CLI o Routines, sin presentar esos flujos como el A.

### Flujo, datos y operación

1. **«Iniciar sesión con Claude».** IAP verifica al único titular. Nexo prepara un pod dedicado en GKE Autopilot `europe-west1` con identidad exclusiva y volumen persistente con CMEK para el perfil privado del CLI. El worker lanza `claude auth login --claudeai` en el binario oficial sin modificar. Mantiene un intento activo, cancelable y de corta duración, ligado al titular. La API expone la URL oficial detectada en la salida del CLI únicamente al titular y valida que pertenezca a los orígenes de autorización de Anthropic.
2. **«Abrir claude.ai» → «Pega el código».** El titular autoriza en la página oficial. El código de autorización se envía por HTTPS a la API autenticada y con protección CSRF, no por URL. La API lo entrega de inmediato solo al worker por HTTP interno sobre TLS, autenticado con identidad del workload. El worker valida titular, intento, caducidad y consumo único antes de entregarlo al stdin del CLI asociado. Mantenerlo solo en memoria; excluir el cuerpo y la salida bruta del CLI de logs, trazas, SSE y grabaciones (no usar Pub/Sub ni colas para el código). No reintentar automáticamente una entrega incierta: iniciar un nuevo intento.
3. **Verificar y ejecutar.** El CLI guarda la sesión en el volumen del worker. `claude auth status --json` confirma el estado tras el login, al arrancar y ante errores de autenticación; no presupone que exponga caducidad ni cuota numérica. Solo se publican metadatos de conexión. La ejecución de pasos usa el binario oficial; usar el Agent SDK con ese binario únicamente si la modalidad queda validada. El Operador y los demás subagentes no montan el perfil ni reciben credenciales; las acciones externas pasan por el guard de permisos.
4. **Reconectar y desconectar.** El CLI gestiona la renovación de su sesión. Si necesita intervención, Nexo pausa y ofrece volver al flujo A. Al desconectar, invalidar la conexión, cancelar intentos, terminar el proceso y ejecutar logout/eliminar el perfil dedicado; no conservar backups de credenciales. Indicar cómo revocar la sesión externa en Anthropic. Reconciliar cualquier acción externa en curso antes de reintentar.

```mermaid
sequenceDiagram
    actor Titular
    participant Nexo as Webapp y API Nexo
    participant CLI as CLI oficial · worker privado
    participant Claude as Anthropic
    Titular->>Nexo: Iniciar sesión con Claude
    Nexo->>CLI: Preparar worker y arrancar login oficial
    CLI-->>Nexo: URL de autorización del intento activo
    Nexo-->>Titular: Abrir claude.ai
    Titular->>Claude: Autorizar la suscripción
    Titular->>Nexo: Pegar código de un solo uso
    Nexo->>CLI: Entrega privada al intento activo
    CLI->>Claude: Completar sesión y guardarla localmente
    CLI-->>Nexo: Estado confirmado, sin credenciales
    Nexo->>CLI: Ejecutar paso autorizado
    CLI-->>Nexo: Resultado o señal de límite
```

| Estado visible | Transición y efecto |
|---|---|
| Desconectado | Sin sesión; ofrecer conexión. No enviar pasos a Pro. |
| Conectando | Worker listo o arrancando; esperar confirmación del CLI. Timeout o cancelación vuelve a Desconectado. |
| Conectado | Sesión confirmada; reanudar desde el último checkpoint y comprobar que el modelo está disponible para la cuenta. |
| Caducado | Falló la autenticación o se revocó la sesión; detener nuevos pasos, ofrecer Reconectar y conservar la cola. |
| Cuota agotada | Conservar checkpoint y esperar reinicio por defecto. Si el CLI no informa el próximo intento, usar backoff acotado o pedir intervención; no inventar porcentaje ni hora. |

**Modo alternativo.** Anthropic [documenta `claude setup-token`](https://code.claude.com/docs/en/authentication) como token de larga duración para scripts/CI. Si esa modalidad es adecuada para el piloto personal, el propio titular puede provisionarlo en Secret Manager con CMEK, fuera de la webapp y con acceso exclusivo de la identidad del worker. Rotar mediante una nueva versión y revocar la anterior; no intentar renovarla con endpoints privados ni extraer el OAuth interactivo. [Claude Code Routines](https://code.claude.com/docs/en/routines) sigue siendo una alternativa acotada: el titular autoriza solo una rutina concreta, no una sesión general.

**Cuota y fallback.** [Claude Pro](https://support.claude.com/en/articles/11145838-using-claude-code-with-your-pro-or-max-plan) comparte ventanas de cinco horas y semanales con otros usos del titular. Detectar señales documentadas de límite y mostrar solo el reinicio que informe el proveedor; si no hay dato, «Cuota no disponible». Registrar proveedor/modelo efectivo, motivo, coste estimado y siguiente intento por paso. Vertex solo según política aprobada: opt-in, tope por misión y por mes, y reserva de presupuesto antes de despachar. Nunca cambiar de proveedor para evitar una denegación de seguridad.

**Vertex en Bélgica.** Google documenta [Gemini 2.5 Flash](https://cloud.google.com/vertex-ai/generative-ai/docs/models/gemini/2-5-flash) y [Claude Sonnet 4.6](https://cloud.google.com/vertex-ai/generative-ai/docs/partner-models/claude/sonnet-4-6) con endpoint `europe-west1`; para Claude documenta procesamiento europeo **multirregional**, no exclusivamente belga. Movistar Studio anotó un `429` para Claude en `europe-west1` en dev19 en `docs/gcp.md`; también describe el uso de `global` y de otro modelo en `eu`. Es antecedente, no medición actual de Sonnet 4.6. Fase 0: comprobar permisos, facturación, catálogo y cuota efectiva del endpoint regional con una solicitud de prueba autorizada y sin datos sensibles. Sin capacidad en UE, usar otro modelo regional autorizado o esperar; no cambiar automáticamente a `global`. Esto no atribuye residencia UE al servicio de suscripción de Anthropic; validar por separado qué datos puede recibir.

## 4. Datos y contratos iniciales

| Agregado | Campos/estados importantes |
|---|---|
| `Workspace`, `CapabilityGrant`, `Connection` | Titular, miembros futuros, ámbitos (leer/enviar, registrar, comprar, publicar), cuenta/dominios, tope, vencimiento y revocación; conexión con referencia a secreto, nunca valor. |
| `Mission`, `PlanVersion`, `StepRun` | Objetivo, salida, estado (`queued/running/waiting/completed/failed/cancelled`), versión; nodos con dependencias y motivo de cambio; intentos con lease, presupuesto, checkpoint, proveedor/modelo y efecto externo. Plan inmutable por versión; conservar resultados de nodos ya completados, y reconciliar pasos en curso antes de activar una rama que los sustituya. |
| `Decision`, `AuditEvent` | Opciones, actor, expiración, versión/digest exactos, destino e importe; resolución atómica y una sola vez. Auditoría append-only con correlación, actividad y motivos saneados; sink con permisos separados y retención definida. |
| `AutomationRule`, `TriggerRun`, `ArtifactVersion` | Condición y acción, zona, próximo disparo, clave de deduplicación, estado, artefacto con URI privada, digest, tipo, permisos y procedencia. |
| `ToolCapability` | ID/versión, esquema, capacidades y efectos, restricciones de datos y de red, destino, coste/límites, política de aprobación y comprobación de disponibilidad. Cada paso registra la herramienta y versión elegidas. |

**API v1** (OIDC/IAP, autorización por recurso): `POST /v1/missions` con `Idempotency-Key` → 202 y ID; `GET /v1/missions/{id}` y `GET /v1/missions/{id}/events` por SSE con `Last-Event-ID`; `POST /v1/missions/{id}/cancel`; `POST /v1/decisions/{id}/resolve` con opción y versión esperada → 409 si cambió o caducó; CRUD de `/v1/automations` más `simulate` y `pause`; `POST /v1/webhooks/{source}` con firma de la fuente; `GET /v1/artifacts/{id}` con URL temporal tras autorización. Polling como respaldo de SSE.

**Eventos v1**: `mission.requested`, `plan.revised`, `step.requested`, `step.completed`, `step.failed`, `decision.requested`, `decision.resolved`, `automation.triggered`, `artifact.created`, `publication.completed`. Sobre común: `eventId, type, schemaVersion, workspaceId, correlationId, aggregateId, aggregateVersion, occurredAt, data`. En colas enviar IDs, no secretos ni contenido privado completo. Contratos OpenAPI + esquemas de eventos versionados con pruebas de compatibilidad.

**Monorepo propuesto:** `apps/web` (migrar `prototype/` al conectar API), `services/{api,orchestrator,operator,providers,notifications}`, `packages/{contracts,domain,ui,tools}`, `infra/terraform/{modules,environments}`, `tests/{integration,e2e,evals}`, `docs/{adr,runbooks}`. Imágenes e identidades independientes aunque compartan repositorio. Entrega inicial con Terraform interno y guía para conexión/primer objetivo; instalador guiado para el titular en fase final, sin pedir Owner permanente ni claves GCP. El paso nativo de Claude se completa fuera de la webapp.

## 5. Seguridad y criterios de parada

- Separar datos de instrucciones: web, correo y documentos son no confiables. Un agente propone acciones estructuradas; un guard no generativo valida destino, permiso, gasto y aprobación vigente **antes** de ejecutar. Tests con páginas y correos simulados que piden exportar datos o publicar; la herramienta debe denegarlo. No automatizar interacción con sitios o cuentas no autorizados.
- Lectura como permiso inicial. Pedir confirmación antes de gastar dinero, publicar, divulgar datos personales o ejecutar una acción irreversible. Los avisos al destinatario verificado no requieren confirmación por cada correo: es una capacidad previamente autorizada. Si cambia el precio, el destino o el contenido aprobado, invalidar la autorización. No almacenar tarjetas ni rellenar credenciales mediante el modelo; pausa y toma de control privada para login, MFA o CAPTCHA.
- Aislar previews HTML en origen separado, CSP restrictiva e iframe sandbox. Restringir redes y destinos de sandboxes, bloquear redes internas y metadatos, minimizar datos enviados a modelos y no entregarles secretos ni cookies. Cerrar streaming al perder permiso; no grabar durante introducción de credenciales. Exportar, borrar y aplicar vigencia a datos y auditoría.
- Kill switch por cuenta y por integración. Piloto: medir duración, intervenciones por misión, éxito por plantilla, acciones bloqueadas y gasto por misión. Objetivos iniciales a validar: 99,9% mensual para API privada y 95% de disparos aceptados en 60 s en carga del piloto; medir por separado retrasos de proveedor y éxito de tareas. No declarar disponibilidad antes de medirla.

## 6. Fases, entregables y aceptación

Estimaciones de esfuerzo, no fechas: **1 semana-persona ≈ 1 sesión Devin de alcance acotado** como unidad de planificación; no es equivalencia de duración ni sustituye revisión humana. Validar el acceso personal a Claude desde fase 0, en paralelo al primer corte del producto. Las políticas, facturación y cuotas de dev19 pueden alargar el calendario.

| Fase / épica | Entregable | Criterio de aceptación | Semanas-persona / sesiones |
|---|---|---|---:|
| **0 · Base y validación** | Arquitectura, permisos, GCP dev19/Bélgica, CI, identidades, presupuestos; validación del flujo A de Claude y modelos regionales | Entorno reproducible; prueba con códigos ficticios confirma caducidad, consumo único y ausencia en telemetría. Si la modalidad se valida, comprobar sesión personal con el CLI; si no, registrar el bloqueo | 2–3 |
| **1 · MVP: misiones y atención** | API/React, Runner personal, Vertex opcional, estado durable, plan v1/v2, registro mínimo de capacidades, bandeja, Chat y artefactos básicos | Ejecuta pasos paralelos y dependientes, reanuda al reiniciar, inserta un nodo y resuelve una decisión una sola vez. Verificar foco, reconexión, revocación y continuidad del plan sin exponer credenciales | 6–8 |
| **2 · Piloto 24/7** | Horarios, eventos/webhooks, monitor, agenda, avisos web/email saliente y control de cuota | Con la app cerrada disparan los tres tipos; se prueban duplicados y cambio de hora; un aviso se envía una sola vez en reintentos controlados y la decisión se resuelve en la webapp; cuota simulada no genera gasto sin autorización | 3–4 |
| **3 · Operador personal** | Sandbox, sesión guiada, capturas y toma de control, correo/web/documentos/registro/compra | En cuentas de prueba lee, completa un registro y simula una compra con importe; toma de control ante MFA; timeout no repite el efecto y se bloquea una orden inyectada | 5–7 |
| **4 · Construcción, validación y publicación** | Capacidades genéricas para diseñar, codificar, probar, operar en navegador y entregar o publicar; Lienzo con versiones y Entregables reproducibles | Dos objetivos distintos sin stack preseleccionado: el planificador elige recursos y pasos diferentes sin preguntar decisiones técnicas, usa una alternativa cuando falla una herramienta, entrega resultados verificables y no publica en staging sin aprobación; verifica rollback donde corresponda | 5–7 |
| **5 · Producto operable** | Instalación guiada, soporte, restauración, auditoría, evaluación y accesibilidad visual | El titular configura la webapp y conecta Claude mediante la modalidad validada; puede revocar email y Claude; se prueba restauración y controles de abuso, coste y carga | 2–3 |

**Total: 23–32 semanas-persona/sesiones**, incluye Runner personal y email saliente; excluye canales futuros. Lanzar MVP tras fase 1 y beta privada 24/7 tras fase 2. Orden inmediato: verificar políticas y presupuesto de dev19, validar el flujo oficial con el titular, montar entorno dev e implementar un primer objetivo completo con aprobación y trazas.

**Prueba opcional en fase 1 (+1–2 semanas-persona; total con prueba: 24–34).** Comparar [Goose](https://goose-docs.ai/) ([Apache 2.0](https://github.com/block/goose/blob/main/LICENSE)) con Claude Agent SDK directo como ejecutor de pasos en el worker aislado de GKE. Goose aporta subagentes dentro de un paso, recetas YAML y extensiones MCP/MCP Apps; [documenta Claude Code como proveedor mediante ACP](https://goose-docs.ai/docs/getting-started/providers). Probar los mismos pasos con ambos adaptadores y medir éxito, latencia y facilidad para aplicar permisos y auditar herramientas. Usar credenciales reales solo si se valida la modalidad personal; ACP no sustituye esa validación. Nexo conserva la orquestación 24/7, las aprobaciones, la replanificación del plan global y el Operador de navegador.

## 7. Equipo, costes y decisiones

**Equipo mínimo:** responsable de producto/diseño, un perfil full-stack y un perfil backend/GCP/seguridad; QA/evaluación y revisión de privacidad a tiempo parcial. Con dos ingenieros, varias épicas se solapan, pero seguridad del Operador y publicación son puertas de salida, no trabajo posponible.

**Costes GCP orientativos, USD/mes (no cotización):**

| Perfil | Plataforma, colas, almacenamiento y observabilidad | Sandbox y red | Modelos en Vertex | Total |
|---|---:|---:|---:|---:|
| Privado: 1 titular, ~100 misiones/mes, ~50 h de navegador/código bajo demanda, sin AlloyDB | 40–110 | 35–140 | 25–200 | **100–450** |
| Beta: ~1.000 misiones/mes, ~400 h de sandbox, sin AlloyDB | 90–250 | 180–500 | 130–650 | **400–1.400** |

Varían con región, almacenamiento del Runner y horas activas de cómputo, capturas, tráfico de streaming, minutos de Cloud Build y mezcla/tokenización de modelos. No incluyen Claude Pro, dominios, servicios externos, impuestos ni infraestructura de los entregables publicados. Usar la [calculadora GCP](https://cloud.google.com/products/calculator), fijar topes en el piloto y recalibrar con dos semanas de métricas antes de subir concurrencia.

| Decisión pendiente | Recomendación y momento |
|---|---|
| **¿Goose o Claude Agent SDK directo?** | Mantener el SDK directo como referencia. Adoptar Goose tras la prueba de fase 1 solo si reduce el trabajo de integración sin perder fiabilidad, aislamiento ni control de herramientas. |
| **¿Qué datos puede recibir cada proveedor?** | Nexo reside en Bélgica. Antes del piloto, confirmar retención y clasificar los datos que pueden enviarse a Claude Pro, a Vertex regional y por email; comprobar la cuota efectiva de dev19. No enrutar datos a un destino que incumpla la política. |
| **¿Con qué se prueba?** | Elegir buzón remitente/destinatario y cuentas de pruebas. Usar objetivos distintos para validar que el planificador elige herramientas y pasos sin tecnología impuesta. |
| **¿Cuánta autonomía y coste?** | Antes de activar reglas: autorizar gasto mensual, concurrencia, intervenciones obligatorias y política de fallos. No prometer que todos los portales admiten automatización; cuando la bloqueen, delegar en la persona o usar integración oficial. |
