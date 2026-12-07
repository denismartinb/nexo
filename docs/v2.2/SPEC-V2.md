# Nexo v2 · Especificación de pantallas y componentes

> **Nota v2.1.** Donde este documento contradiga `funcionalidades/`, mandan las fichas:
> §1.8 navegación (píldora negra) → ficha 01 (lente de vidrio) · §2 Inicio («Necesita tu OK» y mosaico) → ficha 02 · §4 Chats → ficha 03 (Misiones, `/misiones`) · §5 Misión → ficha 04 · **§6 Subagentes y detalle → retirado** (ficha 14) · §7 Editar rutina → se amplía con la ficha 07 · §8 Visor de artefacto → ficha 08. Las capturas de `capturas/pantallas/` ya reflejan v2.1.

Fuente de verdad visual: `fuente/*.dc.html` (los estilos en línea son los valores exactos) y `capturas/` (8 pantallas × 6 temas, 1×, 390 px de ancho). Este documento ordena esos valores y, sobre todo, **define el comportamiento** que el prototipo solo insinúa.

Convenciones:
- Medidas en px CSS a 390 px de ancho. `r` = border-radius. `pad` = padding (arriba derecha abajo izquierda).
- Colores siempre por token de `tokens-v2.css` (`--nx-*`). Entre corchetes el nombre corto del prototipo (`[--s]`).
- **(inferido)** = la fuente no lo define; es una decisión de este documento. **(decidir)** = está en `PREGUNTAS-ABIERTAS.md` con un valor por defecto.
- Tipografía: Inter (UI), Inter Tight 600 (`.disp`: títulos y cifras), JetBrains Mono (solo la insignia «BTC» y URLs). Base 14/1.4.
- Iconos: trazo 2 (2.2 en flechas), `stroke-linecap: round`, 16–18 px, `currentColor`. Los trazados exactos están en la fuente; pásalos a un componente `<Icon name>` (lucide tiene equivalentes casi idénticos: `bell`, `refresh-cw`, `layout-grid`, `activity`, `pencil`, `trash-2`, `search`, `plus`, `mic`, `arrow-up`, `chevron-left`, `x`, `share`, `download`, `camera`, `list-checks`, `file-text`, `table`, `bar-chart-3`, `gauge`). Si usas lucide, compara con captura: el grosor debe quedar en 2.

---

## 0. Esqueleto de la app

### 0.1 Rutas

| Ruta | Pantalla | Fuente |
|---|---|---|
| `/` | Inicio | `Main.dc.html` |
| `/perfil` | Perfil y ajustes | `Perfil.dc.html` |
| `/chats` | Chats (historial) | `Chats.dc.html` |
| `/m/:missionId` | Misión · conversación principal | `Mision.dc.html` |
| `/m/:missionId/subagentes` | Subagentes de la misión | `Subagentes.dc.html` |
| `/m/:missionId/subagentes/:subId` | Detalle de un subagente (solo lectura) | `Hilo.dc.html` |
| `/rutinas/:id` | Editar rutina | `Rutina.dc.html` |
| `/a/:artifactId` (`?v=n`) | Visor de artefacto | `Informe.dc.html` |

- Navegación con View Transitions API cuando exista: avanzar = deslizamiento 24 px + fundido 220 ms `cubic-bezier(.2,.8,.2,1)`; volver = inverso. Sin soporte: corte limpio. `prefers-reduced-motion`: solo fundido 120 ms.
- El botón «atrás» de cada cabecera hace `history.back()` si la entrada anterior es de la app; si se entró por enlace directo o notificación, navega al padre lógico (Subagente → Subagentes → Misión → Inicio; Rutina e Informe → Inicio).
- El scroll de Inicio y de Chats se restaura al volver.

### 0.2 Marco y áreas seguras

- Contenedor de app: `100vw × 100dvh`, `background: --nx-ground`, `overflow: hidden`; cada pantalla scrolla en su propio contenedor (`overscroll-behavior: contain`).
- La fuente no usa áreas seguras: **suma** `env(safe-area-inset-top)` a los paddings superiores de cabecera (22 px / 26 px) y `env(safe-area-inset-bottom)` a los `bottom` de la navegación (22), compositores (22–24) y barras inferiores.
- Las barras flotantes inferiores (navegación, compositor de misión, barra de solo lectura, CTA de subagentes y de artefacto) reservan su altura + 24 px como `padding-bottom` del contenido para que el último elemento nunca quede tapado.

### 0.3 Escritorio (inferido: el diseño v2 es solo móvil)

Hasta que haya diseño de escritorio, por encima de 768 px:
- Columna central `max-width: 440px` centrada para Inicio, Perfil, Chats, Rutina (se ve como el móvil, que es la referencia aprobada).
- Misión a ≥ 1100 px: dos columnas, como un proyecto de Claude Code. Conversación principal (máx. 720 px) a la izquierda y panel de Subagentes (380 px, mismo contenido que la pantalla Subagentes, sin su cabecera ni su CTA) fijo a la derecha. El detalle de un subagente se abre en ese panel con «‹ Subagentes» arriba. El botón de subagentes de la cabecera se oculta.
- Visor de artefacto a ≥ 1100 px: hoja lateral derecha de 60 % sobre la misión (como el Lienzo de Brisa), con la URL `/a/:id`.
- Pide validación con captura antes de fusionar cualquier pantalla de escritorio.

### 0.4 Tema

- Dos atributos en `<html>`: `data-palette` (`brisa|grafito|musgo`) y `data-theme` (`light|dark`). Valores en `tokens-v2.css`.
- Preferencia en `UserProfile.prefs` (`palette`, `mode: system|light|dark`) y copia en `localStorage['nx.theme']` para pintar sin parpadeo: script en línea en `<head>`, antes de cualquier CSS, que lee la copia, resuelve `system` con `matchMedia('(prefers-color-scheme: dark)')` y fija los atributos y `<meta name="theme-color">` (= `--nx-ground` del tema resuelto: `#FAF7F2`, `#161A20`, `#F3F3F1`, `#141518`, `#F4F5EE`, `#12160F`).
- En `system`, escucha `change` de la media query y cambia en vivo.
- Cambio de tema: transición de 200 ms de `background-color`, `color`, `border-color` en la raíz y las tarjetas (no en todo `*`). La Z cambia de color en el siguiente fotograma (lee `--nx-accent` con `getComputedStyle` al detectar el cambio de atributo con `MutationObserver`; no en cada fotograma).
- **Contenido generado siempre claro**: documentos de artefacto y maquetas web llevan `.nx-artifact-doc` (fondo `#FFF`, texto `#141414`, `color-scheme: light`) en cualquier tema.
- Prohibido usar literales de color en componentes; regla de lint que falle ante `#hex`, `rgb(`, `hsl(` fuera de `tokens*.css`. Excepciones permitidas: `#fff` de la perilla no existe ya (usa `--nx-surface`); los colores del documento de artefacto viven en `.nx-artifact-doc`.

