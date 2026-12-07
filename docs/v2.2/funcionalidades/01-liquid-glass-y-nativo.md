# 01 · Liquid Glass y sensación nativa

## Qué es
Un material de vidrio para todo lo que **flota** sobre el contenido (como iOS 26) y un conjunto de comportamientos que hacen que la PWA se sienta como una app nativa.

## Experiencia

### Qué lleva vidrio (y qué no)
| Lleva vidrio `.glass` | Sigue sólido `Frost` |
|---|---|
| Barra de pestañas «Inicio · Misiones» | Tarjetas de contenido (Novedades, rutinas, recordatorios, mosaico) |
| Botones redondos de cabecera (volver, cerrar, compartir, descargar, buscar, más) | Burbujas de conversación |
| Compositores (Inicio, misión, artefactos) | Tarjetas de OK (llevan su color `--gate`) |
| Píldora de plan anclada, píldora «Conversación» y «Ficha» | Celdas de hoja, páginas de PDF |
| Hojas inferiores (compartir, exportar, foto, «Lo que estoy haciendo») | Cualquier cosa dentro de una lista larga |
| Popovers de «Pide a Nexo» y barras de propiedades del lienzo | |

Nunca vidrio sobre vidrio. Máximo 4 superficies de vidrio visibles a la vez.

### Pestaña activa
La pestaña activa ya no es una píldora negra: es una **lente** (`.lens`): tinta al 9 % con brillo interior. Texto 15/600 en `--ink`. La inactiva, 15/500.

### Al tocar
Todo lo que es `.glass` y se puede pulsar se encoge a `scale(.94)` con muelle `cubic-bezier(.34,1.56,.64,1)` 350 ms. Las tarjetas `Frost` pulsables, a `.98`.

### Sensación nativa (obligatorio)
1. **PWA instalable**: `display: standalone`, `theme-color` por tema (el `--g` del tema activo), iconos maskable, pantalla de arranque con el fondo del tema y el logo.
2. **Áreas seguras**: `env(safe-area-inset-*)` en cabeceras, barra de pestañas (bottom = 22 px + inset) y compositores.
3. **Barra de pestañas persistente** entre Inicio y Misiones. Volver a tocar la pestaña activa hace scroll arriba con animación.
4. **Título grande que colapsa**: en Misiones y Perfil el título de 34 px pasa a una cabecera compacta de 17 px con vidrio al bajar 48 px.
5. **Borde de scroll**: bajo las cabeceras ancladas el contenido se difumina (`.edge`: blur 8 px con máscara degradada de 96 px).
6. **Compositor anclado que sube con el teclado** usando `visualViewport` (iOS) y `interactive-widget=resizes-content` (Android).
7. **Hojas inferiores** con arrastre, posiciones intermedias (40 % y 90 %), cierre al bajar más de 30 % o con velocidad > 0,5 px/ms, y fondo que se oscurece al 28 %.
8. **Volver deslizando** desde el borde izquierdo (20 px) en todas las pantallas que no son pestañas. Transición con View Transitions API: la pantalla nueva entra desde la derecha 24 px + opacidad; la anterior se desplaza −30 % y se oscurece.
9. **Tirar para actualizar** en Inicio y Misiones con el glifo de Nexo girando.
10. **Pulsación larga** (500 ms) en filas de misión y tarjetas de rutina → menú contextual de vidrio (Abrir, Pausar, Borrar).
11. **Deslizar fila** en Misiones a la izquierda → botón Borrar rojo (el de la papelera sigue siendo el camino principal).
12. **Vibración**: `navigator.vibrate(8)` al aprobar, al cambiar de pestaña y al completar una misión (solo Android; en iOS no existe, no intentar).
13. **Interfaz optimista**: aprobar, borrar, marcar recordatorio y cambiar interruptores se reflejan al instante y se revierten con toast si el servidor falla.
14. **Esqueletos** en vez de spinners (`.sk` con brillo de 1,6 s).
15. **Sin conexión**: banner de vidrio arriba «Sin conexión · lo que pidas se enviará al volver»; los mensajes quedan en cola local (IndexedDB) y se envían al reconectar.

