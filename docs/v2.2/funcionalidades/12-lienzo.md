# 12 · Lienzo en vivo (tipo Figma)

## Qué es
Un lienzo para piezas visuales (carteles, posts, stories, diapositivas) con marcos de tamaño real, selección con tiradores y propiedades a mano. Sobre todo, **cambios pedidos con frases que Nexo hace en vivo, con su cursor a la vista**.

## Experiencia
1. **Crear**: «Diséñame el cartel del mercadillo de Navidad, 13 y 14 de diciembre en la Plaza Mayor» → Nexo crea un lienzo con 3 marcos (Cartel A4, Post 1:1, Story 9:16) a partir de la misma pieza y lo abre.
2. **Pantalla**:
   - Cabecera del visor: ✕ · «Cartel mercadillo» + «Lienzo · 3 marcos» · Compartir · ⋯.
   - Fondo infinito `--h` con puntos `--dot` cada 16 px.
   - Arriba a la izquierda, píldora de vidrio con el zoom «64 %» (tocar: 100 % / ajustar). Arriba a la derecha, «Capas» (hoja con el árbol de capas, arrastrar para reordenar, ojo y candado).
   - Marcos con su nombre encima (10 `--mu`) y sombra `0 10px 24px -14px`.
   - **Barra de herramientas** de vidrio abajo (radio 18): Seleccionar · Marco · Texto · Forma · Imagen · ✦ (en el acento). La herramienta activa en negro.
   - Compositor «Pide un cambio al lienzo…».
3. **Gestos**: dos dedos para mover y hacer zoom; un dedo arrastra el elemento seleccionado; tocar vacío deselecciona; doble toque sobre texto lo edita.
4. **Seleccionar**: contorno `--ac` 2 px y 4 tiradores cuadrados de 8 px (blanco con borde `--ac`). Aparece la **barra de propiedades** de vidrio bajo el marco: fuente («Inter Tight»), tamaño («26»), 4 muestras de color de la paleta del cartel y «✦ Pedir» (sobre `--acbg`). El compositor lleva el chip «Título del cartel».
5. **Nexo edita en vivo**: «Pon el fondo verde musgo y la fecha más grande» →
   - Subtítulo «Lienzo · Nexo está editando».
   - **Cursor de Nexo**: flecha en el acento + etiqueta «Nexo» (11/600 sobre el acento, radio 6) que se mueve hasta cada elemento que toca (300 ms por desplazamiento, `ease-in-out`).
   - Los cambios se animan (color 400 ms, tamaño con muelle).
   - Barra de vidrio «✦ Fondo verde musgo y fecha más grande» + «↶ Deshacer». El marco pasa a «Cartel A4 · v4».
6. **Variantes**: «Dame otras opciones» → 3 marcos nuevos lado a lado («A · Noche», «B · Musgo», «C · Papel»); «Más variantes» · «Usar la B». Las variantes **no sustituyen** lo que había: son marcos nuevos; «Usar» mueve la elegida al sitio del original y archiva las demás en una página «Variantes».
7. **Exportar**: PNG o JPG (cada marco por separado, a 2×), PDF para imprimir (A4 con marcas de corte y 3 mm de sangrado), Enlace editable (quien lo abra puede editar contigo; pide OK si es a otra persona).

## Cómo desarrollarlo
**PR V21-J**.
- **Modelo**: árbol de `CanvasNode` (contrato v21) por artefacto; Firestore (≤ 2.000 nodos; imágenes en GCS). Cambios como `CanvasPatch` (una transacción = una versión deshacible).
- **Render**: **react-konva** (Konva, MIT) para el lienzo (marcos, texto, formas, imágenes, tiradores con `Transformer`). El semitono es un nodo `halftone` (patrón generado en un canvas fuera de pantalla y usado como `fillPatternImage`). **No usar tldraw** (licencia de SDK comercial para producción).
- **Texto**: Konva `Text` con Inter e Inter Tight cargadas antes de pintar (`document.fonts.load`); edición con un `textarea` superpuesto.
- **Nexo**: herramienta `canvas_patch({ artifactId, summary, set, add, remove })`. Antes de aplicar, el servidor emite `canvas.cursor` con la posición del primer nodo afectado y espera 300 ms entre nodos para que el cursor «viaje». Variantes = `add` de marcos nuevos.
- El agente **lee** el lienzo como JSON simplificado (marcos, textos, colores, posiciones) + una miniatura PNG de cada marco (para que vea el resultado).
- **Colaboración** (opcional en este PR): Yjs con el mismo Hocuspocus de la ficha 10 (un `Y.Map` por nodo).
- **Exportar**: PNG/JPG en cliente con `stage.toDataURL({ pixelRatio: 2 })` por marco; PDF en `pdf-renderer` con el marco rasterizado a 300 ppp y marcas de corte.

## Aceptación
- e2e: crear, seleccionar el título, cambiar color a mano, pedir un cambio a Nexo, deshacer, crear variantes y usar una.
- Exportar PNG de un marco A4 a 2× da 1240×1754 (a 150 ppp de base) con texto nítido.
- 60 fps moviendo un marco con 50 nodos en un Pixel 6.
- Visual: `flujos/11-artefacto-lienzo.png`.

## Referencias
`capturas/flujos/11-artefacto-lienzo.png` · `fuente/Art-4-Lienzo.dc.html` · ejemplos de piezas en `flujos/15-galeria-salidas.png` (imágenes generadas, lienzo editable).
