# Nexo v2 · Criterios de aceptación y pruebas

Un PR no se fusiona si falla cualquiera de estos puntos en CI.

## 1. Comparación visual (pixel perfect)

- Storybook con datos fijos idénticos al prototipo (los textos y cifras de `fuente/`) para cada pantalla: `Inicio`, `Misiones`, `Mision`, `Perfil`, `Rutina`, `Artefacto-informe`.
- Playwright: viewport 390×H (H = alto de la captura), `deviceScaleFactor: 1`, fuentes autoalojadas cargadas (`document.fonts.ready`), animaciones congeladas (`animation-play-state: paused` + Z en su primer fotograma con semilla fija), y comparación contra `capturas/pantallas/{Pantalla}-{paleta}-{modo}.png` con `toHaveScreenshot({ maxDiffPixelRatio: 0.01, threshold: 0.1 })`.
- Matriz: **6 pantallas × 6 temas = 36 comparaciones**. Excepción: la Z de partículas se enmascara (`mask`) porque es aleatoria.
- Las capturas de referencia se hicieron con Chromium en Linux, con las fuentes de Google; si el render de fuentes autoalojadas difiere en antialiasing, sube `threshold` a 0.15 pero no `maxDiffPixelRatio`.
- Diferencias deliberadas respecto a la captura (las que estén en `PREGUNTAS-ABIERTAS.md` y se hayan decidido) se documentan en el PR con captura antes/después.

## 2. Comportamiento (e2e con la API simulada)

Escribe cada escenario como prueba de Playwright contra la API de pruebas (eventos SSE guionizados):

1. **Tema**: elegir Musgo + Oscuro en Perfil cambia toda la app sin recargar; recargar no produce parpadeo (comprueba el color del primer fotograma con `page.screenshot` antes de `DOMContentLoaded`); otro dispositivo recibe `profile.updated` y cambia; `Sistema` sigue `prefers-color-scheme` en vivo.
2. **Foto**: subir imagen → recorte → avatar actualizado en Inicio y Perfil; «Quitar foto» vuelve a «DM».
3. **Borrar chat**: papelera → confirmación en sitio → Eliminar → toast → Deshacer restaura en la misma posición; sin Deshacer, `DELETE` se llama a los 5 s exactos; un chat con trabajo en marcha muestra «¿Eliminar y detener la misión?».
4. **Misión con plan** (sustituye a la v2): enviar petición → tarjeta de plan con 5 pasos → los estados cambian **en sitio** con los eventos (no se añaden mensajes) → llega una aprobación al hilo principal → «Reservar 412 €» → línea de estado verde y el paso «Hotel en Alfama» pasa a «Reservando». Ningún texto de la pantalla contiene «subagente».
5. **Pasos desplegables**: tocar un paso lo despliega en sitio con «Cambiar», «Saltar» y «Parar»; «Parar» pide confirmación; `/m/:id/subagentes` redirige a `/m/:id`.
6. **Rutina métrica**: evento `routine.result` nuevo → la tarjeta de Novedades cuenta hasta el nuevo valor, cambia la variación y la sparkline; el punto «Nuevo» desaparece tras 1 s visible; el pie «Próxima en N min» baja sin peticiones.
7. **Rutina con artefacto**: la tarjeta abre `/a/:id?v=n`; el visor muestra «versión n de n», el documento es claro en tema oscuro, y «Pedir a Nexo que lo arregle» crea una misión con el artefacto adjunto.
8. **Editar rutina**: cambiar a «Cada hora» y «No avisar» → Guardar habilitado → guardar → toast y tarjeta actualizada («CADA HORA»); cerrar con cambios pide confirmación; el interruptor guarda al instante; fallo de API revierte.
9. **Recordatorio**: marcar → tachado → a los 4 s se pliega; Deshacer antes lo recupera.
10. **Sin conexión**: cortar el stream → banda «Sin conexión…»; al volver, se reanuda con `Last-Event-ID` sin duplicar elementos.

## 3. Accesibilidad

- `axe-core` sin violaciones *serious/critical* en las 8 pantallas × 2 modos.
- Contraste (calculado sobre los tokens; añade este test unitario que recorre `tokens-v2.css`):