## Medidas
```css
.glass{position:relative;isolation:isolate;
  background:color-mix(in srgb,var(--s) var(--gb),transparent);
  -webkit-backdrop-filter:blur(18px) saturate(1.8);backdrop-filter:blur(18px) saturate(1.8);
  border:1px solid rgba(255,255,255,var(--ge));
  box-shadow:inset 0 1px 0 rgba(255,255,255,calc(var(--ge) + .12)),
             inset 0 -1px 1px rgba(255,255,255,calc(var(--ge) * .35)),
             0 12px 32px -14px rgba(var(--sh),.38)}
.glass::before{content:'';position:absolute;inset:0;border-radius:inherit;pointer-events:none;z-index:-1;
  background:linear-gradient(155deg,rgba(255,255,255,calc(var(--ge) * .9)) 0%,rgba(255,255,255,0) 40%,
                                    rgba(255,255,255,0) 72%,rgba(255,255,255,calc(var(--ge) * .3)) 100%)}
.lens{background:color-mix(in srgb,var(--ink) 9%,transparent);
  box-shadow:inset 0 1px 0 rgba(255,255,255,calc(var(--ge) * .8)),inset 0 0 0 1px rgba(var(--line),.06)}
@media (prefers-reduced-transparency:reduce){.glass{background:var(--s);backdrop-filter:none}.glass::before{display:none}}
@supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){.glass{background:var(--s)}}
```
Tokens nuevos por modo (en `tokens-v2.css`): claro `--gb: 62%; --ge: .70`; oscuro `--gb: 58%; --ge: .13`.

## Cómo desarrollarlo
**PR V21-A** (solo frontend).
- `packages/ui/src/glass.css` con las clases de arriba; `Glass` (componente polimórfico `as="nav|button|a|div|form"`) y `Lens`.
- Sustituir en `NavPill`, `IconButton` (variante flotante), `Composer`, `BottomSheet`, `Popover` el fondo `Frost` por `Glass`.
- Hojas inferiores: usar **vaul** (MIT) con `snapPoints={[0.4, 0.9]}` y el fondo de `Glass`.
- Transiciones: View Transitions API con `document.startViewTransition` envolviendo el cambio de ruta del router; *fallback* sin animación.
- Gesto de volver: listener de `pointerdown` en los 20 px del borde izquierdo; umbral 35 % del ancho o velocidad > 0,5 px/ms → `history.back()`.
- PWA: `vite-plugin-pwa` con `registerType: 'autoUpdate'`, caché de la *shell* y de fuentes; cola de envío en IndexedDB (`idb-keyval`).
- Lint: regla que falle si aparece `backdrop-filter` fuera de `glass.css`.
- Storybook: historia «Glass sobre contenido» con los 6 temas y un fondo con mucho contraste (la tarjeta de BTC + el semitono).

## Aceptación
- Las comparaciones visuales de `pantallas/*` pasan con el vidrio (tolerancia de `ACEPTACION.md` §1; el desenfoque puede variar ±2 % de píxeles).
- Con «Reducir transparencia» del sistema, todas las superficies son sólidas (prueba e2e con `emulateMedia({ reducedTransparency: 'reduce' })` o, si el navegador no lo soporta, con la clase forzada).
- Lighthouse PWA instalable; INP < 200 ms en Inicio en un Moto G (perfil de CPU ×4).
- Gestos: e2e que borra una misión deslizando y vuelve atrás deslizando desde el borde.

## Referencias
`capturas/flujos/12-liquid-glass.png` · `fuente/Liquid-Glass.dc.html` · cualquier pantalla de `capturas/pantallas/`.