### 0.5 Datos en tiempo real

Todas las pantallas se alimentan del stream SSE único por usuario (`/v1/stream`, ver `FUNCIONALIDADES.md`) más una carga inicial REST. Regla general:
- Primera carga: esqueleto con el `shimmer` de Brisa en la forma exacta de la tarjeta (mismas alturas), nunca spinner a pantalla completa.
- Un evento que cambia una tarjeta visible la actualiza **en sitio** con un cruce de 180 ms; no reordena la lista mientras el dedo está sobre ella (aplaza el reordenamiento al soltar).
- Sin conexión: banda fina superior `--nx-inset` con «Sin conexión. Te enseño lo último que tengo.»; las acciones que requieren red se deshabilitan con ese mismo texto como `title`.

---

## 1. Componentes compartidos

### 1.1 `Frost` (tarjeta base)
- `background: --nx-surface; border: 1px solid rgba(var(--nx-line-rgb), .06); box-shadow: --nx-shadow-frost`.
- Radios por uso: 24 (secciones y tarjetas de Novedades), 22 (tarjetas de rutina, mosaico, artefacto), 20 (miniatura de artefacto), 18 (botones de hoja), 999 (píldoras), 50 % (botones redondos).
- Pulsable (`<a>` o `<button>`): `:active` → `transform: scale(.98)` 120 ms; `:focus-visible` → `outline: 2px solid var(--nx-ink); outline-offset: 3px`.

### 1.2 `IconButton`
- 44×44, `r 50%`, variantes: `frost` (cabeceras), `inset` (`--nx-inset`, sin borde: dictar, adjuntar, editar), `primary` (`--nx-ink` con icono `--nx-surface`: enviar, nuevo chat).
- Variante compacta 36×36 (lápiz de la tarjeta de rutina) con área táctil ampliada a 44 por `::before` sin cambiar el tamaño visual.
- Siempre `aria-label`. `disabled`: opacidad .4, sin sombra.

### 1.3 `Switch`
- Normal 40×24 (pad 2, perilla 20) en tarjetas; grande 52×30 (pad 3, perilla 24) en Editar rutina.
- Encendido: pista `--nx-ink`, perilla a la derecha. Apagado: pista `rgba(var(--nx-line-rgb), .18)`, perilla a la izquierda. Perilla `--nx-surface` con `--nx-shadow-knob`.
- Movimiento: perilla 220 ms `cubic-bezier(.3,1.4,.5,1)` (rebote suave de Brisa); pista 160 ms.
- `role="switch"`, `aria-checked`. Optimista: cambia al instante, llama a la API; si falla, vuelve atrás con toast «No he podido cambiarla. Inténtalo otra vez.».

### 1.4 `StatusPill` (chips de estado)
- `font 11/600` (12/500 en chips de subagente), `pad 4px 10px` (5px 10px en chips de subagente), `r 999`.
- Variantes: `attention` (`--nx-accent-bg` / `--nx-accent-ink`), `ok` (`--nx-ok-bg` / `--nx-ok`), `neutral` (`--nx-inset` / `--nx-ink`), `muted` (`--nx-inset` / `--nx-muted`), `solid-accent` (`--nx-accent` / `--nx-on-accent`, con punto de 6 px que late con `pulse 1.6s`).

### 1.5 `StatusGlyph` (estado de subagente, 22 px; 14 px en la tarjeta de delegación)
| Estado | Dibujo |
|---|---|
| `waiting_user` | borde 2 `--nx-accent`, relleno `--nx-accent-bg` |
| `running`/`queued` | borde 2 discontinuo `--nx-muted`, sin relleno, gira 360° en 6 s lineal (`queued`: sin giro, opacidad .5) |
| `ready_for_review` | borde 2 `--nx-ok`, relleno `conic-gradient(--nx-ok 0 75%, transparent 0)` (en 14 px: relleno sólido `--nx-ok`) |
| `done` | relleno `--nx-muted`, check `--nx-surface`, trazo 3.4, 11 px |
| `failed` (inferido) | relleno `--nx-danger`, «!» `--nx-surface` |
| `cancelled` (inferido) | borde 2 `--nx-line-25`, raya diagonal |

`aria-hidden`; el estado se anuncia en el texto de la fila.

### 1.6 `Toast`
- Píldora `--nx-ink` / texto `--nx-surface` 13 px, `pad 6px 6px 6px 18px`, gap 12, sombra `--nx-shadow-toast`, centrada, `bottom: 96px` (encima de la navegación) o `bottom: 96px` sobre el compositor.
- Acción opcional: botón 36 px alto, `pad 0 14`, fondo `rgba(var(--nx-on-ink-rgb), .14)`.
- Entra con `up` (12 px + fundido, 300 ms). Dura 5 s (con acción) o 3 s; se pausa con el dedo encima o el foco dentro. `role="status"`. Un solo toast a la vez: el nuevo reemplaza al anterior.

### 1.7 `BottomSheet`
- Velo `rgba(20,20,20,.35)` (en oscuro `rgba(0,0,0,.5)`), hoja `--nx-ground`, `r 30px 30px 0 0`, `pad 10px 16px 28px (+safe-area)`, sombra `--nx-shadow-sheet`, asa 40×5 `--nx-line-18`.
- Abre con `transform: translateY(100%) → 0` 320 ms `cubic-bezier(.2,.8,.2,1)`. Cierra arrastrando hacia abajo > 80 px o > .5 px/ms, tocando el velo, con Escape o con «atrás» del sistema.
- Trampa de foco; al cerrar devuelve el foco al disparador. `role="dialog"`, `aria-modal`, `aria-label`.

### 1.8 `NavPill` (navegación inferior)
- Solo en Inicio y Chats. `Frost`, `pad 5`, gap 4, `r 999`, sombra `--nx-shadow-nav`, `position: fixed; bottom: 22px (+safe-area); left: 50%; translateX(-50%)`.
- Dos enlaces 110×44, `r 999`, 14/500. Activo: fondo `--nx-ink`, texto `--nx-surface`, `aria-current="page"`. El fondo activo se desliza entre pestañas (360 ms con el rebote de Brisa).
- Insignia (inferido): si hay aprobaciones abiertas, «Chats» muestra un punto de 7 px `--nx-accent` a la derecha del texto; `aria-label="Chats, 1 pendiente"`.
- Se oculta al hacer scroll hacia abajo > 24 px y reaparece al subir (200 ms), para no tapar contenido.

### 1.9 `Composer`
Tres variantes; mismo comportamiento base:
- Píldora `r 999`, `pad 6px 6px 6px 18px`; input 16 px (evita el zoom de iOS), sin borde; botones de 44.
- Enter envía; Mayús+Enter salto de línea; el campo crece hasta 5 líneas (entonces `r 24`) y después scrolla.
- «Enviar» deshabilitado con el campo vacío. Al enviar: el texto aparece al instante como burbuja (optimista); si falla, la burbuja muestra «No se ha enviado · Reintentar».
- Dictar: Web Speech API (`es-ES`). Mientras escucha, el botón pasa a `--nx-accent` con anillo que late y la Z de Inicio entra en estado `listening`. Sin soporte: botón oculto.
- Foco: `box-shadow: 0 0 0 6px rgba(var(--nx-shadow-rgb), .05), --nx-shadow-composer`.

