# Fase 2 · Actuar en el mundo

**Objetivo:** el agente navega webs reales con la sesión del usuario, lee y escribe en sus herramientas, recuerda lo que aprende, trabaja por rutinas y avisa cuando hace falta.

**Salida de fase:** «Cada mañana a las 8 revisa mi correo, resume lo importante y propón respuestas» funciona de punta a punta: se crea escribiéndolo, se ejecuta sola, llega una notificación al móvil y las respuestas esperan aprobación una a una.

---

## F2-01 · Navegador completo
Reescribir las capacidades de `services/browser-worker` conservando `network.mjs`.
- Chromium con `javaScriptEnabled: true`, pestañas, descargas a `/work/downloads`, subida desde `/work`.
- Un pod por sesión bajo demanda (Job), 1 vCPU / 2 Gi, destruido al terminar o a los 15 min sin uso. Se elimina el Deployment fijo y el límite de 3 sesiones en memoria.
- Herramientas: `browser.open(url)`, `snapshot()` (árbol de accesibilidad con referencias + captura), `click(ref)`, `type(ref, text)`, `press(key)`, `select(ref, value)`, `scroll`, `wait(condición)`, `tabs`, `download`, `upload(ref, path)`, `close`.
- Red: redirecciones seguidas con revalidación en cada salto; lista de bloqueo (metadatos, rangos privados, dominios internos) en lugar de lista de permitidos; límite de 2.000 peticiones y 200 MB por sesión.
- Eventos `browser.frame` cada cambio visible (máx. 2 por segundo) con referencia a JPEG en Cloud Storage.
- Política: `click` o `press` que envía un formulario con campos de pago, contraseña o datos personales, o cuyo destino es compra, publicación o borrado → `ask` con captura y resumen de lo que se va a enviar.
- **Aceptación:** misión «Busca en [tienda pública de prueba] el producto X, añádelo al carrito y para antes de pagar» se completa; el pago genera una tarjeta de aprobación con el importe.

## F2-02 · Perfil y toma de control
- Perfil de navegador por usuario: `storageState` cifrado con clave KMS por usuario, en `gs://…/users/{uid}/browser/`. Se carga al abrir sesión y se guarda al cerrar.
- Tomar el control: `POST /v1/missions/{id}/browser/takeover` pasa a fase manual. La web muestra el visor en vivo y reenvía ratón y teclado por WebSocket. En fase manual no se envían capturas al modelo y los campos de contraseña se enmascaran en las que se guardan.
- El agente pide el control con `browser.request_user(reason)` ante inicio de sesión, 2FA o captcha → tarjeta «Necesito que inicies sesión en …».
- **Aceptación:** el usuario inicia sesión una vez en un sitio; una misión posterior entra ya autenticada.

## F2-03 · Conectores
- Marco: cada conector es un servidor MCP alojado por nosotros, con OAuth por usuario. Tokens en Secret Manager (`users/{uid}/connections/{provider}` guarda solo la referencia). Renovación automática.
- Primera tanda, en este orden: **Gmail** (buscar, leer, redactar borrador, enviar, etiquetar), **Google Calendar** (leer, crear, modificar), **Google Drive** (buscar, leer, crear documento), **Slack** (leer canales, enviar).
- Antes de escribir un servidor, comprobar si existe uno oficial o mantenido que cumpla; si no, escribir el propio.
- Riesgos por herramienta declarados en el manifiesto del conector: leer = permitido, crear borrador = permitido, enviar / modificar / borrar = `ask`.
- UI: pantalla Conexiones con estado, permisos concedidos y botón Desconectar.
- Retirar `services/api/email.ts` y el secreto `nexo-email-sender` al terminar.
- **Aceptación:** e2e con cuenta de prueba: «¿Qué reuniones tengo mañana?» responde con datos reales; «Responde a Ana que sí» genera una tarjeta con el borrador exacto.

## F2-04 · Memoria
- `memory.write(text)` y `memory.search(query)`. Almacén: documentos en Firestore con embedding (Vertex) y búsqueda por similitud; hasta 500 recuerdos por usuario, con consolidación semanal.
- Al iniciar cada misión se inyectan: perfil, los 10 recuerdos más relevantes al objetivo y un resumen de las últimas 5 misiones.
- Cada escritura es visible en el hilo («Recordaré que prefieres informes en tabla») y editable en Ajustes › Memoria.
- Nunca se guardan contraseñas, números de tarjeta ni contenido marcado como no fiable.
- **Aceptación:** en una misión el usuario dice «siempre en inglés»; la siguiente misión, sin mencionarlo, responde en inglés.

