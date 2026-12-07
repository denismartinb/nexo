# Proyecto web de Nexo

- Lee la guía de diseño de la misión antes de crear contenido.
- Define la dirección visual y sus tokens en `src/styles.css`; adapta `src/App.tsx`, el idioma y los metadatos a la misión. Sustituye el contenido inicial.
- Usa los componentes de `src/components/ui`, HTML semántico y controles nativos accesibles. Respeta la preferencia de reducir movimiento.
- Conserva los recursos propios en el repositorio. Usa rutas relativas; no cargues imágenes, fuentes o scripts de terceros en ejecución, salvo el captcha oficial cuando se envía un formulario.
- Escribe pruebas con `node:test` para los requisitos de la misión. No cambies una expectativa únicamente para conseguir un resultado verde.
- No instales paquetes fuera del registro aprobado ni habilites scripts de instalación.

## Contacto después de publicar

- No simules un envío ni uses `mailto:` como sustituto del formulario. En un sitio publicado, `GET ./forms/config` devuelve `{ provider: "recaptcha-enterprise", siteKey, action: "contact" }`; la clave es pública, no una credencial del servidor. Carga esta configuración únicamente al enviar, no al abrir la página ni durante las verificaciones locales.
- Al enviar, carga una sola vez `https://www.google.com/recaptcha/enterprise.js?render=<siteKey>`, espera a `grecaptcha.enterprise.ready` y solicita `grecaptcha.enterprise.execute(siteKey, { action: "contact" })`. No inventes tokens ni desactives el captcha.
- Envía `POST ./forms/contact` con `Content-Type: application/json` y `{ token, fields: { nombre, correo, mensaje } }`. Los nombres de campos son slugs ASCII en minúsculas; los valores son texto. Un HTTP 202 con `{ ok: true }` confirma la entrega al chat del proyecto, no a un correo externo.
- Deshabilita envíos duplicados mientras hay uno pendiente. Conserva el mismo token si reintentas tras un error de red; muestra un estado accesible de éxito solo tras recibir la confirmación. No registres tokens ni datos del contacto en consola.
- El formulario se activa al publicar; en localhost o una vista previa privada, explica que el envío estará disponible después de publicar y no solicites captcha. No añadas recursos externos al render inicial: las verificaciones locales deben poder ejecutarse sin red.