| Par | Brisa claro | Brisa oscuro | Grafito claro | Grafito oscuro | Musgo claro | Musgo oscuro |
|---|---|---|---|---|---|---|
| ink / surface | 18,42 | 12,09 | 17,75 | 12,95 | 17,79 | 12,66 |
| muted / surface | 6,86 | 5,65 | 6,80 | 5,85 | 7,16 | 6,04 |
| muted / ground | 6,42 | 6,76 | 6,12 | 6,79 | 6,53 | 7,12 |
| accent-ink / accent-bg | 7,08 | 8,43 | 10,61 | 8,71 | 8,19 | 9,24 |
| on-accent / accent | **3,36** | 6,64 | 7,76 | 7,87 | 4,93 | 9,41 |

  Mínimo 4,5 en todo salvo la excepción marcada (ver PREGUNTAS-ABIERTAS §1).
- Navegación completa con teclado y con lector de pantalla en: crear misión, aprobar, borrar chat, cambiar tema, editar rutina.
- `prefers-reduced-motion`: ninguna animación salvo fundidos ≤ 120 ms.

## 4. Rendimiento

- Bundle inicial < 200 KB gzip (Inicio). Perfil, Rutina y el visor se cargan bajo demanda.
- LCP < 2,0 s en móvil medio (Moto G Power, 4G simulada) con datos reales.
- La Z ≤ 4 ms por fotograma; parada con la pestaña oculta o fuera de pantalla.
- Lista de Chats con 1.000 elementos sin caídas por debajo de 55 fps al hacer scroll.
- Un evento SSE actualiza la tarjeta correspondiente en < 50 ms (medir con `performance.mark`).

## 5. Unitarias (contratos)

- `initialsOf`, `formatMetric`, `formatDelta`, `shouldNotify`, `groupOf` con tabla de casos (incluye: `shouldNotify` con `change` y último valor `undefined`; `formatDelta(0)` → «±0,0 %»; nombres con tildes y un solo nombre).
- Cálculo de `nextRunAt` en cambios de hora de Europe/Madrid (último domingo de marzo y de octubre).

## 6. v2.1 · Láminas de experiencia

Las 18 láminas de `capturas/flujos/` no se comparan píxel a píxel (son composiciones de varias pantallas), pero **cada teléfono dibujado en ellas es un estado que debe existir** en Storybook con los mismos datos. Para cada lámina:

| Lámina | Historias de Storybook mínimas | e2e |
|---|---|---|
| 01 regla | `chooseDisplay` en la tabla de la lámina | unitaria |
| 02 rápido | respuesta directa, línea en curso, línea terminada | pregunta corta sin tarjeta |
| 03 viaje | ficha viaje: rellenando, con OK, cerrada | eventos `ficha.section` en orden aleatorio → orden fijo |
| 04 web | plan: en curso, paso desplegado, revisión, publicada | «Publicar» pide OK |
| 05 compra | ficha compra con comparativa y OK | «Comprar» pide OK, «Ahora no» deja la misión en pausa |
| 06 trámite | lista de pasos con «es tuyo» | recordatorio creado por paso del usuario |
| 07–08 PDF | visor PDF, hoja de exportar, página A4 | PDF generado: páginas, fuentes incrustadas, sin desbordes |
| 09 documento | presencia, selección, propuesta, compartir | dos clientes convergen; aceptar/descartar |
| 10 hoja | rejilla, relleno, Explícame, exportar | `SheetChange` + Deshacer; .xlsx con fórmulas |
| 11 lienzo | marcos, selección, cursor de Nexo, variantes | patch + Deshacer; PNG a 2× |
| 12 Liquid Glass | `Glass` en los 6 temas + reducir transparencia | sin `backdrop-filter` fuera de `glass.css` |
| 13 borde vivo | anillos, burbuja, flash, modos | `edgeNow` y ausencia dentro de misión |
| 14–16 galerías | las 16 rutinas, 20 salidas y 20 misiones | `show` con props inválidas rechazado |
| 18 misión en una web | tarjeta en directo, «Entra tú», toma de control, código, ver en grande, OK antes de pulsar | web de pruebas: sin OK técnicos; el agente no recibe nada durante el control; OK invalidado si cambia el importe |
| 17 misión larga | propuesta con avisos, espera, aviso agrupado, `since` + OK con caducidad, Inicio con misiones largas | reloj falso: silencio nocturno, caducidad, tope de gasto; checkpoint tras matar el worker |

Cada ficha de `funcionalidades/` añade sus propios criterios en su sección **Aceptación**; son obligatorios.