| Variante | Dónde | Diferencias |
|---|---|---|
| `home` | Inicio | `Frost`, sombra `--nx-shadow-composer`, placeholder «Pide lo que sea…», botones Dictar (`inset`) + Enviar (`primary`). Montado a caballo del borde inferior del semitono. Enviar crea una misión y navega a `/m/:id` con transición compartida (la píldora del compositor viaja a su sitio en la misión). |
| `mission` | Misión | fondo `--nx-surface`, borde `1px --nx-line-10`, sombra `--nx-shadow-composer-chat`, `pad 6`, botones Adjuntar + Dictar + Enviar, placeholder «Escribe a Nexo…», pie 12 px `--nx-muted` centrado: «Nexo pasa tus indicaciones a los subagentes». Fijo abajo, 12 px a los lados. |
| — | Subagente | **No hay compositor**: `ReadOnlyBar` (§6.4). |

### 1.10 `Avatar`
- Círculo `--nx-ink` con iniciales (`initialsOf`) en Inter Tight 600, `--nx-surface`, tracking −.02em. Tamaños: 44 (Inicio, 15 px, anillo `0 0 0 3px --nx-halftone-base, 0 0 0 4px rgba(line,.12)`), 104 (Perfil, 38 px, anillo `0 0 0 4px --nx-ground`).
- Con foto: `<img>` `object-fit: cover` en el mismo círculo; mientras carga se ven las iniciales; si falla, se quedan las iniciales.

### 1.11 `SectionHeader`
- Fila `space-between / baseline`, `pad 0 4`. Título `h2` 15/600 con icono de 16 a la izquierda (gap 8). Derecha: 12 px `--nx-muted` (texto) o enlace 12/600 con área táctil 44.

### 1.12 `ArtifactCard` (en conversación) y `ArtifactThumb` (carrusel)
- **Card**: `Frost r 22`, `pad 14`, gap 14; icono 48×48 `r 14` `--nx-inset` (icono por tipo: documento `file-text`, tabla `table`, gráfico `bar-chart-3`, web `globe`); título 15/600; tipo 13 `--nx-muted` («Documento · 4 páginas», «Tabla · 9 opciones»). Toque → `/a/:id`.
- **Thumb**: `Frost r 20`, 180 px de ancho, `scroll-snap-align: start`. Arriba 96 px de semitono pequeño (punto 6 px) con una «hoja» blanca de 62 px (miniatura real cuando exista: imagen `previewHref` recortada `object-fit: cover`); abajo `pad 10px 12px 12px`, título 13/600 y tipo 12 `--nx-muted`.

### 1.13 Movimiento global
- Entrada de tarjetas al aparecer por primera vez: `rise` de Brisa (8 px + desenfoque 6 px → 0, 420 ms), escalonado 40 ms, máximo 6 elementos.
- `prefers-reduced-motion: reduce`: sin `rise`, sin giro de glifos, sin latido, Z quieta (§2.2).

---

## 2. Inicio (`/`)

Orden vertical fijo: Héroe → Compositor → **Novedades** → **Rutinas** → **Recordatorios** → **Misiones** → NavPill. Contenedor `pad 0 14px 120px`, gap 22 entre secciones.

### 2.1 Cabecera del héroe
- Es lo **único** que hay arriba: logotipo «Nexo» (Inter Tight 600 18, punto de 12 px con muesca `inset -3px -2px 0 --nx-halftone-base`) a la izquierda y `Avatar` 44 a la derecha. `pad 18px 18px 0 22px` dentro del semitono. Sin «Nueva tarea», sin pestañas, sin ajustes.
- Avatar → `/perfil`. `aria-label="Tu perfil y ajustes"`.

### 2.2 Semitono, saludo y la Z
- Semitono: `position:absolute; left/right/top 10; height 360; r 30`, fondo `--nx-halftone-base` + `--nx-halftone-image` / `--nx-halftone-size`.
- Línea de estado (`left 32, top 84`): punto 7 px `--nx-accent` con `pulse 2s` + 11/600 `--nx-muted`. Texto según contadores del stream:
  - hay aprobaciones y trabajo: «{n} misiones en marcha · {k} espera(n) tu OK»
  - solo trabajo: «{n} misión(es) en marcha»
  - solo aprobaciones: «{k} cosa(s) esperan tu OK»
  - nada: «Todo al día» (sin latido, punto `--nx-muted`).
  Toque en la línea con aprobaciones → la misión más antigua con aprobación abierta.
- Saludo `h1` Inter Tight 600 24/1.1, −.03em, `max-width 260`: «Hola, {primer nombre}» + salto + «¿Qué necesitas?». Nombre > 12 caracteres: se corta con elipsis en la primera línea (la segunda no cambia).
- Palabra `HAZLO` Inter Tight 600 118, lh .8, −.065em, centrada, `top 184`, color `--nx-ink`; la «Z» es transparente y la pinta el canvas de partículas `ParticleZ` (paquete nexo-plan) en `--nx-accent`. La posición de la Z se toma del `getBoundingClientRect` del `<span>` transparente (no se calcula con métricas de fuente), y se recalcula en `resize` y en `document.fonts.ready`. Si el canvas aún mide 0 al montar, reintenta en el siguiente `ResizeObserver`.
- Estados de la Z (`orbStateFor`): `listening` al escribir o dictar, `work` si hay subagentes corriendo, `wait` si hay aprobaciones, `idle` si nada; `burst` 1,2 s al llegar un `routine.result` notificable o un subagente terminado.
- Pausa el bucle de animación con la pestaña oculta y cuando el semitono sale de pantalla (`IntersectionObserver`).

### 2.3 Compositor de inicio
Variante `home` (§1.9). `margin-top` tal que su centro quede en el borde inferior del semitono (top 342 en la fuente). Sugerencias de Brisa (chips) **no** están en v2: no se pintan (decidir).

### 2.4 Novedades (resultados de rutinas) — NUEVO
Propósito: el sitio donde «llega» lo que hacen las rutinas. Una tarjeta **por rutina** con su último resultado (no una por ejecución).

Reglas de contenido:
- Aparece una rutina si tiene un resultado en las últimas 24 h o un resultado sin ver. Máximo 4 tarjetas; si hay más, la cuarta posición es una fila «Ver {n} más» que despliega el resto en sitio.
- Orden: primero las que tienen resultado **sin ver y notificado**, luego por `at` descendente.
- Una tarjeta nueva o actualizada entra con `rise`; si cambia el valor de una métrica visible, el número hace un conteo de 400 ms hasta el nuevo valor y el chip de variación hace un destello de su fondo.
- «Visto»: cuando la tarjeta ha estado ≥ 1 s visible al 60 % se marca `seenAt` (lote cada 5 s). Sin ver → punto 7 px `--nx-accent` antes de la hora.
- Sin rutinas activas: la sección no se pinta. Con rutinas pero sin resultados en 24 h: la sección no se pinta.
- Encabezado: `SectionHeader` icono `activity`, «Novedades», derecha «Lo que traen tus rutinas».

