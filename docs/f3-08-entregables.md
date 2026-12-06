# F3-08 · Entregables

## Integración en `nexo-agente`

- Crear `deliverableService({ db, missionCollection, shareCollection, bucket, origin })` con el cliente Firestore del entorno. `origin` es el origen HTTPS canónico de Brisa.
- En el runner, llamar a `service.generate(workspace, model, { uid, missionId, kind, prompt, id? })` desde la herramienta de entregables. `uid` y `missionId` proceden del contexto verificado del trabajo, no del modelo. Al corregir, pasar el mismo `id`: usa el contenido de la última versión y el guardado rechaza actualizaciones simultáneas sobre esa misma versión. Se puede inyectar el modelo de la misión o usar `vertexDeliverableModel(project, request)` con un cliente autorizado por ADC.
- Usar un `RunnerWorkspace` de F1 con su adaptador de subida; si el runner es local al pod, `service.localWorkspace('/work')` usa el `LocalRunnerWorkspace` real y sube a GCS con objetos nuevos. El contrato de subida devuelve un prefijo `gs://BUCKET/DIRECTORIO` exclusivo de la revisión; no sobrescribir sus objetos. El contrato de F1 aún no enumera `slides` en `uploadArtifact`; en el transporte se usa `file`, y el registro, el API y el evento conservan el tipo `slides`.
- Para conversiones, usar la imagen de `services/runner/templates/Dockerfile`: incluye `pandoc`, `chromium`, `python3` y `python3-openpyxl` en el pod, no en el worker de navegador. El HTML no puede usar la red ni ejecutar scripts generados por el modelo.
- Montar `service.handle(request, uid)` en el host HTTP de `nexo-agente`. En las rutas de propietario, pasar solo el `uid` que ha comprobado el middleware; el servicio vuelve a verificar la pertenencia de la misión. Resolver `undefined` con el router normal. Exponer `GET /v1/shared/artifacts`, la ruta SPA `/entregables/compartidos` y los recursos estáticos que necesita, sin sesión, a través de un origen canónico; no abrir el resto del API. El secreto del enlace va en el fragmento y en la cabecera `Authorization`, nunca como parámetro de URL enviado al servidor. No registrar cabeceras de autorización. La vista no permite edición ni exportaciones desde el API compartido.

## Configuración e infra

| Configuración del host | Valor |
| --- | --- |
| `GOOGLE_CLOUD_PROJECT` | Proyecto de Nexo; para la prueba de Vertex, `mov-dev19`. Usar ADC/Workload Identity, no claves en el entorno desplegado. |
| `NEXO_FIRESTORE_DATABASE` | Base de Firestore de `nexo-agente`; pasarla al constructor del cliente. |
| `NEXO_COLLECTION_PREFIX` | Prefijo de las colecciones de `nexo-agente`. Pasar la colección de misiones existente (`…nexo_missions_v1`) y una colección de compartidos del mismo prefijo (`…nexo_artifact_shares_v1`). |
| `NEXO_ARTIFACTS_BUCKET` | Bucket privado de GCS, p. ej. el ya declarado como `nexo-agente-artifacts-${project}`. |
| `NEXO_PUBLIC_ORIGIN` | Origen público canónico del front y de los endpoints montados; se usa para construir enlaces y validar el `Origin` de la creación. |

Son entradas del servicio a conectar en el host; no se añaden variables al despliegue existente. El runner necesita `storage.objects.create` y la identidad lectora `storage.objects.get` en el bucket privado; la identidad de persistencia requiere acceso a Firestore (`roles/datastore.user` o equivalente). Para el adaptador de Vertex, conceder al runner acceso a predicciones de Vertex (`roles/aiplatform.user` o equivalente). No habilitar acceso público al bucket.

Firestore crea `artifacts/{id}`, `artifacts/{id}/versions/{n}` y `events/{seq}` bajo la misión; las capacidades compartidas se guardan por hash en la colección independiente. El listado y las versiones solo necesitan los índices simples predeterminados (`createdAt` y `version`). No hay backfill de entregables. El productor de eventos del host debe compartir el cursor transaccional `lastEventSeq` y el formato de documento numérico de 12 posiciones; si había eventos canónicos antes de conectar este módulo, inicializar el cursor a la última secuencia. Los eventos previos del API antiguo no se modifican.

No se configura ningún ingreso, IAM, colección ni despliegue en esta rama. El router HTTP y la herramienta del host deben conectar el módulo al integrar F1.
