# 16 · Misiones en una web: navegador en directo y toma de control

## Qué es
Cuando Nexo trabaja en una web (cambiar una tarifa, pedir una cita, rellenar un trámite, comprar), el usuario **ve el navegador en directo** dentro de la conversación y a pantalla completa. Además puede **tomar el control del mismo navegador** para lo que solo debe hacer él: entrar en su cuenta, escribir un código o resolver un captcha. Nexo pide OK **antes de pulsar** algo con efecto, enseñando el botón exacto, y nunca por detalles técnicos.

## Qué hay que corregir de la versión actual
Capturas del 7 de diciembre en `capturas/actual/`:

| En la captura | Problema | Cómo debe ser |
|---|---|---|
| OK «Aprobación · acción externa · POST https://vdq60059.live.dynatrace.com/bf» | Pide permiso por una **petición de telemetría** de la web. Para el usuario es ruido incomprensible y le enseña a aprobar sin leer. | Las peticiones de red no generan OK. La analítica se bloquea en el proxy (`isTelemetryHost`). Solo crean OK las **intenciones** con efecto (`classifyBrowserAction` → `intent`). |
| «Introdúcelos tú mismo directamente en el navegador» sobre una **captura estática** | Se pide escribir en una imagen que no responde, y no hay forma de hacerlo. | Botón «Entrar yo», que abre el navegador **en vivo** con teclado (toma de control). |
| «Control manual · https://t3.movistar.es/segu-loginApp/» | Lenguaje técnico y URL completa. | Solo el dominio (`displayDomain` → «movistar.es») y lenguaje de persona: «Tú tienes el control». |
| Cabecera «Entendiendo lo que necesitas ···» mientras espera un OK | El estado contradice lo que pasa. | Subtítulo según `MissionActivity`: «Nexo · necesita algo». |
| «Trabajando en 1 tarea» y «Ahora: Necesito tu OK para seguir.» | Dos estados distintos para lo mismo, y la cabecera tapa el último mensaje. | Una sola fuente de verdad. La tarjeta del navegador dice qué hace; la cabecera de vidrio tiene margen de seguridad (`scroll-padding-top`) para no tapar mensajes. |
| Dos OK en la misma hoja (login + POST) | No queda claro qué se aprueba. | Una tarjeta por necesidad: login → «Necesito algo» (`HumanStep`); clic con efecto → «Necesito tu OK» (`BrowserIntent`). |

## Experiencia
Lámina `flujos/18-mision-web-navegador.png`, de izquierda a derecha.

### 1. Lo ves en directo (en la conversación)
- **Tarjeta del navegador** (`fr`, radio 22, padding 12):
  - Barra superior: candado de 13 px `--mu`, dominio en 600 («luzclara.es»), punto rojo de 7 px latiendo y «en directo» en `--mu`.
  - Vista de la página: radio 14, proporción del viewport remoto (390×844 escalado al ancho). Se actualiza en directo.
  - **Cursor de Nexo** (flecha en el acento + etiqueta «Nexo») y **resalte** del elemento que va a tocar: borde de 2 px en el acento, radio 8 y halo del 22 %.
  - Línea viva con lo que hace: «Abriendo “Mi tarifa”», con brillo solo mientras actúa.
  - Botones «Ver en grande» y «Tomar el control» (`b2`, 38 de alto).
- Solo hay **una** tarjeta de navegador por misión: se actualiza en su sitio y, al terminar, se pliega en «Usé luzclara.es · 6 pasos», que abre el historial.

### 2. «Entra tú» (inicio de sesión)
- Cuando aparece un campo de contraseña, Nexo **se para** (`HumanStep` `login`) y crea un «Necesito algo»:
  - texto «Entra tú en tu cuenta de Luz Clara. **Yo no veo ni guardo lo que escribas.**»;
  - vista **real** de la página de login dentro de la tarjeta;
  - botones «Ahora no» y «Entrar yo» (con icono de mano);
  - línea «O usa un acceso guardado en tu gestor de contraseñas» (abre el control con autocompletado del sistema).
- El mismo aviso sale en Inicio («Necesita tu OK») y en el borde vivo.

### 3. Tú tienes el control (pantalla completa)
- Cabecera:
  - ✕ (sale sin devolver, con confirmación si hay texto escrito);
  - título «Tú tienes el control» y, debajo, «🔒 luzclara.es/entrar» (aquí sí se ve la ruta corta, como en Safari);
  - botón negro «**Devolver a Nexo**».
- Debajo, píldora verde (`--okbg`/`--okc`, 12/600): «Nexo no ve la pantalla ni lo que escribes».
- El navegador remoto ocupa el resto, **interactivo**:
  - toques → clics; arrastrar → desplazamiento; pellizcar → zoom local;
  - el teclado del sistema se abre al tocar un campo (campo invisible enfocado que reenvía las teclas);
  - las sugerencias de contraseña de iOS y Android funcionan (`autocomplete` reflejado en el campo local).
