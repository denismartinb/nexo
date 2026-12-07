# 04 · Misión sin subagentes: los 4 niveles

## Qué es
Por dentro, Nexo sigue repartiendo el trabajo en subagentes en paralelo (FUNCIONALIDADES v2 §1). **Por fuera, el usuario solo habla con uno** y ve lo justo según lo que pida. La pantalla de Subagentes y el hilo de cada subagente **desaparecen** (ficha 14).

| Nivel | Cuándo | Qué ve el usuario |
|---|---|---|
| **1 · Respuesta** (`answer`) | Se resuelve en una respuesta (≤ 1 paso, ≤ 8 s) | La respuesta y su tarjeta con acciones. Nada más. |
| **2 · Línea viva** (`line`) | Unos segundos o pocos pasos (≤ 4 pasos, ≤ 60 s) | Una línea que brilla mientras trabaja y se pliega en un resumen. Tocarla enseña los pasos. |
| **3 · Ficha** (`ficha`) | La misión tiene forma conocida (viaje, compra, trámite, evento, informe) | Una ficha cuyas secciones se rellenan solas. Ficha 05. |
| **4 · Plan** (`plan`) | Trabajo abierto y largo | Un plan de pasos que propone, tacha y ancla arriba. |

La regla está en `chooseDisplay()` (`contracts/v21.ts`). Se puede **subir** de nivel durante la misión (línea → plan si se complica), nunca bajar.

## Experiencia

### Nivel 1 · Respuesta
- Burbuja del usuario a la derecha (`--ink`, radio 20 20 6 20).
- Respuesta de Nexo en texto 15/1,55 y, si aplica, **una tarjeta de salida** de la galería (ficha 13): tiempo, lugar con mapa, evento, número…
- Acciones de la tarjeta como botones secundarios («Cómo llegar», «Llamar»).
- Sin plan, sin línea, sin «trabajando».

### Nivel 2 · Línea viva
1. Al enviar, aparece bajo la burbuja una línea: glifo de trabajo (aro discontinuo de 16 px girando 6 s) + frase 13/500 con **brillo** que recorre el texto (degradado `--mu → --ink → --mu`, 2,2 s en bucle): «Leyendo 48 correos de hoy…».
2. La frase cambia cuando cambia el paso (fundido de 150 ms). Nunca hay más de una línea viva por misión.
3. Al terminar, se pliega en **una línea gris**: glifo ✓ verde de 16 + «Revisé 48 correos · 22 s» + chevron › a la derecha. Debajo aparece el resultado y, si procede, **sugerencias** en chips («Firmar la autorización», «Responder a Laura») que, al tocarlas, envían ese texto como mensaje.
4. **Tocar la línea plegada** la despliega en sitio dentro de una tarjeta `Frost` radio 20: cabecera con el resumen en 600 y chevron hacia arriba, y debajo los pasos (glifo ✓ + título 14/500 + subtítulo 12 `--mu`: «48 correos, 6 hilos nuevos»). Tocar de nuevo la pliega.

### Nivel 4 · Plan
1. **Propuesta**: Nexo dice «Es un trabajo de un par de horas. Te propongo este plan:» y enseña la tarjeta de plan en estado `proposed`: título «Plan propuesto», barra de progreso a 0, «0 de 6», y los pasos con glifo vacío, título 14/500 y subtítulo 12 cuando aporta («Tú eliges uno», «Te pido OK antes»). Debajo: «Cambiar el plan» (secundario) · «Empezar» (primario).
   - «Cambiar el plan» enfoca el compositor con el chip «Plan» de contexto; lo que escriba el usuario rehace el plan.
   - Si el usuario escribe otra cosa sin pulsar, Nexo lo interpreta como cambio del plan.
   - Misiones de menos de 15 min estimados empiezan sin pedir «Empezar» (el plan sale ya en marcha).