**2.4.1 `ResultCard` · forma `metric`** (ejemplo: precio del bitcoin)
- `Frost r 24`, `pad 16`, gap 10.
- Fila 1: insignia 32×32 `r 10` `--nx-inset` (JetBrains Mono 600 11 con el símbolo, o icono de la rutina) · título 600 (`metric.label`) · hora relativa 12 `--nx-muted`.
- Fila 2 (`space-between / flex-end`, gap 12): cifra Inter Tight 600 32/1.05 −.04em (`formatMetric`), debajo chip de variación (`ok` si sube, `attention` si baja más del umbral, `muted` si ±0) con `formatDelta(pct, window)`. A la derecha sparkline 132×48: polilínea de los últimos 12 puntos de `series`, trazo 2.2 `--nx-accent`, extremos redondeados; escala Y min-max de esos puntos con 6 px de margen. Con < 2 puntos no hay sparkline.
- Pie: separador `--nx-line-07`, `pad-top 10`, 12 `--nx-muted`: «Rutina · {frecuencia} · {fuente o "Datos de muestra" solo en Storybook}» y a la derecha «Ajustar» 12/600 `--nx-ink` → `/rutinas/:id`.
- Toque en la tarjeta (fuera de «Ajustar») → `/rutinas/:id` con el historial a la vista (scroll a «Últimos resultados»).
- La fuente del dato (`source.title`) se muestra en el pie en lugar de «Datos de muestra» y enlaza a `source.url` (abre pestaña nueva).

**2.4.2 `ResultCard` · forma `summary`** (texto)
- Misma fila 1 (icono de la rutina). Cuerpo 13/1.45 `--nx-muted`, máx. 3 líneas con `line-clamp`; toque → hoja con el texto completo y «Ajustar».

**2.4.3 `ResultCard` · forma `artifact`** (ejemplo: rendimiento de la web)
- Fila 1 como arriba (icono `gauge` o el de la rutina), hora «hoy, 9:00».
- Cuerpo: `headline` + `body` en una frase de 2 líneas máx., 13/1.45 `--nx-muted`.
- Enlace de artefacto embebido: fondo `--nx-inset`, `r 16`, `pad 10`, gap 12; icono 44×44 `r 12` `--nx-surface`; título 600 «Informe de rendimiento»; 12 `--nx-muted` «Artefacto · semana del 1 dic»; chevron 14 a opacidad .5. → `/a/:artifactId?v={version}`.

**2.4.4 Error de rutina**
- Tarjeta con fila 1 normal y cuerpo «No he podido hacerlo esta vez: {motivo corto}.» + botón texto «Reintentar» (ejecuta ya). Tras 3 fallos seguidos: «La he pausado tras 3 intentos.» + «Revisar» → `/rutinas/:id`.

### 2.5 Rutinas — CAMBIA
- `SectionHeader` icono `refresh-cw`, «Rutinas», derecha «Se ejecutan solas».
- Carrusel horizontal a sangre (`margin 0 -14px; pad 0 14px 6px`), gap 10, `scroll-snap-type: x mandatory`, **sin barra de desplazamiento visible**.
- `RoutineCard`: `Frost r 22`, `flex 0 0 200px`, `min-height 164`, `pad 14`, gap 10, columna.
  - Fila superior: frecuencia 11/600 +.08em mayúsculas `--nx-muted` («CADA 10 MIN», «LUNES · 9:00», «CADA DÍA · 8:00»); a la derecha, gap 4: `IconButton` compacto lápiz (36, `inset`) → `/rutinas/:id` + `Switch` 40×24.
  - Título 14/600/1.3, máx. 2 líneas.
  - Pie (`margin-top: auto`): «Último: {resultado corto}» 12/500 `--nx-ink` + «Próxima en 7 min» / «Mañana, 8:00» 12 `--nx-muted`. Apagada: «En pausa» en lugar de la próxima, y toda la tarjeta salvo el interruptor a opacidad .6.
  - Resultado corto por forma: métrica → `formatMetric`; artefacto → «informe listo»; resumen → primeras 4 palabras del titular; error → «no se pudo» en `--nx-danger`.
- Orden: activas primero, por próxima ejecución; luego en pausa.
- Última tarjeta del carrusel (inferido): «Nueva rutina» con borde discontinuo `--nx-line-15`, icono `plus`; al tocar pone el foco en el compositor de inicio con el texto «Cada » preescrito.
- «Próxima en N min» se recalcula cada 30 s sin peticiones.

### 2.6 Recordatorios
- Sección `Frost r 24`, `pad 16px 16px 8px`. Cabecera: icono `bell`, «Recordatorios», derecha «{n} esta semana».
- Fila: `min-height 52`, separador superior `--nx-line-07`; casilla 24 `r 50%` (borde 1.5 `--nx-line-28`; marcada: relleno y borde `--nx-ink`, check `--nx-surface` dibujado con `nx-draw-check`); texto 500, una línea con elipsis; chip de fecha 12/600 `pad 4px 10px` (`urgent` → `--nx-accent-bg/--nx-accent-ink`, si no `--nx-inset/--nx-muted`).
- Marcar: tachado + opacidad .5 al instante; a los 4 s la fila se pliega (altura → 0, 240 ms) y se archiva; toast «Hecho · Deshacer» durante esos 4 s.
- Muestra los de los próximos 7 días, máx. 5; si hay más, fila «Ver todos» (lista completa en hoja). Se crean hablando con Nexo («recuérdame…»); no hay formulario. Sin recordatorios: la sección no se pinta.
- Un recordatorio vencido manda push a su hora (si notificaciones ≠ none).

### 2.7 Misiones (mosaico)
- `SectionHeader` icono `layout-grid`, «Misiones», derecha enlace «Ver todas» → `/chats`.
- Rejilla 2 columnas, gap 10.
- **Destacada** (ocupa 2 columnas; solo si hay alguna misión con aprobación abierta; si hay varias, la más antigua): fondo `--nx-ink`, texto `--nx-surface`, `r 24`, `pad 16`, gap 10. Fila: `StatusPill solid-accent` «Necesita tu OK» + hora 12 a .75. Título Inter Tight 600 22/1.1. Línea 13 a .8 con el resumen de lo que espera («Hotel en Alfama listo para reservar · 412 €»). Barra de progreso 4 px (`rgba(var(--nx-on-ink-rgb), .18)` con relleno `--nx-surface`) + «{done} de {total} subagentes listos» 12 a .85. → `/m/:id` con scroll a la tarjeta de aprobación.
- **Mosaico** (`Frost r 22`, `pad 14`, `min-height 150`): `StatusPill` (En curso `neutral`, Listo para revisar `ok`, Resuelto `muted`, Necesita tu OK `attention` si no es la destacada), título Inter Tight 600 16/1.15 (máx. 3 líneas), pie 12 `--nx-muted` («2 subagentes activos · 40 min», «1 artefacto · ayer»).
- Contenido: misiones no borradas con actividad en los últimos 7 días, máx. 4 en el mosaico (más la destacada). Orden: en curso, listas para revisar, resueltas; dentro, por `updatedAt`.
- Sin misiones: tarjeta única a 2 columnas, `Frost`, texto «Cuando me pidas algo, lo verás aquí.» 13 `--nx-muted`.

