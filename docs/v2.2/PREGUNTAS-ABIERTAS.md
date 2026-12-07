# Nexo v2 · Preguntas abiertas

Cada una tiene un valor por defecto. **Implementa el valor por defecto** y señala en el PR dónde se aplica; el titular puede cambiarlo después sin bloquear el trabajo.

| # | Pregunta | Por defecto |
|---|---|---|
| 1 | Texto blanco sobre el naranja de Brisa claro (`#FF4A1C`) en «Necesita tu OK» da 3,36:1 (no llega a AA en 11 px). | Mantener el color del diseño en la pastilla y subir su texto a 12/600. Si se exige AA estricto, usar `#D9360E` solo como fondo de pastillas con texto en Brisa claro. |
| 2 | Las sugerencias (chips) bajo el compositor de Brisa no aparecen en v2. | No pintarlas. |
| 3 | «Brisa · actual» en el selector de color. | Mostrar «Brisa» a secas cuando el producto ya esté publicado; «· actual» solo durante la transición. |
| 4 | Fila «Idioma» en Ajustes con un solo idioma. | Fila informativa, sin chevron ni destino. |
| 5 | Regla de aviso para rutinas que no son métricas. | «Cada vez», «Solo si hay algo importante» (decide Nexo) y «No avisar». |
| 6 | Escritorio: no hay diseño v2. | Columna central de 440 px; Misión a dos columnas (conversación + ficha o plan fijo a la derecha) desde 1100 px; artefactos a pantalla completa con la conversación en panel lateral. Validar con captura. |
| 7 | Pantallas de Ajustes sin diseño (Notificaciones, Conexiones, Permisos, Gasto, Privacidad). | Lenguaje visual de Perfil (cabecera, eyebrows, tarjetas `Frost` con filas de 52). Validar con captura. |
| 8 | La «Nueva rutina» del final del carrusel y la tarjeta «Nueva rutina» del hilo no están dibujadas. | Implementar como dice la spec (§2.5 y FUNCIONALIDADES §3.1) y enseñar captura. |
| 9 | Gestos de deslizar (borrar chat, cambiar versión de artefacto). | Implementar; los botones visibles siguen siendo el camino principal. |
| 10 | ¿Mostrar el coste («1,84 €») de una misión? | **v2.1:** solo en Ajustes › Gasto mensual (Subagentes ya no existe). |
| 11 | ¿Live Activity / Dynamic Island nativa para el borde vivo? | No en la PWA. El borde vivo es la versión web; si se hace app nativa, mapear `EdgeItem` a Live Activity. |
| 12 | Licencias de librerías de artefactos. | Solo MIT/BSD/Apache: TipTap, Yjs, Hocuspocus, fast-formula-parser, ExcelJS, docx, Konva, Paged.js, MapLibre. Excluidas HyperFormula (GPL) y tldraw (licencia comercial). |
| 13 | Coste por defecto de las rutinas que usan LLM. | Tope de **0,50 $** por ejecución (antes 0,10 €: con ese tope la rutina de rendimiento diario se pausaba el primer día). Si se supera, la rutina se pausa y aparece en «Necesita tu OK». |
| 14 | ¿Empezar sin preguntar las misiones cortas? | Sí, si `chooseDisplay` da `answer` o `line` y no hay envío/pago. Las de ficha o plan enseñan el plan y empiezan solas a los 3 s salvo que el usuario toque «Espera». |
| 15 | ¿Mostrar el registro detallado de lo que hizo cada paso? | Oculto por defecto; interruptor en Ajustes › «Mostrar el registro detallado». |
| 16 | Colaboración en tiempo real en el lienzo. | Opcional en V21-J; obligatoria en el documento (V21-H). |
| 17 | Idioma de las funciones de la hoja. | Español en la interfaz (SUMA, SI…), guardado en inglés; al exportar a .xlsx se guarda en inglés (Excel lo localiza). |
| 18 | Horas de silencio por defecto. | 22:00–08:00 en la zona del usuario; editable por misión y en Ajustes › Notificaciones. |
| 19 | ¿Pueden los avisos urgentes atravesar el silencio? | No por defecto. Interruptor «Avisos urgentes de noche» (solo OK que caducan en < 60 min). |
| 20 | Caducidad cuando el agente no la define. | 24 h y acción `let_go`. |
| 21 | Tope de gasto por defecto de una misión larga. | 3 €; al 80 % línea informativa, al 100 % pausa + OK «¿Sigo hasta 5 €?». |
| 22 | Misión sin actividad ni visitas. | A los 7 días, elección «¿Sigo con esto?» (Seguir · Pausar · Terminar). |
| 23 | Dónde corre cada turno de una misión. | Worker de Cloud Run (o pod gVisor de F1) que vive solo lo que dura el turno; despertadores con Cloud Tasks. Nunca un proceso esperando. |
| 24 | Transporte de la vista en directo. | WebRTC (LiveKit, Apache-2.0) si funciona en GKE Sandbox; si no, screencast JPEG a 5–8 fps por WebSocket. |
| 25 | ¿Guardar la sesión de cada web? | Sí, 30 días, cifrada por usuario; casilla marcada al devolver el control; revocable en Ajustes › Conexiones. |
| 26 | Banners de cookies. | Rechazar las no necesarias sin preguntar; si no hay opción, aceptar solo necesarias o cerrar. |
| 27 | Nexo tocando la página mientras el usuario mira. | El usuario solo toma el control tras confirmar («¿Tomas el control?»); nunca dos manos a la vez. |
| 28 | Fuente de precios reales para viajes (v2.2, M3). | Precio orientativo con enlaces y etiquetado así; navegador en vivo para confirmar una opción concreta. Una API de pago se añade cuando el dueño la apruebe. |
| 29 | Remitente de los emails de Nexo. | Subdominio que indique el dueño, con proveedor transaccional y firma. Sin dominio: su Gmail conectado y solo a él. |
| 30 | Clasificación de gastos dentro de una app generada. | Con modelo, a través de un proxy con tope de 1 $ al mes por app; reglas como reserva. |
| 31 | Residencia y retención de datos con Claude en Vertex. | Extremo `global` y retención de 30 días para Fable 5.2, aceptados en dev19 por ser uso personal. Se revisa antes de abrirlo al equipo. |
| 32 | Cuota de Fable 5.2 y alta de Sonnet 5.5 en mov-dev19. | Las pide el dueño. Mientras tanto: Opus 5.5, Haiku 5.5 y Gemini 4. |
| 33 | Topes de gasto. | 1,50 $ encargo sencillo · 3 $ de varios pasos · 15 $ una app · 0,50 $ por ejecución de rutina · 150 $ al mes. |
| 34 | ¿Puede Nexo pagar o reservar? | Nunca introduce datos de pago. Llega al último paso, pide OK con importe y botón exacto, y el pago lo hace el usuario con «Entrar yo». |
| 35 | Sitios con acceso y repos privados en rutinas. | Soportados (P20). La aceptación de M1 se hace primero con web y repo públicos. |
| 36 | Alcance multiusuario. | Un solo usuario. Cada dato nuevo nace con propietario. Altas, planes, administración y gobierno del equipo quedan fuera hasta que el dueño decida abrirlo. |
| 37 | Modelos que entran en el enrutador. | Todo lo habilitado en Vertex para el proyecto. Gemini 4 (Carbon, Neon, Hydrogen) en llamadas únicas; el bucle con herramientas lo conduce Claude. Los campeones de cada papel los decide la batería real. |
