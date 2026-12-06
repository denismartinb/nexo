# F5-06 · Seguridad y registro de auditoría

## Política de uso aceptable

Publica solo contenido lícito, propio o autorizado. Se prohíbe suplantar a organizaciones o
personas, pedir contraseñas, códigos de verificación o datos de pago, engañar
sobre quién presta un servicio, o redirigir a otra página para obtener datos sensibles.
No publiques datos personales ni marcas de terceros sin base legítima y permiso;
no uses Nexo para distribuir software malicioso ni para ocultar el destino de enlaces.

Las rutas actuales de activación privada verifican la versión aprobada y bloquean
señales de phishing y suplantación antes de escribir. El filtro es conservador:
no admite formularios, documentos incrustados ni redirecciones HTML en estas
activaciones. Una coincidencia se resuelve corrigiendo el contenido y pidiendo
una nueva aprobación; no hay omisión automática. La heurística no certifica la
legitimidad de todo el contenido, no interpreta código dinámico y no sustituye la
moderación. No habilita publicación pública: cualquier publicador futuro de F3
debe reutilizar el control en su punto de activación, usar un dominio separado del
de la app y disponer de denuncia, revisión y retirada de sitios.

## Auditoría y aprobación

- `GET /v1/audit?limit=30&before=…` requiere sesión y responde `private, no-store`.
  En Brisa: **Cuenta y ajustes → Registro de auditoría**. Incluye fecha, actor,
  acción, referencia, resultado y aprobador si hay constancia autenticada; no
  incluye prompts, correos, URLs, cookies ni secretos. Los envíos de navegador,
  activaciones, cambios de versión y publicaciones privadas de una misión
  también se registran en sus `events`; el correo de automatización no tiene
  misión asociada y queda en el registro de usuario.
- La colección `nexo_audit_v1/<sha256(uid)>/events` respeta `NEXO_COLLECTION_PREFIX`.
  No requiere backfill: una prueba histórica sin actor autenticado no se puede reconstruir.
  El exportado y borrado de cuenta deben recorrer esa subcolección, no solo su documento padre.
- La aprobación común de misión se liga por HMAC al usuario, decisión, opción,
  versión, definición del paso y, para proyectos, digest aprobado. No se firma en
  el cliente. Las decisiones pendientes se pueden resolver tras activar la firma;
  una aprobación antigua sin firma no satisface un paso sensible aún sin ejecutar,
  que se vuelve a ofrecer para aprobación. El comprobante no se devuelve en API.
- El navegador aislado solo usa el actor **usuario** a partir de (1) token de servicio
  con audiencia propia y correo verificado de la web autorizada y (2) delegación
  HMAC que firma UID, sesión, acción completa (incluida revisión) y vencimiento de
  30 s. La identidad de callbacks solo tiene permisos de agente. El consumidor
  debe validar primero el esquema de la acción, conservar la revisión de sesión
  monotónica, validar el identificador de aprobación pendiente y no aceptar el
  campo `actor` de la petición. El worker compartido no cambia.
- Firestore y efectos externos, como Gmail y GCS, no comparten transacción. Si el
  proceso cae entre el efecto y la escritura de auditoría, este no es un registro
  transaccional completo; el estado `uncertain` no confirma un envío. No reintentar
  manualmente un efecto incierto sin verificarlo en destino.

## Convergencia con la arquitectura objetivo §11

- Las observaciones web y los resultados de misión que se envían al modelo se
  envuelven y etiquetan como contenido no fiable. Los envíos del navegador y las
  activaciones de sitios siguen sujetos a aprobación explícita.
- Esta rama usa `Mission.decisions` como registro de aprobación firmado y los
  `events` del documento de misión actual. Al integrar el runtime objetivo,
  trasladar la verificación al documento `attention` y los efectos a la
  subcolección de eventos del nuevo contrato.
- La separación del runner y su permiso limitado al prefijo de misión, el
  almacén de tokens OAuth de los conectores y las políticas de otros namespaces
  dedicados corresponden a sus respectivos componentes. No extender esta
  política al namespace compartido `nexo`. La checklist legal debe aprobarse
  antes de abrir el acceso a terceros.

