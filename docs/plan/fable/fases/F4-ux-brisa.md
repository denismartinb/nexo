# Fase 4 · Interfaz Brisa

**Objetivo:** sustituir la interfaz actual por Brisa, idéntica al diseño, alimentada por datos reales, y usable por alguien no técnico sin explicación.

**Fuentes de verdad, por orden de prioridad:**
1. `../diseno-brisa/fuente/FocoZ3Brisa.dc.html` (escritorio 1440×900) y `FocoZ3BrisaMovil.dc.html` (móvil 390×844). Los estilos en línea son los valores exactos.
2. `../diseno-brisa/BRISA-SPEC.md`: lectura ordenada de lo anterior. Las secciones citadas abajo (§) son de ese documento.
3. `../diseno-brisa/tokens.css`, `ParticleZ.tsx`, `componentes.md`: punto de partida de código.

`Especificacion.dc.html` es una hoja anterior del mismo proyecto; donde discrepe, gana Brisa (§11.2).

**Cómo leer los `.dc.html`:** el marcado está dentro de `<x-dc>`. `{{nombre}}` son huecos que rellena `renderVals()` del script final; `<sc-if>` es un condicional y `<sc-for>` un bucle. El script contiene la máquina de estados del prototipo (§9: temporizadores, datos de muestra): **no se porta**. Sí se portan marcado, estilos, animaciones y la Z.

---

## Qué es Brisa (y qué implica para el producto)

Brisa **no tiene barra lateral ni secciones**. Son dos vistas y un panel:

| Vista | Qué es | Sustituye a |
|---|---|---|
| **Inicio** | Héroe de semitono con la palabra gigante y la Z de partículas, compositor, sugerencias y «Tu día» (En curso, Temas, Rutinas) | Inicio, Automatizaciones, Actividad y la bandeja como páginas |
| **Chat** | **Una sola conversación** con Nexo donde viven todas las misiones, sus subagentes, sus resultados y sus aprobaciones | Lista de misiones, vista de misión, «Necesita tu atención» |
| **Lienzo** | Panel lateral (escritorio) u hoja inferior (móvil) para trabajar un resultado | Pestañas de resultados |

Consecuencias que debes respetar:
- **No hay página de bandeja.** Las aprobaciones son tarjetas dentro del chat. Lo pendiente se señala en la navegación (`Chat · {n}`), en la ficha «Necesita tu OK» y en la línea de estado del héroe. No añadas una sección de atención.
- **No hay lista de misiones.** Las misiones activas se ven en «Tu día › En curso» y en el hilo. El historial es el propio hilo (con virtualización y carga hacia atrás).
- **No hay página de rutinas.** Son tarjetas con interruptor en «Tu día › Rutinas», y se crean hablando.
- La navegación tiene dos destinos: `Inicio` y `Chat`. Rutas: `/` y `/chat`. Un resultado abierto en el lienzo se refleja en la URL (`/chat?lienzo={artifactId}`) para poder compartir y volver.

Lo que el diseño **no** cubre y el producto necesita (Ajustes, Conexiones, Memoria, Uso) se resuelve en F4-E, con validación del titular antes de fusionar.

---

## Reglas de implementación

1. **Tokens primero.** `tokens.css` se importa una vez. Ningún componente contiene un color, radio, sombra, duración o tamaño que no venga de un token. Lint que falle ante valores sueltos.
2. **Un solo sistema de estilos.** CSS Modules + tokens (recomendado: los valores del diseño no encajan en una escala de utilidades). Borra `style.css`, `design.css`, `responsive.css` y el `tokens.css` antiguo.
3. **Fuentes** del diseño (Inter, Inter Tight, JetBrains Mono; pesos en §2.2), autoalojadas, con precarga de los pesos usados.
4. **Componentes sin datos** en `apps/web/src/ui/`, en Storybook con todos sus estados. Las vistas solo componen y conectan datos. Nombres y props: `componentes.md`.
5. **Textos** en `apps/web/src/copy/es.ts`. Los del diseño, literales (§5). Los nuevos siguen su tono: frases cortas, primera persona de Nexo, sin jerga.
6. **Datos de muestra del prototipo fuera.** `Estudio Norte`, `Taller Ruiz`, `48,2 k€`, los tres «Temas» y las tres rutinas de ejemplo son contenido de demostración: en producción esas piezas se pintan con datos reales o no se pintan. Sirven como datos fijos de Storybook y de las pruebas visuales.
7. **Rendimiento:** bundle inicial < 200 KB gzip; la Z ≤ 4 ms por fotograma en un portátil medio, pausada con la pestaña oculta.
8. **Prohibido en la interfaz:** nombres de modelo, versiones de plan, minutos de intervalo, rutas de webhook, «worker», «Vertex».

