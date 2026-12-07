# 10 · Documento online colaborativo

## Qué es
Un documento vivo que el usuario, sus invitados y Nexo editan a la vez. Se escribe normal; se selecciona para pedir cambios y Nexo **propone** (tachado y en verde) para que se acepte. Se comparte con permisos y se exporta a PDF, Word, Google Docs o Markdown.

## Experiencia
1. **Crear**: «Escribe el acta de la reunión de ayer y compártela con el equipo» → Nexo redacta y abre el documento; o «Abrir como documento» desde un PDF; o «+» → «Documento en blanco».
2. **Pantalla**:
   - Cabecera del visor: ✕ · «Acta · Lanzamiento web» + «Documento · editando» · Personas · ⋯.
   - Título del documento Inter Tight 28/600 −.03em.
   - Fila de presencia: avatares de 20 solapados −6 px (tú, invitados con su color, Nexo con ✦ en `--ac`) + «Tú, Laura y Nexo · guardado» 12 `--mu` («guardando…» mientras escribe).
   - Secciones con eyebrow 13/600 mayúsculas `--mu` («RESUMEN», «TAREAS», «DECISIONES»). Texto 15/1,6.
   - **Tareas**: casilla de 18 radio 5 + texto + insignia «@Laura» 11/600 sobre `--i`. Marcar la tacha y la pasa a `--mu`.
   - **Cursores de otros**: barra de 2 px de su color con etiqueta 10/600 encima («Laura»), que se desvanece tras 3 s sin movimiento.
3. **Barra sobre el teclado** (vidrio radio 18): Estilo de texto (T) · Negrita · Lista · @ mención · Imagen · y a la derecha el botón negro «✦ Nexo». Con «✦ Nexo» sin selección: hoja con «Continúa escribiendo», «Resume», «Ponle formato de acta», «Traduce todo».
4. **Seleccionar y pedir**: al seleccionar texto, el fondo de la selección es `--acbg` y aparece el popover de vidrio «✦ Pide a Nexo» con chips «Más claro» (resaltado), «Más corto», «Tono formal», «Traducir». También se puede escribir abajo con el chip de contexto.
5. **Propuesta**: el texto original queda **tachado en `--bad` al 80 %** y lo nuevo aparece **resaltado en `--okbg` / `--okc`** justo detrás. Barra de vidrio flotante: «✦ Más claro y con la fecha nueva» · «Descartar» · «Aceptar». Mientras haya propuesta abierta, ese fragmento no se puede editar a mano (si el usuario lo intenta, la propuesta pasa a `stale` y desaparece con toast «He descartado mi propuesta porque cambiaste el texto»).
6. **Compartir** (hoja de vidrio): campo «Añadir personas o correo…» + «Invitar»; filas de 48 con avatar de 32 en su color, nombre y permiso a la derecha con ▾ («Puede editar», «Puede comentar», «Puede ver»); fila «Cualquiera con el enlace puede ver» con interruptor; «EXPORTAR»: chips PDF · Word · Google Docs · Markdown. Invitar a alguien externo **pide OK** (es un envío).
7. **Menciones**: escribir «@» abre la lista de contactos; mencionar crea tarea para esa persona. Si es el propio usuario, crea un recordatorio en Inicio.
8. **Sin conexión**: se sigue escribiendo; el estado dice «sin conexión · se guardará al volver».

## Cómo desarrollarlo
**PR V21-H**.
- **Editor**: **TipTap** (ProseMirror, MIT) con extensiones: StarterKit, TaskList/TaskItem, Mention, Placeholder, Collaboration, CollaborationCursor y una extensión propia `NexoSuggestion` (marcas `suggestDel` / `suggestIns` con `proposalId`).
- **Colaboración en tiempo real**: **Yjs** + servidor **Hocuspocus** (MIT) en Cloud Run (WebSocket, autenticación con el token de sesión, permisos por `Collaborator.perm`). Persistencia: actualización Yjs comprimida en GCS cada 5 s y *snapshot* ProseMirror JSON en Firestore para búsqueda y para el agente.
- **Nexo como colaborador**: el servidor de Hocuspocus abre una conexión Yjs «nexo» (color `--ac`, nombre «Nexo»). La herramienta del agente `doc_propose({ artifactId, changes: [{ from, to, insert }], summary })` aplica las marcas de sugerencia en una transacción con `origin: 'nexo'`. «Aceptar» = quita `suggestDel` (borrando ese texto) y la marca de `suggestIns`; «Descartar» = lo contrario. Evento `doc.proposal`.
- El agente **lee** el documento como Markdown generado del snapshot (nunca el binario Yjs) con la selección marcada `⟦…⟧`.
- **Exportar**: PDF reutiliza `pdf-renderer` (plantilla `guide`); Word con **docx** (MIT) desde ProseMirror JSON; Markdown con `prosemirror-markdown`; Google Docs = subir el .docx a Drive con conversión (conector de Google, requiere permiso del usuario).
- **Tareas → recordatorios**: un *listener* en el servidor detecta `taskItem` con mención al titular y crea/actualiza `Reminder`.
- Móvil: el editor ocupa el ancho con padding 22; la barra sobre el teclado se posiciona con `visualViewport`.

## Aceptación
- Dos navegadores editando a la vez convergen; cursores visibles con nombre y color.
- Propuesta de Nexo: aceptar y descartar dejan el texto exacto esperado (unitarias sobre el documento ProseMirror).
- Exportar a .docx abre en Word con títulos, listas y tareas.
- Visual: `flujos/09-artefacto-documento.png`.

## Referencias
`capturas/flujos/09-artefacto-documento.png` · `fuente/Art-2-Documento.dc.html`.