---

## 3. Perfil y ajustes (`/perfil`)

Único lugar con ajustes. Cabecera: `IconButton frost` ‹ (volver) · «Perfil» Inter Tight 600 17 centrado · hueco de 44.

### 3.1 Cabecera de perfil
- Semitono `margin 18px 10px 0`, `r 30`, `pad 26px 20px 22px`, columna centrada gap 10.
- `Avatar` 104 + botón cámara 44 (`--nx-surface`, borde 3 `--nx-halftone-base`, `right/bottom −4`).
- Nombre Inter Tight 600 24 −.03em. Toque largo o toque en el nombre (inferido) → edición en línea (input con el mismo estilo; Enter guarda, Escape cancela; máx. 40 caracteres).
- Botón «Cambiar foto» `--nx-surface` `r 999` 36 alto 13/600.

### 3.2 Hoja «Foto de perfil»
- `BottomSheet` con título «Foto de perfil» y tres botones `Frost r 18` 52 alto: «Hacer una foto» (`<input type=file accept="image/*" capture="user">`), «Elegir de la galería» (`accept="image/*"`), «Quitar foto y usar iniciales» (`--nx-danger`; solo si hay foto).
- Tras elegir: pantalla de recorte circular (inferido: hoja a altura completa, imagen con arrastre y pellizco, máscara circular de 280 px, botones «Cancelar» y «Usar foto»). Exporta 512×512 webp calidad .85 en el cliente, sube con URL firmada (`POST /v1/me/photo` devuelve `uploadUrl`), y actualiza el avatar en todas las pantallas por `profile.updated`. Mientras sube: el avatar muestra la nueva imagen con un anillo de progreso `--nx-accent`.
- Archivos > 15 MB o no imagen: toast «Esa imagen no me sirve. Prueba con otra.».

### 3.3 Apariencia
- Eyebrow 11/600 +.08em mayúsculas `--nx-muted`, `margin 0 0 10px 6px`: «Apariencia». Tarjeta `Frost r 24 pad 16`, gap 16.
- **Color de la interfaz** (600, `margin-bottom 10`): `radiogroup` de 3 columnas gap 8. Cada opción es un `<button role="radio">`: muestra 84 px alta `r 16` con fondo `--nx-ground` del tema, semitono de 36 px (`r 10`, punto 5 px) arriba, barra de texto 40×8 `--nx-ink` abajo a la izquierda y punto 14 `--nx-accent` abajo a la derecha, **pintados con los valores de esa paleta en el modo resuelto actual**. Etiqueta 13 («Brisa · actual», «Grafito», «Musgo»; 600 si seleccionada). Seleccionada: anillo `0 0 0 2px --nx-surface, 0 0 0 4px --nx-ink`; no seleccionada: `inset 0 0 0 1px --nx-line-10`.
  - Comportamiento: aplicar **al instante** a toda la app (no hay «Guardar»), persistir (`PATCH /v1/me` `prefs.palette`) y escribir `localStorage`. Flechas izquierda/derecha mueven la selección (patrón radiogroup).
  - «· actual» acompaña a Brisa siempre (es el nombre del tema original), no a la selección. (decidir: renombrar a «Brisa»).
- **Modo** (600): segmentado `--nx-inset` `r 999 pad 4`; tres botones 40 alto 13/500 «Sistema», «Claro», «Oscuro»; el activo con fondo `--nx-surface` y sombra `0 1px 3px rgba(0,0,0,.12)`; el fondo activo se desliza (240 ms). Aplica al instante y persiste `prefs.mode`.

### 3.4 Ajustes
- Eyebrow «Ajustes». Tarjeta `Frost r 24 pad 4px 16px`. Filas `<a>` 52 alto con separador `--nx-line-07` (sin separador en la primera): icono 16 en cuadro 32 `r 10` `--nx-inset` · título 500 · valor 13 `--nx-muted` · chevron 14 a .45.
- Filas y destino (pantallas no diseñadas: usar el mismo lenguaje: cabecera de Perfil + tarjetas `Frost` con filas de 52; validar con captura):
  | Fila | Valor | Destino |
  |---|---|---|
  | Notificaciones | «Solo lo importante» | hoja con radio: Todo / Solo lo importante / Nada + botón «Activar avisos en este dispositivo» (pide permiso de push) |
  | Conexiones | «Gmail, Calendar» | lista de conectores MCP con estado y «Conectar» (OAuth) |
  | Permisos de Nexo | «Pedir OK al pagar» | política por tipo de riesgo (`Risk`): Pedir OK / Hacerlo sin preguntar / Nunca |
  | Gasto mensual | «Límite 50 €» | gasto del mes, límite editable, desglose por misión y rutina |
  | Idioma | «Español» | solo español por ahora (fila no pulsable, sin chevron) (decidir) |
  | Privacidad y datos | — | exportar mis datos, memoria de Nexo (ver/borrar), borrar cuenta |
- «Cerrar sesión»: botón 48 alto `r 999`, borde `--nx-line-15`, 600; confirma con hoja «¿Cerrar sesión en este dispositivo?».

---

## 4. Chats (`/chats`)

Historial de conversaciones. Cada chat = una misión (su conversación principal) o una conversación suelta sin misión.

### 4.1 Cabecera
- `pad 26px 18px 6px`. «Chats» Inter Tight 600 28 −.03em. Derecha, gap 8: `IconButton frost` buscar · `IconButton primary` «+» (nuevo chat → `/` con foco en el compositor).
- Buscar (inferido): la cabecera se transforma en un campo `Frost r 999` con autofocus; filtra por título y última línea en el cliente (y en servidor si hay > 200 chats) con 150 ms de espera; «Cancelar» a la derecha.

### 4.2 Lista
- Grupos «Hoy», «Esta semana», «Anteriores» (por `lastAt` en la zona del usuario). Eyebrow del grupo `margin 0 0 8px 6px`. Cada grupo es una tarjeta `Frost r 24 pad 4px 6px 4px 16px`.
- `ChatRow` 64 alto mínimo: enlace (título 600 una línea con elipsis + hora 12 `--nx-muted`; debajo última línea 13 `--nx-muted` con elipsis) y botón papelera 44 (`trash-2`, opacidad .55; hover/foco 1 y fondo `--nx-inset`).
- Carga paginada de 30 en 30 al acercarse al final (scroll infinito con centinela).
- Sin chats: ilustración ninguna; texto centrado «Aún no hay conversaciones.» + botón «Empezar una» → `/`.