## F2-05 · Rutinas
- Modelo y disparadores según arquitectura 7. Migrar `automations.ts`: `schedule{everyMinutes}` → `interval`; `monitor` → `watch`; `webhook` igual pero pasando el cuerpo.
- `routine.create` como herramienta: el agente convierte lenguaje natural en `{ trigger, timezone, instruction }`. Primera creación con aprobación mostrando «Todos los lunes a las 9:00 (Madrid)».
- Librería de cron con zona horaria; texto legible generado en el servidor (`humanSchedule`).
- Cloud Task programada a `nextRunAt`; barrido cada 15 min; se borran los dos trabajos por minuto.
- `watch`: el agente recibe el contenido anterior y el actual y decide si avisar. Sustituye la comparación por subcadena de `monitor.ts`.
- `event`: suscripción a Gmail (watch + Pub/Sub) y Calendar (canales de notificación).
- Sin solape; límite de 20 rutinas activas y 200 ejecuciones al día por usuario.
- **Aceptación:** crear «avísame si el precio de [página de prueba] baja de 100 €», cambiar el precio en la página de prueba, recibir notificación con el precio nuevo.

## F2-06 · Notificaciones
- PWA: `manifest.webmanifest`, service worker, Web Push (VAPID, claves en Secret Manager). Petición de permiso contextual, tras la primera misión que quede esperando.
- Correo transaccional como respaldo cuando no hay push o no se abre en 30 min.
- Acciones en la notificación: Aprobar y Ver. Aprobar desde la notificación exige que la sesión siga válida.
- Preferencias por tipo en Ajustes. Agrupación según arquitectura 8.
- **Aceptación:** con la pestaña cerrada, una aprobación pendiente llega al dispositivo en menos de 30 s.

## F2-07 · Repaso proactivo
- Rutina de sistema opcional por usuario, diaria, con modelo rápido y tope de 0,10 USD: revisa correo sin leer, calendario de hoy, rutinas fallidas y misiones en pausa, y crea hasta 3 **sugerencias** (`users/{uid}/suggestions`) que aparecen en Inicio. Cada sugerencia tiene «Hazlo» (crea la misión) y «No me interesa» (alimenta la memoria).
- Nunca ejecuta acciones con efecto externo.

## F2-08 · Adjuntos y entrada por voz
- Subida de archivos (PDF, imágenes, hojas, texto) al compositor; llegan al pod en `/work/inputs`.
- Dictado: API de reconocimiento del navegador cuando exista; botón oculto si no.

## F2-09 · Llavero seguro de credenciales

**Estado:** pendiente de arrancar tras la tanda actual de UX.

- En Ajustes, el usuario puede añadir, actualizar y borrar sus credenciales. La lista muestra el sitio y una etiqueta; el valor permanece enmascarado.
- Si falta una credencial durante una misión, Nexo pausa la misión y muestra un formulario seguro en el chat con el sitio de destino. El usuario puede proporcionar la credencial y elegir si la guarda para futuras misiones, sin escribirla como mensaje.
- El agente solo recibe una referencia. Nexo verifica el usuario y el origen HTTPS de destino antes de rellenar el formulario en el navegador aislado. Las credenciales guardadas se cifran con KMS y los valores no llegan al modelo, al historial, a los registros ni a las capturas. Se mantienen la aprobación antes de enviar y la toma de control privada para MFA o CAPTCHA.
- **Aceptación:** en un sitio de prueba, Nexo pide una credencial que falta y completa el inicio de sesión tras la aprobación. Si el usuario la guarda, una misión posterior puede usarla por referencia; ni otra cuenta ni otro origen pueden usarla, y tras borrarla deja de estar disponible.

## Definición de hecho de la fase
- Misiones de `../VERIFICACION.md` sección F2 en dev19.
- Revisión de seguridad de F2-01 a F2-03 con la lista de `../VERIFICACION.md` sección Seguridad.
