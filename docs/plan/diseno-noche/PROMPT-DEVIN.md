# Mensaje para Devin · tema oscuro «Noche»

Copia lo que hay bajo la línea y adjunta este zip.

---

Añade a Nexo el tema oscuro **Noche**. Es el diseño Brisa recoloreado: misma estructura, mismas medidas, mismos componentes. Descomprime el zip en `docs/plan/diseno-noche/` y súbelo en la PR.

Este trabajo es el paquete **F4-N** del plan que ya tienes (`docs/plan/`). Sustituye la respuesta por defecto de la pregunta 11 de `PREGUNTAS-ABIERTAS.md` («solo tema claro»). Hazlo justo después de `F4-A1` (sistema de diseño) y antes de construir más pantallas: así todo componente nace con los dos temas.

**Lee primero:** `NOCHE-SPEC.md`. Después `tokens-noche.css`. La fuente de verdad son `fuente/FocoZDNoche.dc.html` (escritorio 1440×900) y `fuente/FocoZDNocheMovil.dc.html` (móvil 390×844): se leen como HTML, con los valores exactos en los atributos `style`. El script del final es comportamiento de prototipo y no se porta.

## Qué tienes que entregar

**1. Tokens.** Añade `tokens-noche.css` junto a `tokens.css`. Redefine solo color bajo `:root[data-theme="dark"]`. Resuelve los nueve tokens marcados `REVISAR` comprobando cada uso en la fuente y borra la marca. Si un componente necesita en oscuro un valor distinto para dos usos del mismo token claro, divide el token en `tokens.css` (dos nombres, mismo valor en claro) en lugar de escribir una excepción en el componente.

**2. Cero colores fuera de los tokens.** Ningún componente puede contener un color literal. Añade una regla de lint que falle ante hex, `rgb()` o `rgba()` fuera de los dos archivos de tokens. Esto incluye el canvas.

**3. La Z y el orbe.** `ParticleZ.tsx` no puede tener colores escritos. Lee `--nx-ink` (partículas) y `--nx-orb-halo-default-rgb` (halo) con `getComputedStyle`, y vuelve a leerlos cuando cambie `data-theme` (un `MutationObserver` sobre `documentElement`). El cambio de tema no reinicia la animación ni recoloca las partículas.

**4. Semitono, linterna y degradados.** Valores exactos en la sección 2 de la spec, como tokens.

**5. Selección de tema.**
- Tres opciones: `Sistema` (por defecto), `Claro`, `Oscuro`. Con `Sistema` se sigue `prefers-color-scheme` y se reacciona a su cambio en vivo.
- La elección se guarda en los ajustes del usuario (`PATCH /v1/me/settings`, campo `theme`) y en `localStorage` para el arranque.
- **Sin parpadeo:** un script en línea en el `<head>` de `index.html`, antes de cualquier CSS, fija `data-theme` en `<html>` a partir de `localStorage` o del sistema. Ajusta la política de seguridad de contenido con un hash para ese script.
- Actualiza `<meta name="color-scheme">` y `<meta name="theme-color">` (`#FAF7F2` claro, `#161A20` oscuro) al cambiar.
- El control vive en Ajustes (F4-E1). Mientras no exista, un botón en la cabecera con el estilo de `Nueva tarea`, que se retira al llegar Ajustes.
- Transición al cambiar: 200 ms en `background-color`, `color` y `border-color`. Ninguna con `prefers-reduced-motion`.

**6. El saludo.** `Hola, {nombre} ¿Qué necesitas?` como `<h1>`, con el estilo de la sección 2 de la spec, en los dos temas. `{nombre}` es el nombre de pila del perfil; sin nombre, `Hola. ¿Qué necesitas?`. Comportamiento con nombres largos: sección 3 de la spec.

**7. Contenido generado.** Webs en vista previa, el cartel del lienzo, documentos y capturas del navegador no cambian de tema. Envuélvelos en un contenedor con `color-scheme: light` y fondo propio para que no hereden nada.

**8. Lo demás que toca el tema:** estados de foco, esqueleto de carga (`shimmer` con los colores oscuros), barras de desplazamiento, selección de texto, `autofill` de los campos, iconos de la PWA y pantalla de arranque, plantillas de correo de notificación (solo si ya existen).

## No hagas

- No copies los defectos de la fuente listados en la sección 3 de la spec. En particular, `#232934-space:nowrap` es `white-space: nowrap`.
- No uses `filter: invert()` ni generes colores con fórmulas: todos los valores salen del mapa.
- No cambies medidas, tipografías, radios ni animaciones.
- No añadas un tercer tema ni variantes de acento.

## Pruebas y evidencia en la PR

- Storybook con conmutador de tema; cada historia existente se ve en ambos.
- Las pruebas visuales de Playwright se ejecutan dos veces, una por tema, a 1440×900 y 390×844.
- Prueba numérica con `getComputedStyle` de las comprobaciones de la sección 6 de la spec.
- Prueba de que ninguna caja cambia de posición ni tamaño entre temas (comparar `getBoundingClientRect` de los elementos clave en claro y en oscuro).
- Prueba de arranque: con tema oscuro guardado, el primer fotograma ya es oscuro (captura en `DOMContentLoaded`).
- axe en tema oscuro sin violaciones de contraste.
- Capturas de Inicio, Chat con una misión, Chat con lienzo abierto y móvil, en ambos temas.

## Preguntas para el titular (usa el valor por defecto y sigue)

| # | Pregunta | Por defecto |
|---|---|---|
| 1 | El saludo nuevo solo está dibujado en Noche. ¿Se aplica también al tema claro? | Sí, a los dos |
| 2 | ¿Tema inicial para usuarios nuevos? | Sistema |
| 3 | La sombra de las superficies es clara en el diseño (resplandor). ¿Se mantiene? | Sí, como en la fuente; se adjunta captura |
| 4 | ¿Exportaciones PNG de los dos artboards de Noche para comparar por imagen? | Sin ellas, solo comprobación numérica |

**Definición de hecho:** con el tema oscuro activo, Inicio, Chat y lienzo coinciden con los artboards de Noche en las comprobaciones de la spec; alternar el tema no mueve ningún elemento, no reinicia la Z y no produce parpadeo al cargar.