### 4.3 Borrar (papelera)
1. Toque en la papelera → la fila se transforma **en sitio** (cruce 160 ms, misma altura) en: «¿Eliminar «{título}»?» (500, elipsis) · «Cancelar» (36 alto, `--nx-inset`) · «Eliminar» (36 alto, `--nx-danger` con texto `--nx-ground`, 600). El foco va a «Cancelar». Escape o tocar otra fila cancela.
2. Si el chat tiene trabajo en marcha (`hasRunningWork`), el texto es «¿Eliminar y detener la misión?».
3. «Eliminar» → la fila se pliega (altura → 0 y fundido, 240 ms); si el grupo queda vacío desaparece; toast «Chat eliminado · Deshacer» 5 s.
4. Persistencia: `DELETE /v1/chats/:id` se llama **al cerrarse el toast** (no antes). «Deshacer» cancela la llamada y la fila vuelve a su sitio con `rise`. Si la app se cierra con el toast abierto, la petición se envía con `navigator.sendBeacon`.
5. En servidor es borrado suave (`deletedAt`): desaparece del stream y de búsquedas, se cancela la misión si corría, y se purga a los 30 días (artefactos incluidos; los publicados en web se despublican).
6. Gesto (inferido): deslizar la fila a la izquierda > 72 px revela el mismo botón «Eliminar»; deslizar del todo equivale a pulsarlo.

---

## 5. Misión · conversación principal (`/m/:missionId`)

Modelo: como un proyecto de Claude Code. Hay **un agente principal (Nexo)** con el que el usuario habla; Nexo reparte el trabajo en **subagentes**. El usuario **solo escribe aquí**. Todo lo que necesita al usuario (aprobaciones, preguntas) llega a este hilo.

### 5.1 Cabecera
- `pad 22px 16px 0`, fila gap 12: `IconButton frost` ‹ · bloque título (Inter Tight 600 17 −.02em una línea con elipsis; debajo 12 `--nx-muted` con punto 7 px `--nx-accent` latiendo: «Nexo · {n} subagentes trabajando» / «Nexo · esperando tu OK» / «Nexo · terminado» sin latido) · **botón Subagentes**.
- **Botón Subagentes**: `Frost`, 44 alto, `r 999`, `pad 0 12px 0 8px`, gap 8, 13/600: tres círculos de 22 px solapados (−9 px) con borde 2 `--nx-surface` que representan los estados de los 3 subagentes más relevantes (orden: espera OK, corriendo, listo; colores: `--nx-accent`, `--nx-ink`, `--nx-muted`), y el número total. Si un subagente está corriendo, su círculo tiene un arco que gira. `aria-label="Ver los {n} subagentes de esta misión"`. → `/m/:id/subagentes`.
- Sin subagentes (misión simple que Nexo resuelve solo): el botón no aparece.
- Menú de misión (inferido, mantener pulsado el título): Renombrar · Detener · Eliminar.

### 5.2 Hilo
`pad 22px 16px (altura del compositor + 24)`, columna gap 16. Elementos (`MainThreadItem`):

- **Mensaje del usuario**: alineado a la derecha, `max-width 84%`, `--nx-ink`/`--nx-surface`, `r 20px 20px 6px 20px`, `pad 12px 16px`, 14/1.45.
- **Mensaje de Nexo**: sin burbuja, 15/1.55, markdown (párrafos, listas, negrita, enlaces subrayados `--nx-ink`, código en `--nx-inset`). En streaming el texto aparece por palabras y un cursor de 2 px late al final.
- **Tarjeta de delegación** (`DelegationCard`): `Frost r 22`, `pad 6px 14px 4px`. Una fila de 40 px por subagente (separador `--nx-line-07`): `StatusGlyph` 14 · nombre 13/500 · estado 12 (color y peso por estado: espera OK `--nx-accent-ink` 600; listo `--nx-ok` 600; corriendo y resuelto `--nx-muted` 400). Última fila: «Ver subagentes» 13/600 + chevron → `/m/:id/subagentes`. **Se actualiza en sitio** con `subagent.updated` (el texto del estado cruza en 180 ms; no se añaden mensajes nuevos por cada cambio). Si Nexo delega una segunda ronda, crea una segunda tarjeta.
- **Artefacto**: `ArtifactCard` (§1.12), precedido normalmente de un mensaje de Nexo que lo presenta.
- **Aprobación** (`ApprovalCard`, de `AttentionItem`): `r 22`, `pad 16`, gap 12, fondo `--nx-gate-bg`, borde `--nx-gate-border`. Eyebrow «Necesito tu OK» `--nx-accent-ink`. Pregunta 14/500/1.45 (en segunda persona, con importe y condiciones). Botones 44 alto `r 999` a partes iguales: secundario «Ahora no» (`--nx-surface`, borde `--nx-line-15`) y primario «{verbo} {importe}» («Reservar 412 €») (`--nx-ink`/`--nx-surface`, 600).
  - Al decidir: los botones se sustituyen por una línea `role="status"` 13/600: aprobado → `--nx-ok` «Aprobado. El subagente del hotel está reservando.»; rechazado → `--nx-muted` «Hecho, lo dejo en pausa. Dime si busco otra opción.». Optimista con reversión si la API falla.
  - Si la aprobación viene de un subagente, la tarjeta lo nombra en el texto («El subagente del hotel…»). El estado del subagente en la tarjeta de delegación pasa a «Reservando» o «En pausa».
  - Doble confirmación (inferido) para importes > límite de «Permisos de Nexo»: el primario pide mantener pulsado 600 ms (relleno que avanza).
  - Caducidad: si nadie responde en 24 h, la tarjeta muestra «Caducada. Pídeme que lo intente otra vez.» y el subagente queda en pausa (no se rechaza solo).
- **Línea de trabajo** (`working`): única, siempre la última del hilo; 13 `--nx-muted` con glifo `running` de 14 y la frase de lo que se está haciendo ahora («Comparando vuelos y buscando mesa para el sábado…»), que combina las frases de los subagentes que corren. Desaparece cuando nada corre.
- Al entrar en la misión: scroll al final, salvo si se llega desde «Necesita tu OK» (scroll a la tarjeta de aprobación abierta, con un destello del borde 600 ms).
- Mensajes nuevos con el usuario leyendo arriba: no se fuerza el scroll; aparece una píldora flotante «Nuevos mensajes ↓» sobre el compositor.

### 5.3 Qué hace Nexo cuando el usuario escribe a mitad de misión
- Responde siempre en el hilo principal (nunca en un subagente).
- Si la indicación afecta a subagentes («mejor con desayuno»), Nexo se lo reenvía a los afectados, lo dice en una frase («Se lo paso al subagente del hotel.») y el detalle del subagente muestra la nueva instrucción como un segundo bloque de encargo.
- «Para» / «Detén todo» → detiene todos los subagentes y lo confirma. «Detén el hotel» → solo ese.

