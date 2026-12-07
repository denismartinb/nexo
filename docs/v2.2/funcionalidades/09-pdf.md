# 09 · PDF bien maquetado

## Qué es
Nexo convierte notas, conversaciones o datos en un PDF con el estilo de Nexo (portada con semitono, Inter Tight, tablas limpias, cifras con filete de acento) que se ve en el visor, se corrige señalando y se exporta o se envía con OK.

## Experiencia
1. **Petición**: «Prepárame un PDF con la propuesta para Hotel Sol: rediseño web en 3 fases, 12.000 €. Que quede bonito.»
2. Línea viva y plegado: «Leí tus notas y el briefing · 18 s».
3. **Elegir portada**: «Te propongo 8 páginas con estilo Nexo. Elige la portada:» + tarjeta con 3 miniaturas (Brisa, Grafito, Musgo; la del tema actual seleccionada con contorno `--ink` 2 px desplazado 3 px) + chips «A4 vertical» (activo), «Con tu logo», «Español» + «Otro estilo» · «Crear PDF». Si el usuario no elige en 30 s o ya había elegido antes, Nexo usa el último estilo.
4. **Generación**: línea viva «Maquetando 8 páginas…» y aparece la `ArtifactCard` «Propuesta Hotel Sol · PDF · 8 páginas» que abre el visor.
5. **Visor de páginas**: fondo `--h`; páginas a ancho de pantalla menos 32 px, centradas, separación 14, sombra `0 20px 40px -24px`. Contador de vidrio «1 / 8» arriba al centro que se actualiza al hacer scroll. Pellizcar hace zoom hasta 300 %; doble toque alterna 100/200 %.
6. **Señalar y pedir** (ficha 08): mantener pulsado sobre la tabla de fases → contorno naranja, popover «✦ Cambiar esta tabla» con «Más corta» · «Añade plazos» · «En gráfico» y chip «Página 3 · Tabla de fases». Al pedir, solo se regenera esa página; contador «v2».
7. **Exportar**: Descargar PDF (A4, texto seleccionable, ≈ 2 MB), Enviar a Hotel Sol (pide OK), Enlace para ver (solo lectura, caduca en 30 días), Abrir como documento (convierte en documento editable, ficha 10). Versiones abajo.

## Estilo del PDF (plantilla «proposal»; las demás heredan)
| Elemento | Valor |
|---|---|
| Página | A4 210×297 mm, márgenes 20 mm, fondo blanco |
| Portada | Fondo `#141414`, texto `#FAF7F2`; círculo de semitono de 165 mm a la derecha con puntos del **acento de la paleta elegida** (1,6/2,2 px, rejilla 7 px, máscara radial 40 %→72 %); eyebrow 8 pt espaciado .12em «ESTUDIO DM · PROPUESTA»; titular Inter Tight 600 40 pt interlineado .95 −.04em; subtítulo 10 pt al 70 %; pie «Preparado con Nexo · 1 / 8» 7,5 pt al 60 % |
| Cabecera de página | 7 pt 600 espaciado .1em `#5E5A52`: «03 · FASES Y PRECIO» a la izquierda, marca a la derecha |
| Titular de página | Inter Tight 600 22–26 pt −.03em |
| Texto | Inter 8,5–10 pt / 1,5, `#141414`; secundario `#5E5A52` |
| Tabla | Sin bordes verticales; filetes 0,8 pt `#E5DFD5`; fila total con filete superior 1,4 pt `#141414` y 700 |
| KPIs | Cajas `#F6F2EA` radio 8, cifra Inter Tight 18 pt |
| Gráfico de barras | Barras `#D9D3C9`, la destacada en el acento; etiquetas 6,5 pt |
| Cifras destacadas | Filete izquierdo 2 pt (acento o tinta) + cifra 18 pt + etiqueta |
| Índice | Número en el acento, título 600, página a la derecha, filetes `#E5DFD5` |
| Pie | «Propuesta · Hotel Sol» a la izquierda, «3 / 8» a la derecha, 7 pt `#5E5A52` |

Plantillas: `proposal`, `report`, `itinerary`, `invoice`, `cv`, `guide`. Todas usan los mismos bloques (`PdfBlock`).

## Cómo desarrollarlo
**PR V21-G**. Depende de V21-F.
- **Modelo**: el agente nunca escribe HTML de PDF. Escribe un `PdfSpec` (bloques tipados, contrato v21) con la herramienta `pdf_build({ spec })` o `pdf_patch({ blockId, block })` para cambios señalados.
- **Render**: paquete `packages/pdf` con componentes React por bloque + CSS de impresión (`@page { size: A4; margin: 20mm }`, `break-inside: avoid` en tablas y KPIs). Se renderiza a HTML en servidor (`renderToStaticMarkup`) y se pagina con **Paged.js** (MIT) para numeración y cabeceras.
- **PDF**: servicio `pdf-renderer` en Cloud Run con Chromium (Playwright `page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true })`). Fuentes Inter e Inter Tight embebidas desde el propio contenedor (nada de red). Tiempo objetivo < 4 s para 8 páginas.
- **Vista previa**: el visor pinta el mismo HTML paginado en un iframe sandbox (cada `.pagedjs_page` con `data-page`); cada bloque lleva `data-block-id` para la selección. Así la vista previa y el PDF son idénticos.
- **Miniaturas de portada**: render de la portada a PNG 210×297 a 0,25×.
- **Abrir como documento**: convierte `PdfSpec` → ProseMirror JSON (ficha 10).
- **Logo**: subida a GCS; se coloca en la cabecera de página y en la portada (alto 18 pt).
- Tests: *snapshot* visual de las 3 páginas de `capturas/flujos/08-pdf-plantilla-a4.png` comparando el PDF rasterizado (pdf.js → PNG) con tolerancia 1 %.

## Aceptación
- El PDF de muestra (portada, resumen y fases) coincide con `flujos/08-pdf-plantilla-a4.png`.
- Texto seleccionable y buscable; enlaces activos; metadatos (título, autor, «Nexo»).
- `pdf_patch` sobre un bloque solo cambia ese bloque (diff de `PdfSpec`).

## Referencias
`capturas/flujos/07-artefacto-pdf.png`, `08-pdf-plantilla-a4.png` · `fuente/Art-1-PDF.dc.html`, `Art-0-PDF-muestra.dc.html` (funciones `pdfcover`, `pdfsummary`, `pdfpage` = valores exactos).