- «Devolver a Nexo»:
  - si la sesión ha cambiado (login correcto), aparece una casilla «Recordar sesión en este sitio · 30 días» (marcada por defecto);
  - Nexo sigue y escribe una línea: «Has entrado en tu cuenta · sesión guardada 30 días».
- Si el usuario no hace nada en 10 min, el navegador vuelve a pausa y el «Necesito algo» sigue abierto (y caduca según la ficha 15).

### 4. Códigos y captchas
- **Código de un solo uso** (`otp`): tarjeta con 6 casillas de 44 px (radio 12; la activa con borde de 2 px en el acento), «Lo paso a la web y lo olvido. Caduca en 4:32.» y botones «En la web» (toma de control) y «Enviar código».
  - En iOS se usa `autocomplete="one-time-code"` para que el sistema proponga el código del SMS.
  - El código va del cliente al navegador por el servidor (`OtpRelay`) y **no entra en el contexto del modelo**.
- **Captcha** (`captcha`): siempre toma de control. Nexo nunca intenta resolverlo ni usa servicios para ello.
- Pie informativo: «¿Un captcha o algo raro? Te pido que lo hagas tú; nunca intento saltármelo.» Se muestra solo la primera vez.

### 5. Ver en grande (Nexo navega y tú miras)
- Cabecera: ✕, dominio y, debajo, punto rojo + «En directo · Nexo navega».
- Página en vivo a lo ancho (padding 12), con el cursor y el resalte de Nexo.
- Debajo:
  - paso actual («Eligiendo “Tarifa Noche”» · «paso 4»);
  - tira de miniaturas de los pasos (40 px de alto, la actual con borde en el acento, las futuras al 35 %). Tocar una enseña esa captura (`BrowserFrame`) sin parar a Nexo;
  - texto «Nada se envía sin tu OK».
- Barra de vidrio inferior: «Pausar» (Nexo termina la acción en curso y para) y «Tomar el control».
- Tocar la página mientras Nexo navega muestra el toast «¿Tomas el control?» con el botón «Sí»; **nunca** se interfiere sin confirmar.

### 6. OK antes de pulsar
- Cuando `classifyBrowserAction` devuelve `intent`, Nexo **no pulsa**:
  - crea un `BrowserIntent`: «Voy a pulsar **«Confirmar cambio»** en luzclara.es: pasas a Tarifa Noche desde el 1 de enero.»;
  - la tarjeta lleva la captura con el botón resaltado;
  - botones «Ahora no» y el literal del botón de la web («Confirmar cambio»).
- Si la página cambia entre el OK y el clic (importe, texto o destino distintos), el OK se invalida y se vuelve a pedir (regla de `PLAN.md`).
- Tras el clic, la confirmación de la web (número de pedido o justificante) se guarda como artefacto `report` con la captura.

### Reglas de lo que se ve y lo que no
- **Interfaz**: solo el dominio. Nunca métodos HTTP, URLs completas, cabeceras, «CDP», «sandbox» ni «acción externa».
- **Nunca pide OK por**: cargar páginas, aceptar o rechazar cookies (por defecto rechaza las no necesarias), analítica, desplazarse, rellenar campos que no sean sensibles, ni cambiar de pestaña.
- **Siempre pide OK por**: pagar, contratar, enviar, publicar, borrar, darse de baja o cambiar datos de la cuenta.
- **Siempre lo hace la persona**: contraseñas, códigos, captchas y datos de tarjeta.

## Medidas
| Elemento | Valor |
|---|---|
| Tarjeta del navegador | `fr` radio 22, padding 12; vista radio 14 |
| Punto «en directo» | 7 px `#E5484D`, `pulse` 1,4 s |
| Resalte | borde 2 px en el acento, radio 8, halo de 4 px al 22 % |
| Cursor de Nexo | flecha de 16 px + etiqueta de 9,5/600 sobre el acento, radio 5 |
| Píldora «Nexo no ve…» | `--okbg`/`--okc`, 12/600, radio 999, padding 7/12 |
| Casillas de código | 44 de alto, radio 12; activa con borde de 2 px en el acento |
| Miniaturas de pasos | 40 de alto, radio 8, gap 6 |

## Cómo desarrollarlo
**PR V21-M**. Depende de C (niveles), L (turnos y esperas) y de la infraestructura de navegador de F2/fase 3 de `PLAN.md` (Chrome en GKE Sandbox, CDP interno).