### 5.4 Compositor
Variante `mission` (§1.9), fijo abajo. Adjuntar abre el selector de archivos (imágenes, PDF, ≤ 20 MB, máx. 5); los adjuntos se ven como chips encima del campo antes de enviar.

---

## 6. Subagentes (`/m/:missionId/subagentes`) y detalle

### 6.1 Cabecera y resumen
- Cabecera `pad 22px 16px 0`: ‹ (vuelve a la conversación principal) · hueco 44.
- Bloque `pad 16px 22px 0`: eyebrow con el título de la misión; `h1` «Subagentes» Inter Tight 600 28/1.05 −.03em; texto 13/1.45 `--nx-muted`: «Nexo los reparte y los coordina por ti. Aquí ves qué hace cada uno; para pedir algo, escribe en la conversación principal.»; barra de progreso 4 px (`--nx-line-08` con relleno `--nx-ink`) + «{done} de {total} terminados · {coste}» 12 `--nx-muted` (coste en €, 2 decimales, `formatMetric`).

### 6.2 Lo que han generado
- Eyebrow 13/500 `--nx-muted` `margin 22px 0 10px 22px`: «Lo que han generado · {n}». Carrusel de `ArtifactThumb` (§1.12), gap 10, `pad 0 14px 6px`, sin barra visible. Sin artefactos: la sección no se pinta.

### 6.3 Grupos
- En este orden: «Esperando tu OK», «En curso», «Listo para revisar», «Resuelto» (`groupOf`). Grupos vacíos no se pintan.
- Cabecera de grupo: botón 44 alto, `pad 0 8`, 13/500 `--nx-muted`, «{grupo} · {n}» + chevron 14 que rota −90° al plegar (250 ms). `aria-expanded`. Estado plegado recordado por misión en `sessionStorage`. Por defecto todos abiertos salvo «Resuelto» si tiene > 3.
- `SubagentRow` (enlace a `/m/:id/subagentes/:subId`): rejilla `28px 1fr`, gap columna 12, `pad 8px 8px 10px`, `r 18` (fondo `--nx-inset` al pulsar). Columna 1: `StatusGlyph` 22 y, si hay chips, una línea de árbol 1.5 px `--nx-line-14` que baja hasta los chips. Columna 2: título 16/500 (elipsis) + hora 13 `--nx-muted` («ahora», «12 min», «1 h»); frase 13 `--nx-muted` (elipsis); chips (margin-top 8, gap 6, wrap): «Apruébalo en la conversación» (`attention`, toque → `/m/:id` con scroll a la aprobación), «{n} artefacto(s)» (`neutral`, toque → carrusel filtrado o al artefacto si es 1), «Error» (`--nx-danger`) si falló.
- Al cambiar de estado, la fila se mueve al grupo nuevo con animación FLIP de 300 ms.

### 6.4 CTA inferior
- Enlace fijo `left/right 12, bottom 22`: 56 alto, `r 999`, `--nx-ink`/`--nx-surface`, 600, icono de bocadillo 18 + «Volver a la conversación principal». Sombra `0 18px 40px -20px rgba(var(--nx-shadow-rgb), .5)`.

### 6.5 Detalle de subagente (`/m/:missionId/subagentes/:subId`) — solo lectura
- Cabecera 120 alto: ‹ (a Subagentes) a la izquierda (top 22); en el centro, orbe 58 (`radial-gradient(circle at 35% 30%, #fff 0, --nx-accent 38%, --nx-ink 100%)`, respira 3 s escala 1↔1.06; quieto si el subagente no corre) y debajo, solapando 8 px, píldora `Frost` 15 Inter Tight 600 «Subagente · {nombre}»; a la derecha botón de pasos (`list-checks`, `aria-expanded`).
- Hilo (`pad 4px 16px 20px`, gap 12):
  - Enlace a la misión (curva de 22×16 + título de la misión, 14 `--nx-muted`) → `/m/:id`.
  - **Encargo**: borde 1.5 discontinuo `--nx-line-18`, `r 20`, `pad 12px 16px`, 13/1.45 `--nx-muted`: «Encargo de Nexo: {brief}». Instrucciones posteriores del usuario, reenviadas por Nexo, aparecen como más bloques de encargo con «Nueva indicación: …».
  - **Pasos** (al abrir con el botón): `Frost r 22 pad 14px 16px`; eyebrow «Lo que hago»; una fila por paso con punto 8 px (hecho `--nx-ok`, espera OK `--nx-accent`, activo `--nx-ink` latiendo, pendiente `--nx-line-25`) · título 13 · estado 12 `--nx-muted` («Hecho», «Espera tu OK», «Ahora», «Pendiente»).
  - **Registro**: mensajes del subagente como tarjetas `r 24` `--nx-surface` borde `--nx-line-06` `pad 16px 18px` 15/1.55 (markdown); herramientas usadas como líneas compactas 12 `--nx-muted` («Abrí tap.pt», «Comparé 9 vuelos»), plegables; artefactos como `ArtifactCard`; capturas del navegador (miniatura 16:10, `r 14`) si las hay.
  - En vivo: el registro crece con el stream; si el usuario está al final, se mantiene pegado al final.
- **`ReadOnlyBar`** (sustituye al compositor): `Frost r 24`, `left/right 12, bottom 24`, `pad 12px 12px 12px 18px`, gap 12; texto 13/1.4 `--nx-muted` «Solo lectura. Para pedir cambios, escribe a Nexo en la conversación principal.»; botón «Ir al chat» 44 alto `r 999` `--nx-ink`/`--nx-surface` 13/600 → `/m/:id`. `role="note"`.

---

## 7. Editar rutina (`/rutinas/:id`)

