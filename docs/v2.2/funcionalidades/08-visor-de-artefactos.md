# 08 · Visor de artefactos común

## Qué es
Un único visor a pantalla completa para todos los artefactos (informe, PDF, documento, hoja, lienzo, web) con las mismas piezas: cabecera, contenido, **señalar y pedir**, versiones, compartir y exportar. Cada tipo solo cambia el contenido central y su barra de herramientas.

## Experiencia
1. **Abrir**: desde una `ArtifactCard` de la conversación, la ficha, Novedades o Misiones. Transición: la tarjeta crece hasta pantalla completa (View Transition con `view-transition-name` compartido) en 350 ms.
2. **Cabecera** (vidrio, área segura): ✕ cerrar (vidrio 40) · título 16/600 con elipsis + subtítulo 12 `--mu` «PDF · 8 páginas · v2» / «Documento · editando» / «Hoja · Nexo editando» · acciones de vidrio 40 a la derecha (2 como mucho; las demás en «⋯»):
   | Tipo | Botones visibles |
   |---|---|
   | PDF / informe | Compartir · Descargar |
   | Documento | Personas · ⋯ |
   | Hoja | Compartir · ⋯ |
   | Lienzo | Compartir · ⋯ |
3. **Contenido**: siempre en su propio color (un PDF es blanco aunque la app esté en oscuro; la hoja y el documento usan el tema de la app; el lienzo, fondo `--h` con puntos).
4. **Señalar y pedir** (igual en todos):
   - Mantener pulsado (o seleccionar) un bloque, texto, rango o elemento lo marca con contorno `--ac` 2 px y desplazamiento 2–4 px.
   - Aparece un **popover de vidrio** con «✦ Cambiar esta tabla» / «✦ Pide a Nexo» y 3–4 chips de acciones rápidas que dependen del tipo y de lo seleccionado («Más corta», «Añade plazos», «En gráfico»; «Más claro», «Más corto», «Tono formal», «Traducir»).
   - El compositor recibe un **chip de contexto** encima («Página 3 · Tabla de fases», «Columna E», «Título del cartel») con ✕ para quitarlo.
   - Lo que se pide con contexto solo cambia esa parte.
5. **Cómo llega el cambio**:
   - PDF, hoja y lienzo: se aplica y aparece una barra de vidrio «✦ Hecho. {resumen}» + «Deshacer» (6 s visible; luego queda en versiones).
   - Documento: llega como **propuesta** (tachado en rojo, nuevo en verde) con «Descartar» · «Aceptar» (ficha 10).
   - Mientras Nexo trabaja, el subtítulo dice «Nexo está editando…» y la zona afectada lleva el brillo de carga.
6. **Versiones**: cada cambio de Nexo o guardado manual relevante crea versión. En la hoja de compartir/exportar, lista «v2 · plazos en la tabla de fases · ahora», «v1 · primera versión · hace 4 min». Tocar una versión la muestra en modo lectura con «Restaurar esta versión».
7. **Compartir y exportar** (hoja inferior de vidrio): filas de 54 con icono de 38 en caja `--s` radio 12, título 14/600 y explicación 12 `--mu`. Lo que envía a otra persona lleva a la derecha «Pide OK» 11/600 `--acink` y, al tocarlo, Nexo enseña el correo antes de enviarlo (tarjeta de OK). Descargar y copiar enlace no piden OK.
8. **Cerrar**: ✕ o deslizar hacia abajo desde la cabecera; vuelve al origen con la transición inversa.

## Cómo desarrollarlo
**PR V21-F** (frontend + API de artefactos). Sustituye al visor de V2-G y lo generaliza.
- `apps/web/src/artifact/ArtifactViewer.tsx` con *slots*: `Header`, `Body` (por tipo), `Toolbar?`, `SelectionLayer`, `ChangeBar`, `ShareSheet`, `VersionList`.
- `SelectionLayer` produce un `ArtifactSelection` (contrato v21) y lo pone en el estado del compositor.
- Mensaje con contexto: `POST /v1/artifacts/:id/requests` `{ text, selection?, clientId }` → el principal recibe el mensaje con la selección serializada y llama a la herramienta del tipo (fichas 09–12).
- Versiones: `GET /v1/artifacts/:id/versions`, `POST /v1/artifacts/:id/restore { version }`.
- Exportar: `POST /v1/artifacts/:id/exports { format }` → `ExportJob`; evento `export.ready` con URL firmada (15 min). Formatos por tipo en `EXPORTS`.
- Compartir: `PUT /v1/artifacts/:id/share { collaborators, link }`. El enlace público sirve una vista de solo lectura en `/s/:token` con CSP estricta.
- Enviar a alguien: crea `AttentionItem approval` con la vista previa del correo; `exportNeedsApproval()`.
- Contenido HTML generado (informe, web, PDF en vista previa) siempre en iframe `sandbox="allow-scripts"` sin `allow-same-origin`, servido desde dominio de contenido separado.

## Aceptación
- e2e: abrir, señalar, pedir, deshacer y restaurar versión en PDF, hoja y lienzo.
- e2e: «Enviar a Hotel Sol» crea un OK y no envía nada hasta aprobar.
- A11y: el popover y la hoja atrapan el foco; Escape cierra; el chip de contexto se anuncia («Seleccionado: Columna E»).

## Referencias
`capturas/flujos/07-artefacto-pdf.png`, `09-artefacto-documento.png`, `10-artefacto-hoja.png`, `11-artefacto-lienzo.png` · `fuente/Art-*.dc.html` · el informe de v2: `pantallas/Artefacto-informe-*.png`.
