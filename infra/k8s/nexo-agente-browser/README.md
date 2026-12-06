# Navegador aislado de nexo-agente

Esta instalación es nueva y opcional. No reutiliza ni reemplaza el Deployment
`nexo-browser-worker`, ni cambia las políticas del namespace `nexo`.

1. Publicar la imagen de `services/browser-worker/Dockerfile` con un digest inmutable. El comando por defecto sigue siendo el del worker antiguo.
2. Preparar el bucket privado `nexo-agente-browser-<proyecto>` (acceso uniforme, prevención de acceso público) y un llavero de Cloud KMS llamado `nexo-agente-browser`. Configurar expiración de objetos JPEG; los perfiles `.enc` no deben seguir esa regla. El worker crea una CryptoKey por usuario en el llavero y solo guarda el perfil cifrado en el bucket.
3. Federar el JWT proyectado de la KSA `nexo-agente-browser/nexo-agente-browser-session` mediante un proveedor OIDC de Workload Identity Federation que restrinja el emisor, audiencia y `sub=system:serviceaccount:nexo-agente-browser:nexo-agente-browser-session`. Crear el ConfigMap `nexo-agente-browser-wif` con `adc.json`, configuración **sin clave privada** de tipo `external_account` que intercambia ese JWT mediante `https://sts.googleapis.com/v1/token`, con `credential_source.file=/var/run/nexo-browser-identity/token`. No se permite el acceso al servidor de metadatos, ni siquiera para ADC. Conceder al principal federado (o su cuenta dedicada de GCP, si se configura impersonación) únicamente lectura/escritura en ese bucket y `cloudkms.cryptoKeys.create`, `cloudkms.cryptoKeyVersions.useToEncrypt`, `cloudkms.cryptoKeyVersions.useToDecrypt` en ese llavero. El broker no necesita permisos GCP de almacenamiento ni KMS.
4. En el namespace `nexo-agente-browser`, preparar el Secret TLS `nexo-agente-browser-tls` con SAN para el destino privado del broker. Sincronizar la versión fijada de Secret Manager `nexo-agente-browser-hmac` a un Secret de Kubernetes del mismo nombre con clave `value` solo para el broker. Preparar el ConfigMap `nexo-agente-browser-config` con `NEXO_BROWSER_IMAGE` (digest), `NEXO_BROWSER_BUCKET`, `NEXO_BROWSER_KMS_RING` (`projects/.../locations/.../keyRings/...`), `NEXO_BROWSER_WIF_AUDIENCE` (audiencia que admite el proveedor OIDC para el token proyectado), `NEXO_BROWSER_CALLER` (correo de la SA web), `NEXO_BROWSER_CALLBACKS_CALLER` (correo distinto, de callbacks), y opcionalmente `NEXO_BROWSER_BLOCKED` (dominios y patrones `*.dominio`; no hay allowlist `NEXO_BROWSER_HOSTS`).
5. Sustituir `IMAGE_TO_SET`, `CONTROL_PLANE_CIDR_TO_SET` y `NEXO_AGENTE_EGRESS_CIDR_TO_SET` (CIDR de salida **dedicado** a nexo-agente, no compartido con nexo-api) en los manifiestos. Validar los selectores DNS, el camino al control plane y el intercambio STS. Aplicar los manifiestos **solo al nuevo namespace**; ya incluyen default-deny y sus excepciones explícitas. Probar que Chromium arranca con sandbox bajo `gvisor` y que un Pod ajeno al broker no accede al puerto del Job.
6. En las entradas web y callbacks de **nexo-agente**, no nexo-api, establecer `NEXO_BROWSER_FULL_URL` con la dirección HTTPS privada y `NEXO_BROWSER_FULL_CA_PEM` con su CA. Inyectar `NEXO_BROWSER_HMAC_KEY` únicamente en el API web desde la misma versión de Secret Manager que usa el broker; callbacks no debe leer ese secreto. Se conserva `NEXO_BROWSER_URL` sin cambios para vistas previas de proyectos.

El broker usa el contrato F5-06: valida tokens de identidad de Google con audiencia `nexo-agente-browser-worker`. Web puede leer, actuar y resolver; callbacks solo puede observar o ejecutar herramientas de agente. `POST /operations/{id}/control` acepta `{ action, delegation: { user, expires, mac } }` (no acepta `actor`): HMAC SHA-256 sobre `JSON.stringify(['nexo-browser-user-v1', id, user, expires, action])`, válido durante un máximo de 30 s. El API web valida la propiedad de la misión y registra `attention.resolved` antes de enviar una decisión; el Job verifica usuario y revisión monotónica y exige que el ID siga pendiente. El secreto solo reside en web y broker, nunca en el Job.

Cada Job ejecuta un solo Chromium con 1 vCPU / 2 GiB. Cierra al finalizar o tras 15 minutos sin entradas y el Job desaparece por TTL. `/work` es efímero y privado al navegador; compartirlo con adjuntos/runner exige un traspaso explícito de archivos. Las capturas se guardan en objetos privados y `browser.frame` expone solo su referencia por SSE. Los cuadros de entrada están enmascarados y ninguna imagen de fase manual se entrega al modelo.

El proxy de aplicación valida y fija la IP de cada petición HTTPS y aplica cuotas de sesión. Sigue redirecciones de navegación GET como navegaciones nuevas y redirecciones de subrecursos únicamente del mismo origen. No hay WebSockets **hacia sitios externos** ni service workers; el WebSocket del **usuario hacia Nexo** sí está permitido. Las escrituras HTTP requieren autorización explícita de la petición; GET/HEAD se tratan como consultas según la semántica HTTP. Los sitios que escriben con GET no ofrecen una separación de lectura/escritura verificable por el método; no se deben usar como sitios de confianza para ejecutar efectos.

Pruebas locales:

```sh
cd services/browser-worker
npm ci
npx playwright install chromium
NEXO_STORE=memory NEXO_MODEL=scripted npm test
```

Con las dependencias de `services/api` también instaladas y credenciales de Vertex disponibles solo en el entorno, `node full-opus-smoke.mjs` prueba Chromium y Opus 5.5 en `mov-dev19/global` contra una tienda sintética. No contacta ni modifica un comercio real.
