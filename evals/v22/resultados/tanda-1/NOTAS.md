# P01 · tanda 1 · bloqueada antes del despliegue

Commit previsto: `4b2a57d733084a832beaac807f45dfa780031db3`, último `HEAD` observado de `claude/zealous-mayer-ptvxdx`. No se desplegó ningún commit ni se modificó código. Entorno previsto: `mov-dev19` / `europe-west1`, API y callbacks nuevos de Cloud Run, broker nuevo y Jobs en GKE `nexo-autopilot`, colecciones `agente_v22_`. Configuración prevista, no aplicada: `NEXO_ENGINE=runner`, `NEXO_COLLECTION_PREFIX=agente_v22_`, `NEXO_RUNNER_MISSION_BUDGET_CENTS=150`, `NEXO_RUNNER_DAILY_BUDGET_CENTS=800`, `NEXO_RUNNER_BALANCED_MODEL=claude-opus-5-5`, `NEXO_ANTHROPIC_VERTEX_LOCATION=global`, sin `NEXO_FLAGS`.

## RBAC de GKE verificado

- `nexo-agente-v22-runner` respondió `200 Active`. Ambos roles y ambos RoleBindings respondieron `200`: `nexo-v22-api-jobs` permite `get/delete`; `nexo-v22-callbacks-jobs` permite `create/get/delete`. Las vinculaciones contienen los correos e IDs numéricos de las dos SA verificadas en IAM.
- Las dos identidades tienen `roles/container.clusterViewer` condicionado a `nexo-autopilot`. `claude-deployer` tiene `iam.serviceAccounts.actAs` sobre ambas. Sondas Cloud Run bajo las dos SA reales comprobaron con `SelfSubjectAccessReview` (HTTP 201) que API permite `get/delete` y no `create`, y callbacks permite `create/get/delete`. No se crearon Jobs de misión en GKE.
- No se usó el namespace compartido `nexo-agente-runner`: su política de admisión fija otro entorno a un único digest. v2.2 tiene políticas propias, descritas abajo.

## Auditoría de permisos · P01 y P08

- **Runtime:** las dos SA reales, autenticadas con tokens del servidor de metadatos de Cloud Run, crearon, leyeron y eliminaron un documento sintético en `nexo/agente_v22_iam_probe` (200 en cada operación). Ambas obtuvieron `cloudtasks.tasks.create` en `nexo-v22-runner` y `nexo-v22-automations` y `aiplatform.endpoints.predict` (200 / `true`); no se encolaron tareas ni se hicieron inferencias.
- **Despliegue, verificador y registro:** `claude-deployer`, usando una clave efímera, confirmó `run.services.create/update/setIamPolicy`, `cloudbuild.builds.create/get`, lectura/escritura del repositorio Artifact Registry `nexo` y `aiplatform.endpoints.predict` para el juez y `verifier-run.mjs`. No tiene acceso al repositorio alternativo `nexo-agente`; puede publicar las imágenes v2.2 en `nexo` con tags nuevos. Se crearon, ejecutaron y borraron cuatro Jobs temporales de Cloud Run, y sus registros se leyeron realmente con `gcloud logging read`. El código del verificador apunta a `locations/global` para Anthropic y Gemini; las sondas comprobaron IAM, no la cuota ni la disponibilidad de los modelos.
- **IAP y banderas:** verificado `roles/iap.httpsResourceAccessor` a nivel de proyecto para el titular de pruebas confirmado por Denis. `PATCH /v1/flags` exige `ownerVerified` en remoto para `broker.multi` y `verify.block`. El bloqueo actual se detalla abajo.
- **Artefactos:** el bucket `gs://mov-dev19-nexo-v22-artifacts` y su política IAM respondieron `200` en la última comprobación. Está en `EUROPE-WEST1` con acceso uniforme, y ambas SA v2.2 tienen `roles/storage.objectUser` sin condición.
- **Facturación:** no se encontró un dataset de exportación de costes en el proyecto visible. Denis dejó Facturación fuera; cuando se ejecute la tanda, se informará el gasto estimado de `model.call`, no el cargo real.

## Despliegue v2.2 en dev19

