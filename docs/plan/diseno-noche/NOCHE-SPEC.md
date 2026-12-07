# Nexo · Noche — especificación del tema oscuro

**Noche es Brisa recoloreado.** Comparando token a token `FocoZ3Brisa*.dc.html` (claro) con `fuente/FocoZDNoche*.dc.html` (oscuro), la estructura, las medidas, la tipografía, los radios, las animaciones y el movimiento de la Z son idénticos. Cambian: los colores (213 sustituciones en escritorio, 136 en móvil), el fondo de semitono, la linterna del héroe, el halo del orbe y el saludo. No hay pantallas ni componentes nuevos.

Fuentes de verdad, por orden: `fuente/FocoZDNoche.dc.html` (escritorio 1440×900), `fuente/FocoZDNocheMovil.dc.html` (móvil 390×844), este documento, `tokens-noche.css`.

## 1. Mapa de color (claro → oscuro)

| Papel | Brisa | Noche |
|---|---|---|
| Fondo de la app | `#FAF7F2` | `#161A20` |
| Superficie (tarjetas, compositor, `.frost`, burbujas claras) | `#FFFFFF` | `#232934` |
| Base del semitono (héroe, cabecera) | `#EAE5DD` | `#1C2129` |
| Bloques internos, barra de URL, fondo del lienzo | `#F6F2EA` | `#161A20` |
| Fondos sutiles | `#F3EEE5`, `#F4F1E9`, `#EFE8DC`, `#EDF1F4` | `#1C2129` |
| Hoja móvil | `#FBF8F3` | `#161A20` |
| Punto de rejilla del lienzo | `#DDD3C2` | `#2E3541` |
| Tinta principal | `#141414`, `#141A24` | `#E6EAF0` |
| Tinta sobre superficies invertidas | `#FFFFFF` | `#232934` |
| Tinta suave de la ficha invertida | `#FFFFFE` | `#161A20` |
| Texto apagado | `#5E5A52` | `#98A2B0` |
| Gris azulado | `#4A5768` | `#A3AEBD` |
| Enlace al pasar | `#3F4C5C` | `#B3BDCA` |
| Acento (naranja) | `#FF4A1C` | `#FF6A3D` |
| Acento con alfa | `rgba(255,74,28,a)` | `rgba(255,106,61,a)` |
| Azul | `#2F5BFF` | `#7C97FF` |
| Verde de éxito | `#15803D` | `#4ADE80` |
| Ámbar | `#C26A00`, `#9A5300` | `#F2A54A` |
| Fondo de aviso | `#FFE2D8`, `#FFF0EA` | `#3A2420` |
| Texto de aviso | `#8A2A0E`, `#FFC2AE` | `#FFB49A` |
| Naranja muy claro | `#FFE3D6` | `#FFE9DF` |
| Líneas y velos de tinta | `rgba(20,20,20,a)`, `rgba(20,26,36,a)` | `rgba(230,234,240,a)`, misma alfa |
| Velos de superficie | `rgba(255,255,255,a)` | `rgba(35,41,52,a)`, misma alfa |
| Sombra profunda | `rgba(60,50,40,.35)` | `rgba(0,0,0,.5)` |

**La regla de inversión.** En Brisa los elementos «invertidos» son tinta oscura con texto blanco (botón `Pedir`, burbuja del usuario, ficha «Necesita tu OK», primera tarjeta de tema). En Noche pasan a ser claros `#E6EAF0` con texto `#232934`. Es decir: `--nx-ink` y `--nx-ink-inverse` se intercambian de luminosidad y los componentes no cambian.

**Blanco con dos destinos.** `#FFFFFF` pasa a `#232934` en 38 de 39 usos de escritorio. La excepción es el `color` de la cabecera del chat, que pasa a `#E6EAF0` (texto claro sobre semitono oscuro). Por eso `tokens-noche.css` marca con `REVISAR` los nueve tokens que parten de un blanco: confirma cada uno en la fuente.

## 2. Cambios que no son de color