## Decisiones de diseño ya tomadas (cierran §13 de la spec)

| § 13 | Decisión |
|---|---|
| `.skel` sin definir | Definirla con el `shimmer` del diseño sobre el color de superficie cálido; usarla en el esqueleto de la tarjeta web |
| `@keyframes draw` duplicado | Usar `nx-draw-check` de `tokens.css` para la marca de resultado |
| Texto blanco sobre semitono claro en la cabecera del chat (1,25:1) | Texto en `#141414` sobre esa cabecera. Es la única desviación de color autorizada; documentar con captura |
| Sombra en línea que anula el anillo de foco del compositor | Anillo de foco visible en todos los compositores, con el estilo del que sí funciona (chat móvil) |
| Color de la palabra del héroe (`.wordL`) | Lo que se ve en el diseño: `#141414` |
| Con HECHO / LISTO la letra de partículas pasa a ser C / S | Mantenerlo tal cual: la letra central de la palabra activa es la de partículas |
| Colores distintos entre escritorio y móvil (interruptor apagado, punto de vista previa) | Unificar con los valores de escritorio |
| Restos fríos (`#4A5768`, `#C26A00`) | Sustituir por los equivalentes cálidos de la paleta Brisa |
| Orbe del hilo naranja o negro | Naranja `#FF4A1C`, que es lo que se pinta |
| Objetivos táctiles < 44 px | Ampliar el área de toque a 44 px sin cambiar el tamaño visual |
| Sin `:focus-visible`, puntos de ruptura, áreas seguras, vacío de filtro, error ni animación de cierre | Añadirlos con tokens existentes: ver «Estados que faltan» |
| Número de partículas no fijo | Respetar el cálculo de la fuente (depende del tamaño); no fijar una cifra |

Si al implementar alguna resulta peor de lo esperado, muestra ambas opciones con captura en la PR.

## Pixel-perfect: cómo se comprueba

- Por cada vista y estado de §5, una historia de Storybook y una prueba de Playwright con datos fijos (los del prototipo), a 1440×900 y 390×844, con reloj fijo y `prefers-reduced-motion`.
- **Comprobación numérica (obligatoria):** prueba que lee `getBoundingClientRect` y `getComputedStyle` de los elementos de §12 y de las tablas «Caja a 1440×900» de §3 y §4. Tolerancia: posición y tamaño ± 1 px; color, familia, peso, tamaño de fuente, radio y sombra exactos. Ejemplos que deben cumplirse: héroe en x 12–1428, y 12–532, radio 28; compositor de inicio 760×68 en y 500–568; cabecera de chat de 64 px; columna de chat de 500 px con el lienzo abierto y panel de 876 px.
- **Comparación de imagen:** el paquete no trae PNG porque el lienzo de diseño es privado. Pide al titular la exportación de los dos artboards de Brisa y de los estados que pueda capturar en modo Play; guárdalas en `apps/web/tests/visual/reference/`. Umbral: ≤ 0,5 % de píxeles distintos, excluyendo el canvas de la Z.
- Las instantáneas aprobadas se versionan; todo cambio visual posterior las actualiza a la vista del revisor.

---

## Tanda A · Cimientos (empieza tras F0-10, contra el modelo guionizado)

