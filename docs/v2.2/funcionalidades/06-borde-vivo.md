# 06 · Borde vivo

## Qué es
Una pestaña **negra** que sale del borde derecho de la pantalla, con curvas cóncavas que la funden con el borde, para lo que Nexo hace en segundo plano. Es la versión lateral de una Live Activity, dentro de la app.

## Experiencia
Solo aparece en **Inicio y Misiones** (nunca dentro de una misión ni de un artefacto) y **solo si hay algo que contar**. Como mucho una cosa a la vez (`edgeNow()`).

### A · Misiones en curso (anillos)
1. Pestaña de 66–68 px de ancho, pegada al borde derecho, a 226 px del borde superior (bajo el compositor de Inicio). Padding vertical 16, gap 14.
2. Un **anillo por misión en curso** (máx. 3, las más recientes): 46 px, trazo 5, pista `#2A2B2E`, progreso con extremo redondeado, empieza arriba (rotación −90°). Icono de 17 px en el centro (el de la plantilla o el de la misión). Debajo, etiqueta 12/600 blanca al 85 %: «3/5», «40%», «14/22».
3. Color del progreso: blanco `#E6EAF0` si trabaja; **acento del modo oscuro de la paleta** (Brisa `#FF6A3D`, Grafito `#9AA8C2`, Musgo `#9CC45C`) si espera OK, con un punto de 12 px que late arriba a la derecha (borde 2 px negro). Verde `#4ADE80` al terminar (2 s y desaparece).
4. **Tocar un anillo** abre una **burbuja negra** a su izquierda (ancho 236, radio 20, padding 14, flecha de 10 px apuntando al anillo; entra con escala .7 → 1 y desplazamiento 18 px, muelle 450 ms):
   - Título de la misión 600 + «3 de 5» 12 `rgba(255,255,255,.55)`.
   - Barra 6 px con el progreso en el color del anillo.
   - Frase de estado 12 blanca al 70 %.
   - Si espera OK: separador y la pregunta 13/1,4 + botones «Ahora no» (borde blanco 25 %) · «Reservar» (fondo blanco, texto negro), 38 de alto.
   - Si no: «Abrir la misión ›» 13/600.
   - Tocar fuera o el mismo anillo la cierra.
5. **Deslizar la pestaña hacia el borde** la esconde hasta que cambie algo (queda un asa de 4×40 px negra pegada al borde; tocarla la vuelve a sacar).

### B · Aviso de rutina (flash)
1. Cuando una rutina produce un resultado que **no** merece notificación pero es nuevo, asoma por el borde a 300 px del borde superior: la pestaña crece de 0 a 214 px de ancho (muelle 500 ms), muestra «87.412 €» 15/600 + «↑ 1,8 %» 12/600 en verde (o `#F97066` si baja) + insignia de 32 px «BTC», y a los 4 s vuelve a 0.
2. Tocarlo abre la rutina en Novedades (scroll y resalte de la tarjeta).
3. Si hay anillos visibles, el flash los sustituye esos 5 s y luego vuelven.

### C · Modo de avisos
1. Se abre manteniendo pulsado el avatar de Inicio o deslizando desde el borde derecho hacia dentro (gesto de 40 px).
2. Pestaña de 188 px con 3 filas radio (48 de alto, 14/600 mayúsculas con espaciado .06em): «Todo» (campana), «Solo OK» (!), «Silencio» (luna). Círculo de 30 px a la izquierda: el elegido relleno con su color (blanco, acento oscuro, `#A78BFA`) y texto blanco; los otros con `#26272A` y texto al 45 %.
3. Debajo, una línea 12 blanca al 60 % que explica el elegido: «Te aviso de todo: resultados, avances y OK.» / «Solo te aviso cuando necesito tu OK.» / «No te molesto. Lo verás al abrir Nexo.»
4. Se cierra al elegir (tras 600 ms) o tocando fuera. El cambio se guarda en `prefs.notifications` y afecta a Web Push.

### Reglas visuales
- **Misiones largas** (ficha 15): lo que espera a terceros o duerme no ocupa el borde; si solo hay misiones que te esperan, la pestaña se reduce a un punto (`EdgeItem` `dot`, 30×64). Los anillos solo para trabajo real.
- Siempre negro `#0B0B0C`, en los 3 colores y en claro u oscuro (parece parte del teléfono).
- Curvas: dos esquinas cóncavas de 26 px arriba y abajo, pegadas al borde (CSS de abajo).
- Z-index por encima del contenido y por debajo de hojas y diálogos.
- Accesible: la pestaña es una `region` «Actividad de Nexo»; cada anillo es un `button` con `aria-label` «Viaje a Lisboa, 3 de 5, necesita tu OK»; la burbuja es `dialog`. Con lector de pantalla, el flash se anuncia con `aria-live="polite"`.
- `prefers-reduced-motion`: sin muelle ni pulso; aparece y desaparece con fundido.

## Medidas
```css
.edge-tab{position:fixed;right:0;background:#0B0B0C;color:#fff;border-radius:26px 0 0 26px;z-index:40}
.edge-tab::before,.edge-tab::after{content:'';position:absolute;right:0;width:26px;height:26px;pointer-events:none}
.edge-tab::before{top:-26px;background:radial-gradient(circle at 0 0,transparent 25.5px,#0B0B0C 26px)}
.edge-tab::after{bottom:-26px;background:radial-gradient(circle at 0 100%,transparent 25.5px,#0B0B0C 26px)}
```
Anillo: `circle r=19`, `stroke-dasharray: (2π·19·pct/100) 120`.

## Cómo desarrollarlo
**PR V21-E** (frontend; reutiliza eventos existentes).
- `apps/web/src/edge/EdgeTab.tsx`, `Rings.tsx`, `Bubble.tsx`, `Flash.tsx`, `ModePicker.tsx`. Montado en el *layout* de las pestañas (no en misión ni visor).
- Estado: `useEdge()` combina `missions` en curso (de `chat.updated`/`plan.updated`) e `inbox.updated` y llama a `edgeNow()`.
- Flash: evento nuevo `edge.flash` que emite el planificador de rutinas cuando `shouldNotify` es falso pero el valor cambió (se puede desactivar por rutina).
- Animaciones con `motion` (`spring: { stiffness: 420, damping: 32 }`).
- Fuera de la app (opcional, fase nativa): **Live Activity** en iOS y notificación *ongoing* en Android requieren envoltorio nativo (Capacitor + plugin de Live Activities / `ForegroundService`). No forma parte de este PR; dejar el contrato `EdgeItem` listo para reutilizarlo.

## Aceptación
- Unitarias: `edgeNow` (ruta de misión → null; flash > anillos; máx. 3 anillos; solo esperas → null; solo bloqueos → `dot`).
- e2e: con una misión esperando OK, aprobar desde la burbuja del borde → desaparece el punto y la tarjeta de Inicio.
- e2e: cambiar a «Silencio» → `prefs.notifications = 'none'` y no llegan push simulados.
- Visual: `flujos/13-borde-vivo.png` (los 3 estados).

## Referencias
`capturas/flujos/13-borde-vivo.png` · `fuente/Borde-vivo.dc.html` · aparece también en `flujos/04-mision-plan-web.png` (pantalla «Si te vas»).