| Qué | Brisa | Noche |
|---|---|---|
| Semitono, velo radial | `circle at 50% 45%` (móvil `40%`), `rgba(255,255,255,0)` → `rgba(110,90,70,.30) 78%` | `circle at 50% 42%` (ambos), `rgba(255,255,255,.045)` → `rgba(0,0,0,.38) 82%` |
| Semitono, punto | `rgba(20,20,20,.22)` | `rgba(230,234,240,.10)` (mismo tamaño `1.3px / 1.7px`, trama `7px 7px`) |
| Linterna del héroe | `radial-gradient(circle, rgba(255,250,225,.75), rgba(255,240,180,0) 62%)` | `radial-gradient(circle, rgba(255,106,61,.16), rgba(255,106,61,0) 62%)`, con `mix-blend-mode: soft-light` |
| Halo por defecto del orbe | `194,106,0` | `255,106,61` |
| Color por defecto de las partículas | `#141414` | `#E6EAF0` |
| Degradado de la primera rutina | `linear-gradient(160deg, #2A2622 0%, #141414 60%, #3A1A10 100%)`, texto blanco | `linear-gradient(160deg, #E6EAF0 0%, #E6EAF0 55%, #FFB49A 100%)`, texto `#232934` |
| `<meta name="color-scheme">` | no existe | `dark` |
| Saludo del héroe, escritorio | `<p>` 17px / 1.35 / 500: `{saludo}. Pide una web, una gestión, un diseño o un dato. Del resto se encarga tu equipo.` | `<h1>` Inter Tight 30px / 1.1 / 600, `letter-spacing:-.03em`, `white-space:nowrap`: `Hola, {nombre} ¿Qué necesitas?` |
| Saludo, móvil | `<h1>` 24px: `{saludo}. ¿Qué te resuelvo?` | mismo `<h1>` con `white-space:nowrap`: `Hola, {nombre} ¿Qué necesitas?` |

El saludo nuevo aparece solo en los artboards de Noche. **Por defecto se aplica a los dos temas**, porque es la versión más reciente del diseño (ver pregunta 1 del prompt).

## 3. Defectos de la fuente que no debes copiar

1. **`#232934-space:nowrap`** (1 vez en escritorio, 4 en móvil). Es `white-space:nowrap` roto por un reemplazo global de «white». Impleméntalo como `white-space: nowrap`. Afecta a la palabra gigante del héroe y, en móvil, a un chip y a dos textos con elipsis.
2. **La palabra del héroe** declara `color: rgba(35,41,52,.88)` sobre un semitono `#1C2129`: sería invisible. Como en Brisa, las letras las pinta `.wordL`, que en Noche es `#E6EAF0`. Usa ese valor.
3. **Saludo con `nowrap`.** En escritorio su contenedor tiene `max-width:330px` y el texto a 30px lo supera. Con nombres largos se desborda. Implementa: `nowrap` hasta el ancho disponible del héroe menos las fichas; si no cabe, permite el salto de línea antes de `¿Qué necesitas?`. Solo el nombre de pila, máximo 20 caracteres, con elipsis.
4. **Sombra de `.frost`.** Pasa a `0 18px 40px -30px rgba(230,234,240,.35)`: una sombra clara, que en fondo oscuro se ve como resplandor. Respétala tal cual está en la fuente y adjunta captura; si el titular la prefiere negra, es un cambio de un token.

## 4. Contraste (calculado, WCAG)

| Par | Ratio |
|---|---|
| Tinta `#E6EAF0` sobre fondo `#161A20` | 14,46 |
| Tinta sobre superficie `#232934` | 12,09 |
| Tinta sobre semitono `#1C2129` | 13,39 |
| Apagado `#98A2B0` sobre fondo / superficie / semitono | 6,76 / 5,65 / 6,26 |
| Acento `#FF6A3D` sobre fondo / superficie | 6,14 / 5,13 |
| Texto `#232934` sobre botón claro `#E6EAF0` | 12,09 |
| Texto `#232934` sobre acento `#FF6A3D` | 5,13 |
| Verde `#4ADE80` / azul `#7C97FF` / ámbar `#F2A54A` sobre superficie | 8,38 / 5,37 / 7,13 |
| Aviso `#FFB49A` sobre `#3A2420` | 8,43 |

Todos los pares de texto superan AA (4,5:1). Los velos con alfa (`rgba(230,234,240,.45)` y menores) usados como texto no llegan: úsalos solo en bordes y decoración, o sube a `#98A2B0` cuando lleven texto.

## 5. Lo que no cambia de tema

- **El contenido generado por el agente:** vistas previas de webs, el cartel del lienzo, documentos y capturas del navegador se muestran con sus propios colores. El marco que los rodea (barra de URL, panel) sí sigue el tema.
- Medidas, tipografías, radios, duraciones, curvas, coreografías y el modelo de movimiento de la Z.

## 6. Comprobaciones

- [ ] Fondo de la app `#161A20`; superficie `#232934`; tinta `#E6EAF0`; acento `#FF6A3D`.
- [ ] `.halftone` computa exactamente el `background-image` de la sección 2 y `background-size: 100% 100%, 7px 7px`.
- [ ] Botón `Pedir`: fondo `#E6EAF0`, texto `#232934`.
- [ ] Cabecera del chat: texto `#E6EAF0`.
- [ ] Las partículas de la Z se pintan en `#E6EAF0` y el halo en `rgb(255,106,61)`; cambian sin recargar al alternar el tema.
- [ ] Ninguna caja cambia de posición ni de tamaño entre temas (± 0 px), salvo el saludo.
- [ ] Ningún valor de color claro de Brisa (`#FAF7F2`, `#FFFFFF`, `#141414`) aparece computado en tema oscuro fuera del contenido generado.
