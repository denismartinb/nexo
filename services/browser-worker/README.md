# Operador de navegador

Un paso de navegador se solicita con la URL HTTPS en el formulario de misión. El orquestador entrega a Gemini texto, estructura DOM y una captura con los valores de los campos ocultos. El modelo puede rellenar, preparar un envío o terminar. La web recibe capturas SSE y el titular puede tomar el control, navegar y rellenar sin que el agente actúe al mismo tiempo. Las sesiones no persisten al reiniciar el worker y caducan tras 10 minutos; son navegadores independientes con perfiles temporales.

Solo se admiten hosts HTTPS de la allowlist, sin redirecciones ni conexiones a redes privadas. No hay JavaScript de sitios en las sesiones interactivas, ni descargas, iframes ni pagos interactivos. Todos los envíos deben ser formularios POST explícitos con un destino exacto permitido y quedan pausados hasta una decisión del titular verificado por IAP, incluso bajo control manual. Los valores y las capturas se conservan únicamente en memoria del worker; no se guardan en Firestore. Solo autoriza hosts de confianza y deja vacía la lista de envíos por defecto.

## Despliegue y comprobación

- Construye `docker build -t nexo-browser-worker services/browser-worker` y publica en el repositorio privado de imágenes de Nexo.
- Prepara un secreto TLS Kubernetes para el worker (SAN de la IP interna), configura `TF_VAR_nexo_browser_endpoint` con `private_ip` y `ca_pem`, y configura el stack del clúster con `TF_VAR_nexo_browser`: `image`, `private_ip`, `tls_secret`, `hosts` y opcionalmente `forms`.
- La entrada web necesita la audiencia IAP del titular; los callbacks automáticos deben conservar su entrada directa autenticada por Cloud Run. No uses un modo preview en GKE. La política de red, gVisor y el sandbox de Chromium son independientes de la allowlist de aplicación.
- `npm test` verifica el control, el aislamiento y la aprobación sin POST real. `node smoke.mjs` lee example.com y rellena httpbin.org sin enviar; para un entorno local aislado que no permita el sandbox de Chromium, usa `node smoke.mjs --local-no-sandbox`. Usa un montaje sin credenciales y no habilites el envío a sitios en producción para hacer la prueba.

En GKE Autopilot (`nexo-autopilot`, Bélgica), el Deployment `nexo-browser-worker` quedó listo con `runtimeClassName: gvisor`. El balanceador `nexo-browser-private` usa la IP interna `10.20.0.91`. Ejecuta `kubectl -n nexo exec deploy/nexo-browser-worker -- node smoke.mjs` con el kubeconfig privado. Esta prueba pasó con el sandbox de Chromium activo y sin cambiar capacidades, seccomp ni el runtime; el formulario de prueba quedó en aprobación sin POST.

## Vista ejecutable de proyectos

`project-preview-cli.mjs` ejecuta una compilación React autocontenida en un proceso separado **sin red**. No es una ruta HTTP del operador web. Acepta por stdin JSON con `html` y `checks`: hasta seis comprobaciones de texto visible o de clic en un botón de tipo `button` fuera de formularios. No rellena ni envía formularios. Chromium mantiene su sandbox, el documento tiene origen opaco y la CSP solo autoriza el script identificado por su hash. El proceso devuelve el resultado de las comprobaciones y una captura JPEG con campos ocultos; no devuelve texto bruto de la consola.

Desde la raíz, construye la imagen con `docker build -t nexo-browser-worker:project-preview-local services/browser-worker` y ejecuta `node services/browser-worker/project-preview-smoke.mjs`. Docker debe permitir el sandbox de Chromium; si hace falta, `NEXO_SMOKE_SECCOMP` admite una ruta al perfil local de seccomp. El smoke usa contenido ficticio y no usa GKE ni las credenciales de Nexo. No ejecutes compilaciones no confiables con un perfil seccomp relajado.

## Lectura con JavaScript (`POST /read`, P09)

Para páginas que se construyen en el navegador. Un Chromium nuevo por lectura, con JavaScript activo y perfil temporal que se borra al acabar. Solo lectura: toda petición la hace el worker (GET/HEAD, HTTPS público, DNS fijado, sin IP privadas), sin WebSocket, descargas, service workers, ventanas ni diálogos; no se piden imágenes, vídeo ni fuentes. Topes: 300 peticiones, 25 MB, 28 s, 150K caracteres, 2 lecturas simultáneas. `NEXO_BROWSER_BLOCKED` (lista separada por comas, admite `*.dominio`) excluye hosts. No rellena ni envía formularios: eso sigue siendo de las sesiones interactivas. El Runner solo lo usa con la bandera `web.render`.

Pruebas en local con el Chromium preinstalado: `NEXO_CHROMIUM=/opt/pw-browsers/chromium npm test`.