- **F4-A1 · Sistema de diseño.** Tokens, fuentes, utilidades (`.halftone` §6.1, `.frost`, `.scroll`, `.fade`, `.up`), todas las animaciones de §7. Storybook.
- **F4-A2 · La Z y el orbe.** Integrar `ParticleZ` (héroe) y `ParticleOrb` (avatar de 20, 22 y 30 px) de `ParticleZ.tsx`. Verificar contra §8 en navegador: el port está comprobado en tipos, no visualmente. Estados de la fuente: `idle`, `listening`, `work`, `wait`, `burst`. Mapeo desde datos reales: sin actividad → `idle`; usuario escribiendo (1400 ms) → `listening`; alguna misión `running` → `work`; algo esperando al usuario → `wait`; llega un resultado o se pulsa el héroe → `burst` y vuelta. Actualiza `orbStateFor` de `contracts/events.ts` a estos cinco nombres. Linterna que sigue al ratón y destello al clic, como en la fuente. Prueba de fugas (montar y desmontar 100 veces).
- **F4-A3 · Armazón.** Escritorio (§3): raíz a `100vh` con mínimo 760, sin barra lateral. Móvil (§4): bloque de semitono que se contrae de 350 a 66 px al pasar a Chat, navegación inferior de dos pestañas. Punto de corte a móvil < 768 px; lienzo como superposición < 1100 px (§3.3). Áreas seguras con `env()`.
- **F4-A4 · Inicio.** Cabecera (`Nexo`, `Inicio`, `Chat · {n}`, hora, `Nueva tarea`), palabra con selector HAZLO / HECHO / LISTO (preferencia guardada por usuario), línea de estado con su prioridad (§5.1 D1), saludo por franja horaria, fichas `En curso` y `Necesita tu OK` con contadores reales de `counters`.
- **F4-A5 · Compositor y sugerencias.** Placeholder rotatorio cada 3200 ms, botón `Pedir`, los cuatro chips con sus peticiones. Añadir adjuntos con un botón del mismo estilo que los del diseño (no está dibujado: validar captura). Enviar crea la misión y pasa a Chat con la transición del diseño.

## Tanda B · Chat (necesita F1-06)

- **F4-B1 · Hilo único.** Todas las misiones del usuario en orden, burbuja del usuario (§6.10) y bloques de Nexo. Orbe de 30 px solo en la última misión. Columna de 720 px. Virtualización y carga hacia atrás. `message.delta` para el texto en streaming.
- **F4-B2 · Pensando y trabajando.** `Entendiendo lo que necesitas` con brillo y tres puntos (§6.11) hasta el primer `status.changed`; después, la frase real del agente con el mismo tratamiento.
- **F4-B3 · Subagentes.** Panel `Subagentes en paralelo` (§6.12) con `subagent.*`: nombre, `En cola` / progreso / `Hecho`, barra con reflejo mientras corre. El porcentaje sale de pasos completados sobre pasos del plan del subagente; si no hay plan, barra indeterminada con el reflejo y sin cifra. Nunca un porcentaje inventado.
- **F4-B4 · Aprobación.** Tarjeta §6.17 alimentada por `AttentionItem`: pregunta en lenguaje natural con la acción exacta, botón secundario y primario con las etiquetas de `options`. Vista previa editable desplegable dentro de la misma tarjeta para contenido largo (correo, formulario). Tras resolver, mensaje de resultado §6.18 en verde o gris.
- **F4-B5 · Corrección y control.** El compositor del chat (`Pide otra cosa o responde a Nexo…`) envía a la misión activa más reciente si está en curso, o crea una nueva. Para dirigirse a otra misión, «responder» desde su bloque (cita encima del compositor). Pausar y cancelar: acciones discretas en el bloque de la misión, con el estilo de los botones secundarios del diseño.
- **F4-B6 · Chat vacío** (D2) y cabecera con estado (§6.9).

## Tanda C · Resultados en el chat y lienzo (necesita F2 y F3)

- **F4-C1 · Tarjeta de web** (§6.13). Estados: construyendo (esqueleto), vista previa (iframe aislado de la versión real en el marco con barra de URL), aprobación de publicación, publicada (URL real con punto verde y `ping`), privada. Pulsarla abre la web en el lienzo.
- **F4-C2 · Tarjeta de navegador** (§6.14). Barra de URL con candado y **captura real** (`browser.frame`) en lugar de la página simulada; `Lo que hago` con los pasos reales del agente (`✓`, `●`, `·`). En móvil, `Ahora: {paso}`. Botón «Tomar el control» con el estilo de los botones del diseño; abre el navegador interactivo en el lienzo.
- **F4-C3 · Tarjeta de diseño** (§6.15) y **lienzo** (§6.20, §6.21). Barra con título, zoom y cierre; capas a la izquierda; propiedades a la derecha. Primera versión funcional: seleccionar capa, cambiar `Color de fondo` y `Tamaño del título`, `Exportar` (PNG y PDF). Cada cambio se aplica al instante en el cliente y se guarda como versión nueva del artefacto. Las herramientas `Marco`, `Texto`, `Forma` y `Comentar` solo se muestran si funcionan; si no entran en esta fase, se ocultan (principio 2 del plan). El aviso `Nexo · Toca cualquier capa del cartel o pídeme cambios en el chat.` se mantiene: pedir cambios por chat edita el mismo artefacto.
- **F4-C4 · Tarjeta de información** (§6.16). Cifra con conteo animado, píldora de variación, gráfico de línea y área, desglose. Datos de artefactos `chart` y `table`. `Datos de muestra` no aparece con datos reales; en su lugar, la fuente y la fecha de los datos.
- **F4-C5 · Documento.** No está en el diseño: tarjeta derivada de la de diseño (miniatura, título, píldora `Abrir`) y lectura en el lienzo con la tipografía del diseño. Validar captura.
- **F4-C6 · El lienzo como contenedor general.** El mismo panel aloja web (con conmutador escritorio/móvil y versiones), navegador interactivo, documento y diseño. La columna de chat se estrecha a 500 px con la transición de §3.2.

