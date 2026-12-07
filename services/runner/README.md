# Runner de misiones F1

Una ejecución toma una misión y sale al terminar, pausar o pedir una decisión.
El SDK usa Claude Opus 5.5 en Vertex global a través de un proxy HTTP local
autenticado; las credenciales de Google no se pasan al CLI. La búsqueda usa
grounding de Gemini; no se usa WebSearch nativo de Claude. Los diagnósticos de
transporte no son parte de los eventos de chat.

## Ejecución local

```sh
npm ci
npm run check
npm test
NEXO_RUNNER_STORE=memory NEXO_RUNNER_GOAL='Compara tres proveedores de CRM para una pyme española y recomiéndame uno' \
  NEXO_RUNNER_RESULTS="$HOME/nexo-f1-opus" node main.ts
```

La prueba real usa ADC o la credencial `GCP_DEV19_SA_KEY` ya configurada en el
entorno del proceso padre. `NEXO_RUNNER_MODEL=scripted` habilita la ejecución sin
red solo con el almacén en memoria y fuera de producción. El directorio de salida
contiene `result.json`, el perfil local y los artefactos. No publicar perfiles.

## Almacenamiento y contrato del Job

- Job: `MISSION_ID`, `USER_ID`, `NEXO_RUNNER_SEQ`, `NEXO_RUNNER_MODEL`,
  `NEXO_RUNNER_STORE_URL`, `NEXO_RUNNER_TOKEN`, `NEXO_RUNNER_PROXY_CA` y
  `NPM_REGISTRY` (si se configura).
- El Job no tiene credenciales de Google. El broker valida el lanzamiento con
  callbacks antes de llamar a Vertex global o consultar páginas públicas. Para
  reproducir el circuito local con Opus, ejecutar `node smoke-proxy.mjs RUTA`
  desde este directorio, con dependencias instaladas en runner/API y credenciales
  de Vertex solo en el proceso padre.
- Firestore: `{NEXO_COLLECTION_PREFIX}users/{uid}/missions/{missionId}`.
  `eventSeq` asigna los identificadores de `events/{seq}` (16 dígitos);
  `launchSeq` impide que un Job antiguo escriba eventos para un lanzamiento nuevo.
  Se guardan mensajes y `deliveredAt` en `messages`, referencias en `artifacts`,
  decisiones en `attention` (con índice `users/{uid}/attention/{id}`) y efectos en
  `toolUses/{toolUseId}`. Un efecto incierto no se vuelve a ejecutar automáticamente.
  El gasto diario se acumula en `users/{uid}/usageDays/{YYYY-MM-DD}` (UTC).
- Cloud Storage: `users/{uid}/missions/{missionId}/{sessions,artifacts}/…`.
  `sessionRef` apunta a una copia del perfil SDK guardada al terminar el turno.
- SIGTERM interrumpe la sesión, intenta guardar y concede hasta 19 s al cierre.
  En producción requieren validación conjunta el broker, sus permisos y la
  política de salida; la prueba local no utiliza Firestore ni GCS.
- El workspace no es un sandbox por sí solo. No habilitar generación con
  ejecución de código en el mismo entorno que las credenciales ni abrir la red
  del runner de misiones para hacer funcionar las pruebas locales.

## F3: imagen de proyecto y enganche

Después de apilar las plantillas de F3:

```sh
docker build --target project-tools --build-arg NPM_REGISTRY="$NPM_REGISTRY" \
  -t nexo-project-tools services/runner/templates
docker build --build-arg RUNNER_BASE=nexo-project-tools -f services/runner/Dockerfile .
```

`prepareProjectTools()` carga `designPrompt()` y enlaza `verifyProject()` solo si
el módulo de F3 está presente. Una misión de proyecto pasa esta configuración a
`runMission()` para añadir las indicaciones al prompt y verificar el build en
`artifact_save`. El Job estándar mantiene deshabilitada la entrega web: F3 debe
proporcionar un workspace aislado y las callbacks de revisión y corrección.
El Job de proyecto debe limitarse a 4 GiB y permitir salida solo hacia el proxy
npm aprobado y los brokers autorizados, no al navegador compartido.

El arranque remoto materializa una plantilla en `project/` y habilita únicamente
la herramienta `shell` del workspace aislado, sin heredar credenciales en sus
subprocesos. Los runs locales con ADC no la habilitan. Para editar, el RPC
`/internal/runner/project` comprueba el token y la secuencia del lanzamiento y
restaura las fuentes verificadas del proyecto del mismo usuario, no una plantilla
nueva. Un proyecto indicado explícitamente que no exista o esté dañado falla
cerrado. La restauración admite hasta 8 MB de fuentes y no admite rutas de escape,
enlaces ni archivos de credenciales. `artifact_save` recibe `path: "project"` y
`template: "web"`; el verificador sigue ejecutando todos sus controles antes de
guardar una nueva versión.
