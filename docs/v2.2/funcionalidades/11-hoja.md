# 11 · Hoja de cálculo

## Qué es
Una hoja real, con fórmulas y pestañas, que se maneja con el dedo y con frases. Nexo rellena columnas, aplica formatos, crea gráficos y **explica cualquier número**. Los cambios se ven rellenarse celda a celda y se deshacen de golpe.

## Experiencia
1. **Crear**: «Monta el presupuesto de la reforma de la cocina con los tres presupuestos que te pasé» → Nexo lee los adjuntos, crea la hoja y la abre. También desde «Abrir como hoja» de cualquier tabla.
2. **Pantalla**:
   - Cabecera del visor: ✕ · «Reforma de la cocina» + «Hoja · 3 pestañas» · Compartir · ⋯.
   - **Barra de fórmulas** (radio 12, fondo `--s`, borde `--line` 10 %): referencia 600 `--mu` («D9») + icono ƒ + fórmula en JetBrains Mono 12 («=SUMA(D2:D8)»). Tocarla edita la fórmula con teclado.
   - **Rejilla**: cabeceras de columna (A, B, C…) y de fila (1, 2, 3…) fijas, fondo `--i`, 11/600 `--mu`. Celdas de 30 de alto, 12 px, padding 6; números alineados a la derecha con separador de miles «.»; fila de cabecera en 600; fila de total con filete superior 2 px `--ink` y 700.
   - **Celda seleccionada**: contorno `--ac` 2 px; arrastrar el tirador amplía el rango.
   - **Pestañas** abajo en chips: «Presupuesto» (activa) · «Pagos» · «Proveedores» · «+».
   - Compositor «Pide algo a esta hoja…».
3. **Gestos**: tocar selecciona; doble toque edita; pellizcar hace zoom (50–200 %); desplazar con un dedo; mantener pulsada una cabecera de columna → menú (Insertar, Borrar, Ordenar, Formato).
4. **Pedir y ver rellenarse**: «Añade una columna con el IVA y marca en rojo lo que pase de 2.000 €» →
   - Subtítulo «Hoja · Nexo editando».
   - Se inserta la columna E con cabecera «IVA» y sus celdas aparecen **una a una** (fundido + caída de 4 px, 80 ms de desfase entre filas) con fondo `--okbg` que se desvanece en 2 s.
   - Las celdas que cumplen la regla pasan a `--bad` 600 sobre `rgba(180,35,24,.08)`.
   - Barra de vidrio: «✦ **Hecho.** Columna IVA al 21 % y en rojo las 3 partidas de más de 2.000 €.» + «↶ Deshacer».
   - Chip de contexto «Columna E» sobre el compositor para seguir pidiendo sobre ella.
5. **Explícame este número**: tocar el total y «✦ Explícame» (en el menú de la celda) → hoja de vidrio con titular «Total: 17.429 € con IVA», explicación en 2–3 frases («Suma de las 7 partidas (14.404 €) más el IVA (3.025 €). El 73 % está en muebles, mano de obra y electrodomésticos. Pidiendo otro presupuesto de muebles podrías ahorrar unos 600 €.»), gráfico de barras horizontales (las 3 mayores en el acento) y acciones «Insertar gráfico» · «Pedir otro presupuesto» (que crea una misión).
6. **Exportar**: Descargar Excel (.xlsx con fórmulas), Abrir en Google Sheets (copia en Drive), Descargar PDF (tabla y gráfico, A4 horizontal), Compartir con alguien (permiso).

## Cómo desarrollarlo
**PR V21-I**.
- **Modelo**: `SheetTab` con celdas dispersas en A1 (`Record<string, Cell>`), contrato v21. Guardado en Firestore por pestaña (≤ 1 MB; si crece, trozos de 500 filas en GCS).
- **Motor de fórmulas**: **fast-formula-parser** (MIT) con funciones en español mapeadas a las inglesas (`SUMA→SUM`, `PROMEDIO→AVERAGE`, `SI→IF`, `BUSCARV→VLOOKUP`…; tabla en `packages/sheet/src/es-functions.ts`) y grafo de dependencias propio para recalcular solo lo afectado. **No usar HyperFormula** (licencia GPL o comercial).
- **Rejilla**: componente propio virtualizado (`@tanstack/react-virtual`) pensado para táctil; cabeceras fijas con `position: sticky`; selección con `pointer events`. Alternativa evaluable: **Glide Data Grid** (MIT) si el rendimiento táctil es suficiente.
- **Nexo**: herramienta `sheet_apply({ artifactId, summary, ops: SheetOp[] })`. El servidor valida las referencias, aplica las operaciones en una transacción como un único `SheetChange` (para «Deshacer») y emite `sheet.change`. El cliente anima las celdas nuevas en el orden de las operaciones.
- El agente **lee** la hoja como CSV por pestaña + lista de fórmulas, y la selección como rango A1.
- «Explícame»: el principal recibe la celda, su fórmula y las celdas precedentes (traza del grafo) y responde con `{ headline, body, chart? }`.
- **Exportar**: **ExcelJS** (MIT) conserva fórmulas, formatos y anchos; CSV directo; PDF con `pdf-renderer` (A4 horizontal); Google Sheets = subir el .xlsx a Drive con conversión.
- Formatos numéricos es-ES (`formatMetric` de v2).

## Aceptación
- Unitarias: `parseA1`, funciones en español → resultado igual que Excel en 30 casos (tabla en el test).
- e2e: flujo 10 pantalla a pantalla con API simulada; «Deshacer» revierte el `SheetChange` completo.
- El .xlsx exportado abre en Excel y LibreOffice con las fórmulas activas.
- Rendimiento: 5.000 filas × 20 columnas con scroll a 60 fps en un Pixel 6.

## Referencias
`capturas/flujos/10-artefacto-hoja.png` · `fuente/Art-3-Hoja.dc.html`.