## Tanda D · «Tu día» (necesita F2)

- **F4-D1 · En curso.** Hasta 3 misiones no terminadas (§6.7): etiqueta `En curso` o `Necesita tu OK`, título, descripción, barras por subagente, `Abrir en el chat` (desplaza el hilo hasta esa misión).
- **F4-D2 · Rutinas.** Tarjeta con `Rutina · {cuándo}` en lenguaje humano (del servidor), descripción, `Activa` / `En pausa` e interruptor (§6.8). Pulsar la tarjeta abre en el chat el historial de esa rutina. Crear: el usuario lo pide en el compositor; no hay formulario.
- **F4-D3 · Temas.** En el diseño son tarjetas de seguimiento (`Ventas online`, `Tu web`, `Competencia`) con mini-gráfico. En el producto, un **tema** es algo que Nexo vigila para ti: se crea desde una rutina de tipo `watch` o desde una sugerencia del repaso proactivo (F2-07), y su tarjeta muestra el último dato y la tendencia. Si el usuario no tiene temas, la sección no aparece.
- **F4-D4 · Filtros** `Todo` · `En curso` · `Temas` · `Rutinas` (§6.6) con estado vacío por filtro (falta en el diseño): una línea con el tono de `Nada en marcha. Pide algo arriba.` del móvil.
- **F4-D5 · Móvil.** `En curso`, `Tus temas` y la lista de rutinas según §4 y §6.23.

## Tanda E · Lo que el diseño no dibuja

Construir solo con componentes y tokens existentes. **Enviar capturas al titular antes de fusionar.**

- **F4-E1 · Ajustes.** Se abre desde el nombre `Nexo` de la cabecera (menú) en escritorio y desde el orbe de la cabecera en móvil, dentro del panel de lienzo u hoja inferior, sin crear una tercera vista. Secciones: Tu cuenta, Calidad (rápida / equilibrada / máxima), Presupuesto y uso, Conexiones, Memoria, Notificaciones, Reglas de aprobación, Datos (exportar y borrar), Cerrar sesión.
- **F4-E2 · Primer uso.** Sobre la propia vista Inicio: el saludo del héroe y tres pasos en el chat (conectar Google es opcional). Sin asistente aparte.
- **F4-E3 · Avisos del sistema.** Sin conexión, sesión caducada, presupuesto alcanzado: mensajes de Nexo en el hilo y línea de estado del héroe; nunca un modal.
- **F4-E4 · Notificaciones y PWA.** Icono con la Z, permiso contextual, acciones Aprobar y Ver.

## Estados que faltan y hay que añadir

`:focus-visible` en todo control; cargando (esqueleto con `shimmer`); error con reintento como mensaje de Nexo; sin conexión; animación de cierre del lienzo (inversa de la de entrada); contenido largo (petición de 2.000 caracteres, 300 mensajes, 30 rutinas); `prefers-reduced-motion` (Z en fotograma fijo, §8.5).

## Definición de hecho de la fase

- Comprobación numérica y comparación de imagen en verde para todas las vistas y estados de §5, en escritorio y móvil.
- axe sin violaciones graves; navegación completa por teclado; contraste AA en todo texto.
- Prueba con 5 personas no técnicas (`../VERIFICACION.md`).
- `prototype/demo`, los CSS antiguos y `live*.tsx` borrados. Ninguna cadena de datos de muestra en el bundle de producción.