- Cabecera: `IconButton frost` × («Cerrar sin guardar») · «Editar rutina» 17 · botón «Guardar» (44 alto, `pad 0 18`, `--nx-ink`/`--nx-surface`, 600).
- «Guardar» deshabilitado (opacidad .4) si no hay cambios. Cerrar con cambios → hoja «¿Descartar los cambios?» (Descartar / Seguir editando). Guardar → `PATCH /v1/routines/:id`, vuelve atrás y toast «Rutina guardada». Si Nexo necesita reinterpretar la instrucción, el guardado tarda: el botón muestra un punto que late y el texto «Guardando…».
- **Estado**: `Frost r 24 pad 16`: título Inter Tight 600 20 −.02em; 12 `--nx-muted` «Activa · próxima comprobación en 7 min» / «En pausa»; `Switch` grande. El interruptor guarda al instante (no espera a «Guardar»).
- **Qué tiene que hacer**: etiqueta (eyebrow), `<textarea>` 3 filas, `r 20`, borde `--nx-line-10`, `--nx-surface`, `pad 14px 16px`, 15/1.5, sin redimensionar, crece hasta 8 filas. Al guardar, Nexo valida que sigue siendo ejecutable; si cambia la forma del resultado (p. ej. de métrica a informe), pregunta en una hoja antes.
- **Cada cuánto**: `radiogroup` de chips 40 alto `pad 0 16` `r 999` 13/500, wrap gap 8: «Cada 10 min», «Cada hora», «Cada día», «Cada semana», «Otra…». Activo `--nx-ink`/`--nx-surface` con borde `--nx-ink`; inactivo `--nx-surface` con borde `--nx-line-12`.
  - «Cada día» y «Cada semana» muestran debajo (inferido) un selector de hora (y de día) con el mismo estilo de chip.
  - «Otra…» abre una hoja con un campo «Dímelo con tus palabras» («los laborables a las 7:30») que Nexo convierte en `cron` y muestra la interpretación («De lunes a viernes a las 7:30») antes de aceptar.
  - Mínimo 10 min. Bajo el grupo, 12 `--nx-muted` con el coste estimado al mes cuando supere 1 € (inferido): «≈ 2,10 € al mes».
- **Cuándo avisarme**: `radiogroup` en `Frost r 24 pad 4px 16px`; opciones 56 alto con separador: radio 20 (marcado: borde 6 `--nx-ink`; no: borde 2 `--nx-line-25`) · título 500 · descripción 12 `--nx-muted`.
  - «Cada vez» — «Te llega una notificación con cada resultado»
  - «Solo si cambia más de un {2} %» — «Los demás resultados se guardan en Novedades sin avisar». El número es editable (inferido: al estar marcada, toque en el número → campo numérico 1–50).
  - «No avisar» — «Solo se guarda en Novedades»
  - Para rutinas de forma `artifact` o `summary` la opción de porcentaje se sustituye por «Solo si hay algo importante» (Nexo decide; `NotifyRule` `always` con filtro del agente) (decidir).
- **Últimos resultados**: tarjeta con 3 filas de 46 (hora 13 `--nx-muted` · valor 600 · variación 12/600 en `--nx-ok` o `--nx-danger`); toque en la tarjeta → hoja con el historial completo (30 días, scroll infinito). Para artefactos: filas «Versión {n} · {fecha}» → `/a/:id?v=n`.
- «Eliminar rutina»: 48 alto `r 999`, borde y texto `--nx-danger`. Confirma en hoja «¿Eliminar la rutina? Sus resultados se borrarán.» Eliminar → vuelve a Inicio, toast «Rutina eliminada · Deshacer» (mismo patrón diferido que Chats).

---

## 8. Visor de artefacto (`/a/:artifactId`)

Inspirado en los artefactos de Claude: cabecera mínima, documento a pantalla, versiones y acciones.

- Cabecera `pad 22px 16px 0`, gap 10: × (`frost`, cierra: vuelve atrás) · título 600 una línea + 12 `--nx-muted` «Artefacto · versión {v} de {n}» · `IconButton frost` Compartir · `IconButton frost` Descargar PDF.
  - Toque en «versión {v} de {n}» → hoja con la lista de versiones (fecha, quién la generó); elegir cambia `?v=`. Gesto (inferido): deslizar horizontalmente sobre la cabecera cambia de versión.
  - Compartir: `navigator.share` con el enlace público si el artefacto se ha publicado; si no, hoja «Crear enlace para compartir» (privado por defecto; publicar exige confirmación).
  - Descargar PDF: `pdfHref` (generado en servidor); mientras se genera, el icono muestra progreso.
- Procedencia `margin 16px 14px 0`, 12 `--nx-muted` con icono `refresh-cw` (rutina) o `layout-grid` (misión): «Generado por la rutina «{título}» · hoy, 9:00» / «Generado en la misión «{título}»» (enlace).
- **Documento** (`article.nx-artifact-doc`): `margin 12px 10px 0`, `r 24`, borde `rgba(20,20,20,.08)`, sombra `--nx-shadow-doc`, `pad 24px 20px`, gap 22. **Siempre claro.** Se renderiza el HTML del artefacto dentro de un `<iframe sandbox="allow-scripts">` sin `allow-same-origin`, con CSP propia, altura ajustada a su contenido por `postMessage`. El informe de ejemplo es la referencia de estilo para los informes que genere Nexo (plantilla en el runner):
  - eyebrow periodo 11/600 +.08em mayúsculas `#5E5A52`; `h1` Inter Tight 600 28/1.05 −.03em (la conclusión, no el nombre del informe); entradilla 14/1.55 `#3D3A35`.
  - Puntuaciones: rejilla 4 columnas gap 6; anillo 62 (`conic-gradient(color v×3.6deg, #EEE9E1 0)`), disco interior 50 blanco con la cifra Inter Tight 600 18 (≥ 90 `#16A34A`/`#15803D`; 50–89 `#F59E0B`/`#92400E`; < 50 `#DC2626`/`#B42318`); etiqueta 11/1.25 `#5E5A52`. Los anillos se dibujan de 0 al valor en 700 ms al entrar en pantalla.
  - Tabla de métricas en tarjeta con borde `rgba(20,20,20,.08)` `r 16`: filas `pad 12px 14px` (nombre 600 + explicación 12 `#5E5A52` · valor 600 · chip «Bien/Mejorable/Mal»).
  - «Qué mejoraría»: lista numerada 14/1.5 con la acción en negrita.
  - Pie 11 `#5E5A52` con método y fuente.
- Barra inferior fija `left/right 12, bottom 22`, gap 8: «Pedir a Nexo que lo arregle» (52 alto, `--nx-ink`/`--nx-surface`, 600) → crea una misión con el artefacto adjunto y navega a ella; botón redondo 52 `Frost` con lápiz → `/rutinas/:routineId` (solo si la procedencia es una rutina).

---

## 9. Accesibilidad (obligatorio en todas las pantallas)

- Contraste verificado en los 6 temas (ver `ACEPTACION.md` §3): todo texto ≥ 4,5:1 salvo la excepción conocida de Brisa claro (`--nx-on-accent` blanco sobre `#FF4A1C` = 3,36:1 en «Necesita tu OK» de 11 px) (decidir).
- Objetivos táctiles ≥ 44×44 (los visuales menores amplían su área).
- Orden de foco = orden visual; foco visible en todo lo pulsable; `aria-live="polite"` para la línea de trabajo y los cambios de estado de aprobación; toasts `role="status"`.
- Cada icono decorativo `aria-hidden`; cada botón de icono con `aria-label` en español (los de la fuente).
- Escala de texto del sistema hasta 200 %: nada se corta; las tarjetas crecen en alto; los carruseles mantienen ancho de tarjeta y permiten scroll.
- VoiceOver/TalkBack: las tarjetas pulsables se leen como un único elemento con su resumen («Precio del bitcoin, 87.412 euros, más 1,8 % en 24 horas, hace 3 minutos»).
