# Identidad y aislamiento

Todo `/v1` exige identidad antes de ejecutar rutas, también sin `NEXO_ENTRYPOINT` y con variantes de mayúsculas. IAP verifica firma, emisor, audiencia y vigencia; `NEXO_ALLOWED_EMAILS` es la lista de admisión separada por comas. El `sub` firmado es `userId`, nunca un correo ni un encabezado proporcionado por el cliente.

Configura `NEXO_AUTH_MODE=iap`, `NEXO_OWNER_IAP_AUDIENCE` y `NEXO_ALLOWED_EMAILS` en producción. Sin configuración de autenticación, el proceso no arranca. Para desarrollo, `NEXO_AUTH_MODE=local` (o `NEXO_LOCAL_OWNER=1`) solo funciona con `NEXO_STORE=memory` fuera de producción. `scripted` por sí solo no habilita acceso.

Misiones, hilos, reglas y ejecuciones llevan `userId`. Los listados filtran en Firestore antes de ordenar/limitar; las lecturas, artefactos, cambios y aprobaciones comprueban el titular y responden como inexistentes ante otro usuario. Los trabajos internos autorizados no tienen identidad HTTP: recuperan la misión/regla persistida, y las rutinas transmiten explícitamente su titular al crear otra misión. No aceptan un titular enviado desde el navegador.

## Datos anteriores

`NEXO_LEGACY_OWNER_EMAIL` permite que el primer login IAP del titular histórico migre los documentos sin `userId`, usando su `sub` real. Solo actúa en el prefijo aislado `agente_`, es idempotente, verifica otra vez dentro de cada transacción y nunca reasigna documentos ya poseídos. No se inventa un uid ni se aplica a los datos de nexo-api. Las reglas antiguas sin titular esperan a esa migración.

También existe `scripts/backfill-user.ts`. Desde esta carpeta, con credenciales de Google disponibles, `NEXO_COLLECTION_PREFIX=agente_ node scripts/backfill-user.ts --user-id '<sub verificado>'` muestra un recuento sin escribir. Añade `--apply` para ejecutarlo. El uid se puede consultar en `/v1/health` tras autenticarse; nunca lo tomes de un encabezado sin verificar. La lectura de prueba contra dev19 se ha ejecutado sin modificar datos.

Los índices aislados declarados en `infra/terraform/user-indexes.tf` se han creado por REST en dev19. Antes de un futuro apply hay que importar esos índices y el bucket de resultados previamente aprovisionado al estado de la infraestructura aislada; no aplicar el stack compartido sobre nexo-api.

`npm test` usa identidades explícitas en sus fixtures. Las pruebas HTTP comprueban dos sesiones concurrentes, claves de idempotencia iguales, encabezados falsificados y cancelación ajena; las de almacenamiento comprueban hilos, ejecuciones, rutinas y aprobaciones de correo. No existe una identidad por defecto en el código de producción.