2. **En marcha**: la misma tarjeta se **actualiza en sitio** (no se añaden tarjetas nuevas al hilo):
   - Cabecera «Plan» + barra 4 px (`--ink` sobre `--line` 8 %) + «2 de 6».
   - Cada paso con su glifo de estado:
     | Estado | Glifo 16 px | Subtítulo |
     |---|---|---|
     | `todo` | aro 2 px `--line` 25 % | `--mu` |
     | `working` | aro discontinuo `--mu`, gira 6 s | lo que está haciendo, `--ink` |
     | `waiting_user` | aro `--ac` relleno `--acbg` | «Espera tu OK · 412 €» 600 `--acink` |
     | `done` | círculo `--okc` con ✓ | lo encontrado, `--mu` |
     | `skipped` | aro `--line` 25 % tachado | «Saltado» |
     | `failed` | círculo `--bad` con ! | «No he podido: {motivo}» |
   - **Tocar un paso lo despliega**: caja `--i` radio 14 con lo encontrado (tabla de opciones, texto o miniatura) y tres acciones en chips de 32: «Cambiar» (enfoca el compositor con el chip «Paso: Buscar vuelos»), «Saltar» y «Parar» (en `--bad`). Solo un paso abierto a la vez.
3. **Ancla**: cuando la tarjeta de plan sale por arriba al hacer scroll, aparece una **píldora de vidrio** bajo la cabecera: glifo del estado más urgente + «Plan · 3 de 6» + «· 1 espera tu OK» + chevron. Tocarla hace scroll hasta la tarjeta y la resalta.
4. **Preguntas** durante el plan: llegan como mensaje con su tarjeta (elección con miniaturas A/B, OK, Necesito algo). El paso correspondiente pasa a `waiting_user`.
5. **Al terminar**: la tarjeta de plan se pliega en una línea («5 de 6 pasos · 1 h 50 min ›») y debajo quedan el resultado (artefacto, vista previa) y el OK final si hace falta («¿La publico en estudio.nexo.app?»).
6. **Fuera de la misión**: la pregunta sale en Inicio (ficha 02) y la misión es un anillo en el borde (ficha 06).

### Cabecera de la misión
Botón volver (vidrio 44) · título 17/600 con elipsis + subtítulo 12 `--mu` con punto que late si trabaja: «Nexo · trabajando» / «Nexo · espera tu OK» / «Nexo · terminado» · a la derecha, si la misión es de ficha, píldora de vidrio «Ficha» con icono de documento; si es de plan, menú «⋯» (Parar todo, Renombrar, Borrar).

### Compositor
De vidrio, anclado abajo: «+» (adjuntar), campo «Escribe a Nexo…», micrófono, enviar. Si hay contexto seleccionado (un paso, una sección, una parte de un artefacto) aparece un **chip de contexto** encima: icono de cursor sobre `--acbg` + «Paso: Buscar vuelos» + ✕. Debajo, 12 `--mu`: «Pídele cambios cuando quieras».

### Escribir a mitad de misión
Lo que el usuario escribe va al principal, que decide: responder, cambiar un paso o sección (`instruct_subagent`), añadir un paso o parar. La respuesta es una frase que dice qué ha cambiado: «Hecho: he cambiado la búsqueda. Casa Alfama tiene terraza y sigue dentro del presupuesto.» y, si afecta a la ficha, un enlace de sección («Hotel · espera tu OK ›»).

## Cómo desarrollarlo
**PR V21-C** (backend + frontend). Depende de V2-E (subagentes en el runner).

