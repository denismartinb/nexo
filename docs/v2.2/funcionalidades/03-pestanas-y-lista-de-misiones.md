# 03 · Pestañas «Inicio · Misiones» y lista de misiones

## Qué es
La navegación inferior pasa de «Inicio · Chats» a **«Inicio · Misiones»**. La pantalla de Chats se convierte en la lista de Misiones, con filtros por estado.

## Por qué
El chat no es un destino: se empieza escribiendo en Inicio y cada misión tiene su conversación. «Misiones» comunica que Nexo **hace** cosas. Evita dos sitios distintos para hablar con el agente.

## Experiencia
1. **Barra de pestañas** de vidrio, centrada, 22 px sobre el área segura inferior: «Inicio» y «Misiones», 110 px cada una, 44 de alto. La activa es una lente (ficha 01). Si hay OK pendientes, «Misiones» lleva un punto de 6 px en `--ac` arriba a la derecha.
2. **Ruta**: `/misiones` (redirige `/chats` → `/misiones` 301 en el router).
3. **Cabecera**: título grande «Misiones» 34/600 y botón redondo de vidrio de búsqueda (44). Al hacer scroll colapsa (ficha 01).
4. **Filtros** (chips de 34 de alto, radio 999, scroll horizontal sin barra): «Todas» · «Esperan tu OK» · «En curso» · «Hechas». El seleccionado: fondo `--ink`, texto `--s`. Cambiar de filtro anima la lista con `layout` (las filas que salen se desvanecen en 150 ms).
5. **Grupos por fecha**: «Hoy», «Esta semana», «Anteriores» (eyebrow 11/600 mayúsculas `--mu`). Dentro, tarjeta `Frost` radio 24 con filas de 64.
6. **Fila**: punto de estado de 10 px a la izquierda + título 15/600 (una línea, elipsis) + última línea 13 `--mu` («El hotel de Alfama espera tu OK») + a la derecha la hora 12 `--mu` y debajo la etiqueta de estado 12:
   | Estado | Punto | Etiqueta |
   |---|---|---|
   | Espera tu OK | relleno `--ac` | «Espera tu OK» 600 `--acink` |
   | En curso | aro 2 px `--ink` | «En curso» 500 `--ink` |
   | Lista para revisar | relleno `--okc` | «Lista» 600 `--okc` |
   | Hecha | relleno `--mu` 40 % | «Hecha» 400 `--mu` |
7. **Papelera** (se mantiene de v2): icono a la derecha de cada fila → confirmación en sitio «¿Borrar esta misión? · Cancelar · Borrar» → la fila sale y aparece toast «Misión eliminada · Deshacer» 5 s. Si tiene trabajo en marcha la confirmación dice «Se parará lo que está haciendo».
8. **Vacíos**: sin misiones, ilustración del semitono pequeño y «Aquí verás lo que le pidas a Nexo» + botón «Pedir algo» que lleva a Inicio con el compositor enfocado. Filtro sin resultados: «Nada en {filtro}».
9. **Búsqueda**: el botón abre un campo de vidrio bajo la cabecera; busca en título y última línea (v2 §2 de FUNCIONALIDADES).

## Cómo desarrollarlo
**PR V21-B** junto con la ficha 02.
- Renombrar `apps/web/src/chats/*` → `apps/web/src/missions/*` y la clave de copy `chats.*` → `missions.*`.
- `GET /v1/chats` sigue igual; añadir `?state=waiting_user|running|done` (filtro en servidor con índice compuesto `uid+state+lastAt`).
- `ChatSummary` gana `state: 'waiting_user'|'running'|'ready'|'done'` (derivado de la misión; se actualiza con `chat.updated`).
- Punto de la pestaña: contador de `inbox` (ficha 02).

## Aceptación
- Visual: `pantallas/Misiones-*.png`.
- e2e: filtro «Esperan tu OK» muestra solo esas; borrar + Deshacer restaura; `/chats` redirige.

## Referencias
`capturas/pantallas/Misiones-*.png` · `fuente/Chats.dc.html` (sigue llamándose así en el prototipo).
