# 13 · Galería de salidas en la conversación

## Qué es
Las respuestas de Nexo no son solo texto: cada tipo de resultado tiene su **tarjeta de salida** en la conversación (y se abre a pantalla completa en el visor si es un artefacto). La galería define 20 componentes, más 16 tarjetas de rutina y 20 misiones tipo.

## Componentes (en `capturas/flujos/15-galeria-salidas.png`)
| Componente | Uso típico | Interacción |
|---|---|---|
| Tabla comparativa | Seguros, tarifas | Ordenar por columna; la recomendada en `--okbg` con su porqué |
| Comparativa de producto | Compras | Carrusel horizontal; «Comprar» pide OK |
| Gráfico de líneas | Visitas, precios | Mantener pulsado = tooltip; se dibuja de izquierda a derecha al aparecer |
| Gráfico de reparto (donut) | Gastos | Tocar un sector filtra los movimientos |
| Línea de tiempo | Itinerarios | Cada día se despliega; «Al calendario» crea eventos (OK si invita a otros) |
| Mapa con puntos | Rutas | MapLibre con el estilo del tema; tocar un punto abre su ficha |
| Imágenes generadas | Carteles | 4 variantes; tocar elige; «Variar la elegida» |
| Lienzo editable | Retocar una pieza | Abre el lienzo (ficha 12) |
| Presentación | Resúmenes | Miniaturas deslizables; descarga PowerPoint o PDF |
| Vista previa web | Webs | Móvil/escritorio; «Publicar» pide OK |
| Datos en directo | Marcadores, precios | Se actualiza por SSE; nunca más de 1 vez por segundo |
| Borrador de correo | Envíos | Editable en sitio; «Enviar» pide OK |
| Lista de pasos | Trámites | Lo que Nexo puede hacer y lo que es tuyo |
| Respuesta con fuentes | Preguntas | Números volados que abren la fuente en una hoja |
| Evento | Citas | «Añadir al calendario» |
| Test | Aprender | Respuesta inmediata, racha |
| Antes / después | Reformas, retoques | Deslizador |
| Audio | Resúmenes para escuchar | Reproductor con forma de onda |
| Mini app | Hipoteca, presupuestos | Deslizadores; se recalcula al instante |
| Momento de logro | Ahorro, objetivo | Ráfaga de partículas una vez (nunca en bucle) |

## Cómo desarrollarlo
**PR V21-K** (frontend + herramienta).
- Herramienta del principal `show({ component, props })`: el `component` es uno de la lista y `props` se valida con zod (`packages/contracts/src/outputs/*.ts`, un esquema por componente). Un `show` crea `MainThreadItem { kind: 'output', component, props }` (añadir al contrato, campo nuevo compatible).
- `apps/web/src/outputs/*.tsx`, un componente por tipo, con historias en Storybook usando los datos de la galería y los 6 temas.
- Gráficos: SVG propio (sin librería) para línea, barras y donut, con los colores del tema; animación de trazo con `stroke-dashoffset`.
- Mapa: **MapLibre GL** (BSD) con estilo propio por tema (fondo `--h`, carreteras `--line`, puntos en el acento).
- Mini apps: componentes fijos (hipoteca, presupuesto, división de gastos); nada de código generado ejecutado en la conversación (lo generado va en iframe sandbox en el visor).
- Accesibilidad: cada gráfico lleva una tabla equivalente oculta para lectores de pantalla.

## Aceptación
- Storybook: los 20 componentes en los 6 temas, sin colores fuera de tokens.
- e2e: `show` con props inválidas se rechaza en servidor y el principal reintenta.

## Referencias
`capturas/flujos/15-galeria-salidas.png`, `14-galeria-rutinas.png`, `16-galeria-misiones.png` · `fuente/Galeria-*.dc.html`.