### Backend
1. Herramientas nuevas del principal (Claude Agent SDK, `tools` del agente principal):
   - `set_display({ display, template?, reason })` — fija el nivel. El orquestador valida con `chooseDisplay()` y `canTransition()`; si no cuadra, corrige y lo registra.
   - `plan_set({ status, steps: [{ id?, title, sub?, order }] })` — crea o rehace el plan (solo nivel `plan`).
   - `line_update({ phrase?, summary?, done? })` — nivel `line`.
   - `suggest({ items: [{ label, prompt }] })` — chips tras el resultado (máx. 3).
   - `wait_until(...)` y `milestone(...)` — para misiones largas; definidas en la ficha 15.
   - `ask_user({ kind: 'approval'|'decision'|'blocker', title, action?, options?, unblock?: 'upload'|'connect'|'answer', stepId?, sectionId? })` — sustituye al escalado implícito; crea el `AttentionItem` y lo enlaza al paso o sección.
2. Mapeo automático subagente → paso: al llamar `delegate`, cada tarea crea un `PlanStepV21` (`stepFromSubagent`). El `phrase` del subagente es el `sub` del paso. **El nombre del subagente no se usa nunca en la interfaz.**
3. Detalle de paso: cada subagente publica `detail` (un `WorkBody`) con lo encontrado hasta ahora mediante la herramienta interna `report_progress({ phrase, detail })` (throttle 1 s).
4. Acciones de paso: `POST /v1/missions/:id/steps/:stepId/{skip|stop}` y «Cambiar» = mensaje normal con `context: { stepId }`.
5. Duración y resumen de la línea: el orquestador mide desde el primer `line_update` hasta `done`.
6. Eventos: `mission.display`, `plan.updated` (plan completo, ≤ 30 pasos), `line.updated`. Se sigue emitiendo `subagent.updated` para Gasto y depuración, pero la web no lo pinta.
7. Prompt del principal (sustituye a FUNCIONALIDADES v2 §1.2):
   > Eres Nexo. Hablas con el usuario en un único hilo y **nunca mencionas agentes, subagentes ni herramientas**. Antes de trabajar, decide el nivel con `set_display`. Para trabajos largos, propone un plan con `plan_set` (verbo + objeto, máx. 8 pasos, el último siempre el que pide OK si hay pago, envío o publicación). Escribe poco: una frase al empezar, una cuando llega algo importante, una al terminar. Lo que necesites del usuario, pídelo con `ask_user` en segunda persona, con importe y condiciones. Tras un resultado, ofrece como mucho 3 siguientes pasos con `suggest`. Si dependes de terceros o de fechas, no simules trabajo: usa `wait_until` y registra hitos con `milestone` (ficha 15).

### Frontend
- `apps/web/src/mission/MissionScreen.tsx` elige por `display`: `AnswerView`, `LiveLine`, `FichaView` (ficha 05) o `PlanCard` + `PinnedPlanPill`.
- `PlanCard` y `LiveLine` se renderizan **dentro** del hilo en la posición de su `MainThreadItem` y se actualizan por id (no se duplican).
- `PinnedPlanPill`: `IntersectionObserver` sobre la tarjeta.
- Brillo del texto: `background-clip:text` con degradado animado; con `prefers-reduced-motion` se queda fijo en `--mu`.
- Rutas que desaparecen: `/m/:id/subagentes` y `/m/:id/subagentes/:sid` redirigen a `/m/:id`.

## Aceptación
- Unitarias: `chooseDisplay`, `canTransition`, `formatDuration`, `collapsedLine`, `planProgress`, `stepFromSubagent` (tabla de casos).
- e2e (API simulada): las 5 misiones de `capturas/flujos/02…06` reproducen sus pantallas en orden.
- e2e: ninguna cadena de la interfaz contiene «agente», «subagente» ni nombres de herramientas (lint de copy + búsqueda en el DOM en las pruebas).
- Visual: `pantallas/Mision-*.png` (plan con «Buscar vuelos» desplegado).

## Referencias
`capturas/flujos/01-mision-regla.png` (la regla), `02-mision-rapido.png` (niveles 1 y 2), `04-mision-plan-web.png` (nivel 4), `pantallas/Mision-*.png` · `fuente/Rec-*.dc.html`, `fuente/Mision.dc.html`.
