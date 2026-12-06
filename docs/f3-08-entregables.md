# F3-08 · Entregables

## Integración en `nexo-agente`

- `projectApplication` compone las rutas de proyectos y entregables; el host HTTP de `nexo-agente` debe invocar su `handler` con el autenticador real. El servicio usa `NEXO_APP_ORIGIN` como origen canónico de Brisa.
- Registrar en el runner la herramienta con `deliverableToolInput` y `service.bindTool(workspace, model, { uid, missionId })`. `uid` y `missionId` proceden del contexto verificado del trabajo, no del modelo. Al corregir, pasar el mismo `id`: usa el contenido de la última versión y el guardado rechaza actualizaciones simultáneas sobre esa misma versión. Se puede inyectar el modelo de la misión o usar `vertexDeliverableModel(project, request)` con un cliente autorizado por ADC.
- Usar un `RunnerWorkspace` de F1 con su adaptador de subida; si el runner es local al pod, `service.localWorkspace('/work')` usa el `LocalRunnerWorkspace` real y sube a GCS con objetos nuevos. El contrato de subida devuelve un prefijo `gs://BUCKET/DIRECTORIO` exclusivo de la revisión; no sobrescribir sus objetos. El contrato de F1 aún no enumera `slides` en `uploadArtifact`; en el transporte se usa `file`, y el registro, el API y el evento conservan el tipo `slides`.
- Para conversiones, usar la imagen de `services/runner/templates/Dockerfile`: incluye `pandoc`, `chromium`, `python3` y `python3-openpyxl` en el pod, no en el worker de navegador. El HTML no puede usar la red ni ejecutar scripts generados por el modelo.
- Exponer `GET /v1/shared/artifacts`, la ruta SPA `/entregables/compartidos` y sus recursos estáticos sin sesión a través del origen canónico; no abrir el resto del API. En las rutas de propietario, el handler solo pasa el `uid` comprobado por el autenticador y el servicio vuelve a comprobar la pertenencia. El secreto del enlace va en el fragmento y en la cabecera `Authorization`, nunca como parámetro de URL enviado al servidor. No registrar cabeceras de autorización. La vista no permite edición ni exportaciones desde el API compartido.

## Configuración e infra

| Configuración del host | Valor |
| --- | --- |
| `GOOGLE_CLOUD_PROJECT` | Proyecto de Nexo; para la prueba de Vertex, `mov-dev19`. Usar ADC/Workload Identity, no claves en el entorno desplegado. |
| `NEXO_FIRESTORE_DATABASE` | Base de Firestore de `nexo-agente`; pasarla al constructor del cliente. |
| `NEXO_COLLECTION_PREFIX` | Prefijo aislado de F1, p. ej. `agente_`; se aplica a `users` y a `nexo_artifact_shares_v1`. |
| `NEXO_RUNNER_ARTIFACT_BUCKET` | Bucket privado de GCS, p. ej. `nexo-agente-artifacts-${project}`. El host admite `NEXO_RUNNER_UPLOADS_BUCKET` como alias de la configuración de proyectos. |
| `NEXO_APP_ORIGIN` | Origen canónico del front y los endpoints; se usa para construir enlaces y validar la creación. |

Son entradas del servicio a conectar en el host; no se añaden variables al despliegue existente. El runner necesita `storage.objects.create` y la identidad lectora `storage.objects.get` en el bucket privado; la identidad de persistencia requiere acceso a Firestore (`roles/datastore.user` o equivalente). Para el adaptador de Vertex, conceder al runner acceso a predicciones de Vertex (`roles/aiplatform.user` o equivalente). No habilitar acceso público al bucket.

Firestore crea `artifacts/{id}`, `artifacts/{id}/versions/{n}` y `events/{seq}` bajo `{prefix}users/{uid}/missions/{missionId}`; las capacidades compartidas se guardan por hash en la colección independiente. El listado y las versiones solo necesitan los índices simples predeterminados (`createdAt` y `version`). No hay backfill de entregables. F3 comparte el cursor transaccional `eventSeq` y los IDs de 16 dígitos de F1. Si ya hay eventos sin cursor sincronizado, inicializarlo al mayor `seq` antes de habilitar los escritores. Los eventos previos del API antiguo no se modifican.

No se configura ningún ingreso, IAM, colección ni despliegue en esta rama. El router HTTP y la herramienta del host deben conectar el módulo al integrar F1.