- Fuente: `4b2a57d733084a832beaac807f45dfa780031db3`. API y callbacks usan `europe-west1-docker.pkg.dev/mov-dev19/nexo/nexo-v22-api@sha256:a41c441299a5260aef2c93a2cb0d18b549411af564a57d3fd31b323962db2515`.
- Servicios en `mov-dev19/europe-west1`: [nexo-v22-api](https://nexo-v22-api-70678129241.europe-west1.run.app/), [nexo-v22-callbacks](https://nexo-v22-callbacks-70678129241.europe-west1.run.app/) y [nexo-eval-fixtures](https://nexo-eval-fixtures-70678129241.europe-west1.run.app/) (público, máximo dos instancias).
- API y callbacks: `NEXO_ENGINE=runner`, `NEXO_FIRESTORE_DATABASE=nexo`, `NEXO_COLLECTION_PREFIX=agente_v22_`, `NEXO_RUNNER_MISSION_BUDGET_CENTS=150`, `NEXO_RUNNER_DAILY_BUDGET_CENTS=800`, `NEXO_RUNNER_BALANCED_MODEL=claude-opus-5-5`, `NEXO_ANTHROPIC_VERTEX_LOCATION=global`, sin `NEXO_FLAGS`. Cola `nexo-v22-runner` para el Runner y `nexo-v22-automations` para automatizaciones y misiones; ambas en estado `RUNNING`.
- `NEXO_RUNNER_ARTIFACT_BUCKET=mov-dev19-nexo-v22-artifacts`; `NEXO_OUTPUT_BUCKET=nexo-agente-artifacts-v22-mov-dev19` con `roles/storage.objectUser` para ambas SA. El nombre del primer bucket no cumple la validación de `GcsSiteObjects` como bucket de salidas y, al usarlo para ambos, callbacks falló al arrancar con `ZodError`. El segundo bucket permite arrancar sin cambiar el producto ni leer del bucket de otro entorno.
- GKE: `NEXO_RUNNER_NAMESPACE=nexo-agente-v22-runner`; broker `nexo-v22-broker` (una réplica lista), identidad vinculada a la SA de callbacks, TLS y políticas propias de red y admisión. El broker conserva su imagen. Los Jobs v2.2 usan `europe-west1-docker.pkg.dev/mov-dev19/nexo/nexo-runner@sha256:e5aaa24819a639e6541f9651c12325840b51a0e104cf2f4792111c60de2e0c66`, publicada con etiqueta `v22-4b2a57d`: mismo digest, nombre de imagen exigido por el validador del Runner. La política de admisión del namespace v2.2 y las revisiones `nexo-v22-api-00002-qkw` y `nexo-v22-callbacks-00004-rv8` apuntan a esa referencia.
- Fixtures: `/caida` → 503; la ficha de La Lumbre → 200 y `60,50 €`. `/healthz` devuelve 404 de Google en las dos URL públicas: es una ruta reservada por el frontend de Cloud Run, no un fallo del fixture. El mismo handler local devuelve `HTTP 200 ok`. Callbacks privados: el GET anónimo a `/internal/claude/health` devuelve 403 en Cloud Run; contra la imagen local devuelve 404. No se habilitó acceso anónimo.

## IAP corregido y sesión verificada en Chrome

Los GET de `iapSettings` de `nexo-agente`, `nexo-api` y `nexo-v22-api` devolvieron HTTP 200. El cliente de v2.2 carecía del sufijo `.apps.googleusercontent.com`, presente en ambos servicios de referencia. El hash del secreto de v2.2 coincidía con el de `nexo-agente`; ninguno tenía `loginHint` ni `programmaticClients`. El PATCH sin `updateMask` corrigió el ID solo en v2.2 (HTTP 200, confirmado por GET). El GET anónimo de `/v1/health` devuelve HTTP 302 a Google con `client_id=70678129241-00jl20it60k12e5e6326jkjfd7rrg9ue.apps.googleusercontent.com` y la misma URI de redirección que ambos servicios de referencia:

```text
https://iap.googleapis.com/v1/oauth/clientIds/70678129241-00jl20it60k12e5e6326jkjfd7rrg9ue.apps.googleusercontent.com:handleRedirect
```

Tras el inicio de sesión de Denis, `GET /v1/health` respondió HTTP 200 con `ownerAccess: true` y el correo de pruebas esperado. La petición se hizo desde la pestaña Chrome del API v2.2 con credenciales del mismo origen; no se extrajeron ni registraron cookies o tokens. No hace falta editar el cliente OAuth en la consola.

## Índices de Firestore

Las lecturas autenticadas de `/v1/routines` y `/v1/missions` devolvieron HTTP 500. Cloud Logging registró `upstreamCode: 9`; las consultas directas con el filtro `userId` y orden descendente por `createdAt` devolvieron `FAILED_PRECONDITION: The query requires an index`. `FirestoreAutomations.list` ejecuta esa consulta para las rutinas; `GET /v1/missions` llama también a `FirestoreStore.list` para incluir misiones anteriores. Se crearon los dos índices de ámbito `COLLECTION` solo en la base `nexo` para `agente_v22_nexo_automations_v1` y `agente_v22_nexo_missions_v1`. Las dos operaciones terminaron en `SUCCESSFUL`; las mismas peticiones autenticadas devolvieron HTTP 200. No se tocaron índices de otras colecciones.

## Evaluación y coste

Para desplegar, comprobar GKE, IAM y Firestore y ejecutar el juez se usaron claves efímeras de `claude-deployer` mantenidas en memoria. Se usó el `fetchImpl` inyectable de `httpApi` para ejecutar las peticiones desde el Chrome autenticado; no hubo cambios en el código de evaluación ni de producto. No se consultó Facturación.

La [sonda](models-available.json) devolvió HTTP 200 para Opus 5.5, Haiku 5.5, Gemini 4 Carbon, Neon e Hydrogen y Gemini 2.5 Flash; Fable 5.2 devolvió 429 (`quota`) y Sonnet 5.5, 404 (`off`).

### Parte A

[Informe](report.md): 2/15 aprobados (M1-literal y M1-d), ningún «Hecho» falso. M3: 0/6. M1: 2/9. QA20 no llegó a arrancar: 6,53 USD acumulados en el driver + 1,50 USD de reserva para QA-01 > 8 USD. Gemini 4 Carbon respondió como juez, sin 404/429; puntuó el texto final, no las tarjetas ni las solicitudes de atención.

Evidencia de los casos rojos:

- **M3-a / M3-c:** consultaron los fixtures y terminaron en `waiting_user`. `attention.requested` contiene, respectivamente, cinco opciones del 12 al 16 de diciembre y la ausencia de opciones por 20 €. No hubo respuesta final que el comprobador pudiera evaluar; M3-a también excedió los 5 minutos.
- **M3-b / M3-e:** llegaron al timeout en `queued` después de ejecutar herramientas de búsqueda/consulta. No quedó respuesta con enlaces/fechas (M3-b) ni aclaración de mes (M3-e). El estado no demuestra que nunca arrancaran.
- **M3-d / M3-f:** el driver envió el seguimiento, pero agotó el tiempo en `running` sin respuesta nueva en la misma misión. M3-d tenía una decisión registrada para el encargo original, no una respuesta a la modificación; M3-f no confirmó ni pagó la reserva.
- **M1-a / M1-b:** `tool.completed` registró `propose_routine`, pero al timeout no había respuesta con valores de las métricas. M1-a dejó una rutina diaria a las 08:00; quedó pausada tras limpiar.
- **M1-c:** `attention.requested` preguntó por la hora e indicó que no había correo conectado. No quedó rutina diaria ni respuesta final con el release.
- **M1-e:** `attention.requested` sí avisó de la caída y de la falta de correo conectado; no hubo respuesta final con ese aviso para el comprobador.
- **M1-f / M1-g:** timeout sin respuesta posterior al seguimiento. En M1-g el comprobador vio una rutina todavía activa; se apagó en la limpieza.
- **M1-h:** `attention.requested` pidió conectar el correo, sin proponer métricas en la respuesta evaluada.

### Parte B

- [Sombra](../tanda-1b-sombra/report.md): se verificó la bandera en `shadow`; M3-a fue 0/1 (0,58 USD de misión), con una decisión en `attention.requested` pero sin respuesta final. Las 15 elecciones `broker.choice` usaron Opus 5.5, el modelo de la misión. QA-01 y QA-05 no se iniciaron.
- [Encendido](../tanda-1b-on/report.md): se verificó la bandera en `on`, pero no arrancó ningún caso (0 USD de fase). El límite acumulado efectivo fue 8,5342 USD (gasto A del driver + 2 USD para B, menor que los límites nominales de 9,50/10 USD). Con 7,11 USD acumulados la reserva de 1,50 USD ya no cabía. No hay comparación de ejecución en `on` ni prueba de `/internal/gemini` desde un job.
- Los logs B sombra contienen 15 `model.call`: 13 con esfuerzo `medium` y 2 con `default`. No se registraron en esa exportación `model.retry`, `model.throttled`, `model.refusal`, `runner.model_fallback`, `gemini.param_rejected` ni un 400 de Vertex. `verify.block` no se tocó; `GET /v1/me/flags` confirmó `broker.multi=off` al final.

### Coste y capturas

El informe del driver acumuló **7,1143 USD**, incluyendo **0,0615 USD** estimados del juez. Cloud Logging registró **7,5898 USD** en `model.call` (A y sondas: 6,9924; B sombra: 0,5974; B on: 0), de los que 0,0044 USD corresponden a sondas. Son estimaciones distintas; los eventos incluyen llamadas que no están reflejadas en el coste de misión del informe y no incluyen al juez, que llamó a Vertex desde el driver. No se consultó Facturación. Los 80 USD son el tope de todo el plan, no de esta tanda.

La comprobación autenticada final devolvió 0 rutinas activas y 0 misiones activas. Capturas locales del estado real: `/home/ubuntu/.local/share/nexo-v22-M1-a-rutina.png` (rutina de las 08:00 pausada) y `/home/ubuntu/.local/share/nexo-v22-M3-a-estado-real.png` (cinco alojamientos en la línea de estado; misión cancelada en la limpieza, no completada). Ambas muestran también un aviso de error de la interfaz cuya causa no se comprobó. No hay captura de QA20: no se ejecutó.

## Revocación

`gcloud iam service-accounts keys delete` confirmó el borrado de las claves efímeras. Las consultas filtradas por cada identificador devolvieron `[]`; [keys-list.txt](keys-list.txt) conserva las verificaciones.
