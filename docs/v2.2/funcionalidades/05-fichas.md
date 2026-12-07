# 05 · Fichas (plantillas de misión)

## Qué es
Cuando la misión tiene una forma conocida, el resultado es **una ficha que se rellena sola**. Cada sección es lo que antes era un subagente, sin nombre ni hilo propio: se ve **qué tiene**, no quién lo hace. La conversación queda a un toque.

## Plantillas
| `template` | Ejemplo | Secciones (orden) | Medidor arriba | Acciones finales |
|---|---|---|---|---|
| `trip` | «Organízame un viaje a Lisboa…» | Vuelos · Hotel · Itinerario · Cena · Documentación | Presupuesto «236 € de 900 €» | Al calendario · Compartir |
| `purchase` | «Busca el mejor robot aspirador por menos de 400 €…» | Lo que importa (chips) · Candidatos · Opiniones → al terminar: Recomendación + tabla | — | Comprar (OK) · Vigilar precio |
| `paperwork` | «Ordena las facturas de noviembre…» | Encontradas · Hoja · Para tu gestor | Contador «14 de 22 facturas» | Enviar (OK) |
| `event` | «Organiza la cena de cumpleaños de Laura» | Sitio · Invitados · Invitación · Regalo | Presupuesto | Enviar invitaciones (OK) |
| `report` | «Prepárame un informe de la competencia» | Fuentes · Hallazgos · Borrador | — | Abrir informe · PDF |

El agente elige la plantilla con `set_display({ display:'ficha', template })`. Si no encaja ninguna, usa `plan`.

## Experiencia
1. **Propuesta** (en la conversación, antes de abrir la ficha): «Me encargo. Te lo voy dejando todo en una ficha del viaje; abajo me puedes pedir cambios cuando quieras.» + tarjeta «Ficha del viaje» con las secciones en chips con icono y la línea de límites 12 `--mu` «Presupuesto 900 € · 2 personas · te pido OK antes de pagar» + «Cambiar algo» · «Empezar».
2. **Ficha** (pantalla `/m/:id` en modo ficha):
   - Cabecera: volver (vidrio) · espacio · píldora de vidrio «Conversación» con icono de burbuja.
   - Eyebrow 11/600 mayúsculas: `statusLine()` → «19–23 DIC · 2 PERSONAS · EN MARCHA».
   - Título 26/600 Inter Tight −0,03em.
   - Medidor: barra 6 px radio 6 (`--ink` sobre `--line` 8 %) + «236 € de 900 €» 12 `--mu`. En trámites, contador «14 de 22 facturas».
   - Secciones (tarjetas `Frost` radio 20, padding 12/14, gap 12 entre ellas): icono 16 `--mu` + título 600 + `meta` 12 `--mu` + glifo de estado 16 a la derecha. Cuerpo según `WorkBody`:
     - `skeleton`: dos barras con brillo (80 % y 55 %) + la frase 12 `--mu` «Mirando 12 hoteles en Alfama, máx. 110 €/noche».
     - `options`: filas «TAP · 7:40 · maleta incl.  118 €»; la recomendada en 600 `--ink`, las demás en `--mu`.
     - `text`: 13/1,45 `--mu`.
     - `chips`: criterios editables (tocar alterna; el cambio relanza la búsqueda).
     - `table`: tabla compacta; la fila recomendada con fondo `--okbg`.
   - Las secciones se rellenan **en cuanto hay algo**, aunque no estén cerradas («Sigo vigilando por si baja»).
3. **Necesita tu OK**: la sección que espera **sube arriba** (animación `layout` 300 ms) con fondo `--gate`, borde `--gateb`, eyebrow «NECESITA TU OK» en `--acink` a la derecha, foto o detalle y los botones dentro («Otra opción» · «Reservar 412 €»). El eyebrow de la ficha pasa a «ESPERA TU OK».
4. **Necesito algo** (trámites): misma caja, eyebrow «NECESITO ALGO», texto concreto («Iberdrola y Canal de Isabel II no te las mandan por correo. ¿Me das acceso o me las subes?») y botones con la acción («Subir fotos» con icono · «Dar acceso»).
5. **Conversación**: la píldora abre el hilo (misma ruta con `?v=chat`, transición de hoja que sube). Ahí la ficha aparece como línea plegada «Vuelos e itinerario listos · ver ficha ›» y los cambios que pide el usuario se confirman con un enlace a la sección («Hotel · espera tu OK ›»).
6. **Compositor** en la ficha: «Pide un cambio…». Mantener pulsada una sección la selecciona (borde `--ac` 2 px) y el compositor lleva el chip «Hotel».
7. **Listo**: todas las secciones con ✓; arriba un resumen (filas icono + concepto + importe y una fila «Total 738 € de 900 €» en 600), el artefacto (itinerario) y los botones finales en fila. Eyebrow «LISTO». La ficha queda guardada como artefacto de tipo `report` (se puede abrir desde Misiones).
8. **De misión a rutina** (compra): «Mejor espero. Avísame si el Dreame baja de 300 €» → Nexo crea una rutina y enseña su tarjeta en la conversación (ficha 07).

## Cómo desarrollarlo
**PR V21-D**. Depende de V21-C.
- Backend: `packages/templates/src/{trip,purchase,paperwork,event,report}.ts`, cada uno con `{ id, sections: [{ key, title, icon, order }], facts(mission), meter?, finalActions }`. El principal crea un subagente por sección (`delegate` con `sectionKey`).
- Herramienta de subagente `section_update({ key, state?, meta?, body })` → valida `WorkBody` con zod → actualiza `FichaSection` → evento `section.updated` (throttle 1 s por sección).
- Presupuesto: el orquestador suma los importes de las secciones con `options` recomendadas y reservas confirmadas → `Ficha.budget.spentCents`.
- Firestore: `users/{uid}/missions/{id}/ficha` (documento) y `.../ficha/sections/{key}`.
- Frontend: `apps/web/src/mission/ficha/FichaView.tsx`, `Section.tsx`, `bodies/*.tsx` (un componente por `WorkBody`), orden con `orderSections()`.
- Transición ficha ↔ conversación: misma ruta, `BottomSheet` a pantalla completa para la conversación (permite volver con gesto).
- Persistencia de la ficha final como artefacto `report` (HTML generado desde la ficha con la plantilla de informe de V2-G).

## Aceptación
- Unitarias: `orderSections`, `missionPhase`, `statusLine`.
- e2e: viaje (flujo 03), compra (flujo 05) y trámite (flujo 06) con API simulada, pantalla a pantalla.
- e2e: aprobar dentro de la sección → la sección vuelve a su orden y pasa a ✓.

## Referencias
`capturas/flujos/03-mision-ficha-viaje.png`, `05-mision-ficha-compra.png`, `06-mision-tramite.png` · `fuente/Rec-2-Viaje.dc.html`, `Rec-4-Compra.dc.html`, `Rec-5-Tramite.dc.html`.
