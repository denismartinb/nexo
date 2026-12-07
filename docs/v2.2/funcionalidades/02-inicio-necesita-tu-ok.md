# 02 · Inicio: «Necesita tu OK» accionable

## Qué es
Lo que espera al usuario (OK, elecciones y «Necesito algo») aparece **lo primero** en Inicio, justo bajo el compositor, y se resuelve **en la propia tarjeta** sin entrar en la misión.

## Experiencia
1. **Posición**: después del compositor de Inicio y antes de Novedades. Si no hay nada pendiente, la sección **no existe** (no hay estado vacío).
2. **Cabecera**: punto de 8 px en `--ac` que late (`pulse` 1,6 s), título «Necesita tu OK» 15/600 y a la derecha «2 pendientes» 12 `--mu`. Cuando el usuario resuelve la última, el contador dice «Todo resuelto» durante 4 s y la sección se pliega (altura → 0 en 300 ms, `ease-out`).
3. **Tarjeta** (una por `AttentionItem` abierto, orden de `sortInbox`):
   - Fila superior (enlace a la misión, 12/600 `--acink`): icono 14 px de la misión + título de la misión · a la derecha «hace 12 min ›».
   - Pregunta 15/500, en segunda persona, con importe y condición: «¿Reservo el hotel en Alfama? 4 noches con desayuno y cancelación gratis hasta el 17.»
   - Vista previa opcional: caja `--s` radio 16 con el cuerpo del correo (13/1,5 `--mu`) o la foto (alto 84, radio 14).
   - Botones (alto 44, radio 999): secundario «Ahora no» / «Editar» / «Otra opción» (flex 1) y primario con verbo + importe «Reservar 412 €» / «Enviar» (flex 1,3).
4. **Al pulsar el primario**: el botón muestra un *spinner* de 16 px 300 ms máximo (optimista), los botones se sustituyen por una línea de estado 13/600: «Reservado. Te dejo la confirmación en la misión.» en `--okc`; vibración corta; a los 4 s la tarjeta se pliega. Si el servidor falla: vuelven los botones y toast «No he podido reservar. Vuelve a intentarlo».
5. **Al pulsar el secundario**:
   - «Ahora no» → línea «Vale, lo dejo en pausa.» en `--mu`. La misión pasa el paso a pausa (no lo rechaza).
   - «Editar» (envíos) → abre la misión con el borrador en edición.
   - «Otra opción» → Nexo busca otra y la tarjeta se queda con «Buscando otra opción…» con brillo.
6. **Tipos de tarjeta** (misma caja, cambia el contenido):
   | Tipo | Eyebrow de la fila superior | Botones |
   |---|---|---|
   | OK (`approval`) | misión | «Ahora no» · «{verbo} {importe}» |
   | Elección (`decision`) | misión | las 2 opciones («El B» · «El A»); con más de 2, «Ver opciones ›» abre la misión |
   | Necesito algo (`blocker`) | misión | la acción que desbloquea: «Subir fotos» · «Dar acceso» / «Responder» |
7. **Tocar la tarjeta fuera de los botones** abre la misión con la tarjeta resaltada (borde `--ac` 2 px durante 1,2 s).
8. Las mismas tarjetas están en el hilo de la misión y en el **Borde vivo** (anillo con punto). Resolver en un sitio las resuelve en todos (evento `inbox.updated`).
9. **Notificación push** de un OK: acciones nativas «Ahora no» y el primario (Web Push `actions`, Android). En iOS la notificación abre Inicio con la tarjeta.

## Medidas
Tarjeta: radio 24, padding 16, gap 12, fondo `--gate`, borde 1 px `--gateb`. Separación entre tarjetas 10. La sección deja 22 px por arriba y por abajo como el resto de secciones de Inicio.

## Cómo desarrollarlo
**PR V21-B** (frontend + un endpoint).
- `apps/web/src/home/NeedsYou.tsx` (sección) y `apps/web/src/attention/InboxCard.tsx` (tarjeta reutilizada en misión y borde).
- Datos: `GET /v1/inbox` → `InboxCard[]` (ya ordenado con `sortInbox`) y evento `inbox.updated` por SSE.
- Resolver: `POST /v1/attention/:id/resolve` (existe en v2) con `{ choice: 'primary'|'secondary'|optionId }`; idempotente por `clientId`.
- El backend construye `InboxCard.actions` a partir del `AttentionItem`: el texto del primario sale de `AttentionItem.action.label` (el agente lo redacta, máx. 22 caracteres: verbo + importe).
- `blocker` con `upload`: abre el selector de archivos del sistema directamente desde la tarjeta; sube con URL firmada; al terminar la tarjeta dice «Recibido, sigo».
- `blocker` con `connect`: abre el flujo OAuth del conector en una hoja; al volver, «Conectado, sigo».
- Animación de plegado con `motion` (`AnimatePresence`, `layout`).
- Copy en `copy/es.ts`: `needsYou.title`, `needsYou.count(n)`, `needsYou.allDone`.

## Aceptación
- e2e: aprobar desde Inicio → la misión avanza y la tarjeta desaparece también del hilo y del borde sin recargar.
- e2e: «Ahora no» deja el paso en pausa; volver a la misión muestra «En pausa · Reanudar».
- e2e: blocker de subida → subir 2 fotos → la tarjeta pasa a «Recibido, sigo».
- Visual: `pantallas/Inicio-*.png` (la sección con 2 tarjetas, una con vista previa).
- A11y: la sección es `region` con `aria-labelledby`; la línea de resultado es `role="status"`.

## Referencias
`capturas/pantallas/Inicio-brisa-claro.png` (y las 5 variantes) · `fuente/Main.dc.html` (sección «Necesita tu OK», datos `G`).