## Despliegue (no ejecutado)

1. Infra aprovisiona `nexo-callbacks@mov-dev19.iam.gserviceaccount.com` con acceso
   a la base Firestore `nexo`, Vertex, escritura/lectura de objetos en
   `nexo-agente-artifacts-mov-dev19`, encolado en las colas de misión y automatización,
   publicación solo al tema `nexo-automation-events` y `actAs` solo sobre
   `nexo-automation`. Invocadores Cloud Run quedan restringidos a Scheduler,
   automatización y desplegador ya declarados. El desplegador de callbacks
   necesita `iam.serviceAccounts.actAs` en la SA nueva; no se amplían roles de
   `claude-deployer` ni se presume que puede crear IAM.
2. Crear una versión aleatoria independiente (mínimo 32 caracteres) para
   `nexo-agente-approvals-hmac` y `nexo-agente-browser-hmac` en Secret Manager;
   publicar versiones fuera de Terraform para no almacenar material en el estado.
   Poner `nexo_agente_approval_key_version` y la versión de web en el mismo número fijo.
   Inyectar `NEXO_APPROVAL_HMAC_KEY` en la web nueva y callbacks. Conceder
   acceso de lectura de ambos secretos solo a la SA de web nueva, indicada por
   `nexo_agente_web_service_account`; callbacks solo lee el de aprobaciones.
   Rotación: coordinar consumidores y volver a pedir las aprobaciones pendientes
   de ejecución firmadas con la clave anterior.
3. Integrar `services/browser-worker/authorization.mjs` en el servidor aislado de
   F2: llamar a `verifiedBrowserCaller(authorization, { web, callbacks })` en
   toda ruta excepto salud, y a `authorizedActor` con su retorno en las acciones.
   Usar el correo de la SA web en `NEXO_BROWSER_CALLER` y el de la SA interna
   en `NEXO_BROWSER_CALLBACKS_CALLER` en el worker aislado.
   Inyectar `NEXO_BROWSER_HMAC_KEY` en la web dedicada y en ese worker
   (Secret Manager → secreto de Kubernetes con acceso restringido; sin guardar el
   valor en repositorio ni Terraform). Configurar
   `NEXO_BROWSER_AUDIENCE=nexo-agente-browser-worker`, `NEXO_BROWSER_URL` y
   `NEXO_BROWSER_CA_PEM` en el cliente que use el worker aislado. Cualquier
   consumidor desde callbacks se habilita solo con el destino aislado; no hereda
   las variables ni el acceso a Chrome, Claude o workspace del servicio legado.
4. Tras crear `nexo-agente-browser`, activar `nexo_agente_browser_default_deny` en
   el estado de cluster. Autorizar explícitamente ingreso TLS y salida HTTPS pública
   en los manifiestos aislados F2; DNS solo con el selector de kube-dns, sin reglas
   amplias adicionales. Verificar selectores y aplicar desde un principal de infra.
   No cambiar NetworkPolicies del namespace compartido `nexo` ni el servicio
   `nexo-api`. Antes de cambiar el tráfico, comprobar que los ejecutores F1/F2
   cubren las misiones que usaban variables heredadas de worker en callbacks.

## Checklist legal — pendiente de revisión

- [ ] Confirmar términos vigentes y derechos de uso comercial de Anthropic/Vertex y
  demás proveedores de modelo, incluido si se permite operar cuentas personales y
  automatizar por suscripción. Registrar URL, versión, fecha y decisión de Legal.
- [ ] Revisar cada conector (Google/Gmail/Calendar/Drive y otros habilitados): scopes,
  verificación OAuth, política de datos de usuario, usos limitados y revocación.
- [ ] Revisar encargado/subencargados, DPA, transferencias internacionales, región,
  uso de datos para entrenamiento, confidencialidad y exclusión opt-in de datos sensibles.
- [ ] Aprobar aviso de privacidad, términos para usuarios, política de uso, retención
  de auditoría, procedimiento de exportado/borrado y derechos de interesados.
- [ ] Aprobar publicación/retirada, denuncias de suplantación y copyright, responsable
  de revisión y SLA de incidentes. No abrir a terceros sin esta aprobación.