**Backend**
1. **Servicio `browser-worker`** (un pod por sesión, Chrome headless en gVisor). CDP **solo interno**; nunca se expone.
2. **Vista en directo**:
   - **WebRTC** (preferido): el worker codifica `Page.startScreencast` o la salida de Xvfb a VP8/H.264 con un SFU ligero (por ejemplo LiveKit, Apache-2.0) y canal de datos para la entrada;
   - **alternativa**: screencast JPEG a 5–8 fps por WebSocket autenticado.
   - Token de un solo uso de 5 min, ligado a la sesión y al usuario.
3. **Toma de control** (`control = 'user'`): el worker deja de enviar fotogramas, DOM y eventos al agente y acepta la entrada del canal del usuario (`Input.dispatchMouseEvent`, `Input.dispatchTouchEvent`, `Input.insertText`). La entrada **no se registra**. Al devolver, el agente recibe solo un `ControlReturned` (logueado o no, página cambiada o no).
4. **Fotogramas saneados** (`BrowserFrame`): antes de guardar o enviar al modelo, se tapan los campos `password`, `one-time-code` y `cc-*` y los elementos marcados con `data-sensitive`. Se guardan en GCS con URL firmada de 15 min.
5. **Detector de pasos humanos**: al enfocar o encontrar campos sensibles, iframes de captcha conocidos o la señal `hasCaptcha` del agente → `browser.human` + `ask_user(kind: 'blocker')` con el texto de `HUMAN_COPY`. La misión queda `blocked` y el worker se pausa (sin coste de modelo).
6. **Guardián de intenciones**: entre la herramienta del agente `browser_act` y CDP, `classifyBrowserAction` decide entre `allow`, `intent` y `human`. Con `intent` se crea un `BrowserIntent` con la captura y el resalte; el clic se ejecuta solo al resolver el OK, y solo si el `buttonLabel` y el importe siguen iguales.
7. **Proxy de salida**:
   - bloquea `TELEMETRY_HOSTS` y rastreadores;
   - las peticiones de red **no** pasan por aprobaciones;
   - el banner de cookies se resuelve con «Rechazar» o «Solo necesarias» si existe.
8. **Sesiones guardadas**: cookies y `localStorage` por dominio, cifrados con KMS y por usuario, con 30 días de caducidad. Revocables en Ajustes › Conexiones › «Sesiones de webs».
9. **Herramientas del agente**:
   - `browser_open({ url })`;
   - `browser_act({ action, target, text? })`, que devuelve `allow`, `intent_pending` o `human_pending`;
   - `browser_read()`, que da el árbol de accesibilidad recortado más una captura saneada;
   - `browser_close()`.
   Prompt: «Si aparece un login, un código o un captcha, no lo intentes: espera. No pidas permiso por cargar páginas, cookies ni peticiones técnicas.»

**Frontend**
- `apps/web/src/browser/BrowserCard.tsx` (tarjeta en el hilo), `LiveView.tsx` (`<video>` WebRTC o `<canvas>` JPEG, con cursor y resalte superpuestos por coordenadas escaladas), `TakeoverScreen.tsx` (captura de toques y teclado con un `<input>` invisible, `visualViewport` para el teclado), `OtpCard.tsx`, `IntentCard.tsx`, `StepStrip.tsx`.
- Ruta `/m/:id/navegador` (pantalla completa, con transición desde la tarjeta). Con `?control=1` abre directamente en toma de control.
- Accesibilidad: la vista en directo tiene `aria-label` con el paso actual. En toma de control, VoiceOver anuncia «Tienes el control de luzclara.es».

## Aceptación
- Unitarias: `displayDomain` (incluido `t3.movistar.es/segu-loginApp/` → `movistar.es`, `gob.es` y `co.uk`), `classifyBrowserAction` (los 8 casos del test de contratos), `isTelemetryHost`.
- **e2e con una web de pruebas propia** (login, código, tarifa y confirmación):
  - ningún OK por red ni por cookies;
  - login → «Entrar yo» → escribir → «Devolver a Nexo» → la misión sigue;
  - durante la toma de control, el registro del agente no contiene fotogramas ni teclas;
  - código introducido en la tarjeta → llega al campo y no aparece en el contexto del modelo;
  - «Confirmar cambio» pide OK con captura; si cambia el importe entre el OK y el clic, se vuelve a pedir.
- **Prueba real en mov-dev19** con una cuenta de pruebas en una web real: login manual desde un iPhone, vista en directo fluida en 4G (≥ 5 fps, < 600 ms de latencia) y sin ningún OK técnico.
- Visual: `flujos/18-mision-web-navegador.png`. Antes y después respecto a `capturas/actual/`.

## Referencias
`capturas/flujos/18-mision-web-navegador.png` · `capturas/actual/01-mision-web-hoy.png` y `02-navegador-hoy.png` · `fuente/Rec-7-Navegador.dc.html` · `contracts/v21.ts` (sección «Navegador en vivo») · `PLAN.md` del repo (fila «Operador y código»).
