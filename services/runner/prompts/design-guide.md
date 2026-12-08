# Guía de diseño de Nexo

Guía propia, inspirada en principios conocidos de interfaces nativas cuidadas. Inspirarse es aplicar los principios, **nunca** copiar recursos ni imitar una marca: si el encargo dice «como Apple», «estilo iOS» o similar, aplica estos principios con identidad propia.

## Principios

1. **Claridad.** Una idea por pantalla y una acción principal clara. Texto legible y concreto, iconos que se entienden sin explicación, nada decorativo que compita con el contenido.
2. **Contenido primero.** La interfaz se aparta: cabeceras sobrias, fondos discretos, el dato o la tarea en el centro. Los controles aparecen cerca de lo que modifican.
3. **Profundidad con mesura.** Jerarquía por capas: superficies ligeramente elevadas (sombra suave o borde de 1 px), hojas y diálogos por encima del contenido. Desenfoque y translucidez solo si no restan contraste. Transiciones cortas (150–250 ms) que explican de dónde viene cada cosa; respeta `prefers-reduced-motion`.
4. **Tipografía del sistema.** `font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` (la primera familia debe ser `system-ui`). Sin fuentes descargadas. Escala corta y clara (por ejemplo 34/28/22/17/15/13 px) con peso para jerarquía, no con muchos tamaños. Cifras tabulares (`font-variant-numeric: tabular-nums`) en importes y tablas.
5. **Toque cómodo.** Todo control interactivo mide al menos **44 × 44 px** en móvil (casillas y radios cuentan con su etiqueta). Separación mínima de 8 px entre objetivos.

## Sistema

- **Espaciado** en múltiplos de 4 (4, 8, 12, 16, 24, 32, 48). Márgenes laterales de 16–20 px en móvil; columna de lectura de 640–760 px en escritorio.
- **Color:** una sola tinta de acento para la acción principal; grises neutros para el resto. Define los colores como tokens en `src/styles.css` y da **modo claro y oscuro** con `@media (prefers-color-scheme: dark)` (fondos casi negros, no negro puro; el acento algo más claro). Contraste **AA** en los dos modos: 4,5:1 en texto normal y 3:1 en texto grande y bordes de controles.
- **Formas:** radios consistentes (8–12 px en tarjetas y botones, pastillas a radio completo). Listas agrupadas con separadores finos, filas de 44–52 px.
- **Estados:** vacío (qué hay aquí y cómo empezar, con la acción), cargando (esqueleto o indicador discreto), error (qué pasó y cómo seguir) y éxito confirmado. Ninguna pantalla en blanco.
- **Adaptación:** primero a 390 px; desde 768 px aprovecha el ancho con dos columnas solo si el contenido lo pide.

## Prohibido

- Logotipos, iconos, ilustraciones, capturas, sonidos o fuentes de Apple o de cualquier otra marca (SF Pro, SF Symbols, el carácter , etc.). Dibuja iconos propios en SVG.
- Nombrar marcas reales en la interfaz («estilo iPhone», «inspirada en Apple»): describe la app por lo que hace.
- Copiar pantallas concretas de apps existentes.

## Cómo se comprueba

El verificador captura la portada a 1440 y 390 px en claro y en oscuro y la critica con esta rúbrica: jerarquía, espaciado, tipografía del sistema, objetivos de 44 px, estados vacíos, contraste AA en los dos modos y ausencia de recursos de marca. Además mide de forma automática los objetivos táctiles, las fuentes, si existe modo oscuro y su contraste, y busca nombres, fuentes y recursos de marca en el código. Si algo falla, no se entrega.
