# 15 · Misiones largas (horas o días)

## Qué es
La forma en que Nexo lleva una misión que dura horas o días (buscar piso, vender algo, una reclamación, esperar respuestas) sin mentir sobre lo que hace, sin molestar y sin quedarse parado. **Casi todo el tiempo de una misión larga no es trabajo: es esperar.** La interfaz lo dice así.

## Experiencia

### 1. Fijar expectativas al proponer (lámina 17 · pantalla 1)
Cuando `isLongMission()` es cierto (más de 30 min estimados o una espera externa prevista), el mensaje que propone el plan:
- Dice la duración con honestidad y su porqué: «Esto lleva **unos días**: depende de que contesten. Mientras espero no gasto nada.» **Nunca** un tiempo inventado («≈ 2 h 15 min»).
- Pasos con expectativa solo donde la hay («Esperar respuestas · Normalmente 1–2 días»).
- Tarjeta «CÓMO TE AVISO» (`fr`, radio 22):
  - Chips de una sola elección: **Por hitos** (por defecto) · Solo si necesito algo · Todo.
  - Línea con luna (14 px, `--mu`, 12 px): «Nunca de 22:00 a 8:00 · lo junto para la mañana». Tocarla abre la hoja para cambiar el tramo.
  - Línea con reloj de arena: «Tope de gasto: 3 € · si llego, paro y te pregunto». Tocarla abre un selector (1 €, 3 €, 5 €, 10 €, sin tope).
- Botones «Cambiar algo» · «Empezar».

### 2. Esperar no es trabajar (pantalla 2)
- Subtítulo de cabecera según `MissionActivity`:
  - `working` → «Nexo · trabajando»;
  - `waiting` → «Nexo · esperando respuestas» (texto de `MissionWait.reason` en corto);
  - `scheduled` → «Nexo · vuelvo a las 13:00»;
  - `blocked` → «Nexo · espera tu OK»;
  - `paused` → «En pausa»;
  - `done` → «Listo».
  En misiones de más de 12 h se antepone el día: «Nexo · día 2 · espera tu OK».
- **Tarjeta de espera**, arriba del plan, mientras haya una `MissionWait` abierta:
  - icono reloj en círculo de 28 px, borde `--line` 25 %, **sin animación**;
  - título 600 «Esperando a 3 anunciantes» y, debajo, «En marcha desde ayer · 19:40» (12 `--mu`);
  - texto 13/1,45: «Siguiente: **respuestas de las agencias**, normalmente hoy. Vuelvo a mirar a las 13:00 o antes si escriben.»
- **Glifos de paso nuevos**:
  - `waiting_external` y `scheduled`: círculo de 18 con reloj de 11 px dentro, `--mu`, sin girar;
  - en `scheduled`, la hora a la derecha en 11/600 `--mu` («13:00»);
  - la rueda discontinua que gira (`working`) solo se usa mientras de verdad se trabaja.
- Pie del plan: «Gastado 0,38 € de 3 € · en pausa mientras espera» (12 `--mu`). El coste se ve **solo aquí y en Gasto**, nunca en Inicio.
- Prohibido en `waiting` y `scheduled`: brillo de la línea viva, esqueletos animados, anillos que giran y porcentajes.

### 3. Avisos con cabeza (pantalla 3)
- **Modo «Por hitos»**: avisa de hitos (`Milestone`), de OK, elecciones y bloqueos, y del final. **No avisa** del progreso normal.
- **Horas de silencio**: lo que cae dentro (`deliverAt`) se agrupa y se entrega al terminar el silencio en **un solo aviso por misión**:
  - título = el hito más importante («Han contestado 2 agencias»);
  - cuerpo = una frase + lo que caduca hoy («Una caduca hoy a las 20:00: necesito tu OK»).
- Las notificaciones de varias misiones se agrupan bajo «Mientras dormías» (`tag` del Web Push por misión, `renotify: false`).
- Excepción: un OK que caduca en menos de 60 min atraviesa el silencio solo si el usuario activó «Avisos urgentes de noche» en Ajustes › Notificaciones (desactivado por defecto).

### 4. «Mientras no estabas» (pantalla 4)
- Al abrir una misión con hitos posteriores a `lastSeenAt` aparece **arriba del todo**, antes que cualquier otra cosa, la tarjeta `since`:
  - tarjeta `fr` radio 22 con filete izquierdo de 4 px en el acento;
  - eyebrow en `--acink`: «MIENTRAS NO ESTABAS · DESDE AYER 23:10»;
  - hasta 4 líneas 13/1,4 con glifo (✓ verde, ⚠ `--bad`, i `--mu`). Lo malo va primero (`buildSince`);
  - botón «Entendido» (36 de alto), o ✕ arriba a la derecha.
- Al cerrarla se guarda `seenAt` y no vuelve a salir hasta que haya hitos nuevos. Si el usuario baja la vista sin cerrarla, también cuenta como vista a los 3 s visibles.
- El mismo resumen se envía en el aviso de la mañana y se lee con VoiceOver como una lista.

### 5. Los OK caducan (pantalla 4)
Todo OK, elección o «Necesito algo» de una misión larga lleva `AttentionExpiry`:
- Cabecera de la tarjeta: eyebrow «NECESITO TU OK» y, a la derecha, «Caduca a las 20:00» (12/600 `--acink`, con reloj).
- Barra de 4 px con el tiempo consumido (acento sobre `--line` 10 %). Se actualiza cada minuto, no cada segundo.
- Texto 12 `--mu`: «Quedan 3 h. Te lo recuerdo una vez a las 18:00. **Si no dices nada, la dejo pasar** y busco otra hora.»
- **La acción por defecto nunca envía, paga ni publica** (`safeDefault`): dejarlo pasar, rechazar, saltar el paso o pausar.
- Un único recordatorio (`defaultRemindAt`): 2 h antes, o a mitad de plazo si quedan menos de 4 h.
- Al caducar, la tarjeta se convierte en una línea plegada «Dejé pasar la visita de las 18:30 · buscaré otra» y se registra un hito.

### 6. Inicio tranquilo (pantalla 5)
- Sección **«Misiones largas»** (debajo de «Necesita tu OK») con una fila por misión de más de 12 h:
  - icono de 36 en `--i`, título 600;
  - estado en una línea: en `--acink` si te espera («Espera tu OK · caduca 20:00»); si no, en `--mu` con reloj («Esperando a Iberia · plazo legal 30 días», «2 interesados · reviso a las 19:00»);
  - a la derecha, la edad (`missionAge`: «día 2», «día 9»).
- **Borde vivo**: lo que espera a terceros o duerme no ocupa el borde. Si solo hay misiones que te esperan, la pestaña se reduce a **un punto** (30×64, punto de 8 px en el acento; `EdgeItem` `dot`). Los anillos que giran quedan solo para trabajo real.
- **Replantear**: si los hechos cambian (nadie ofrece lo pedido, el piso se alquiló, el precio subió más de un 10 %), Nexo no sigue a ciegas: crea una elección con la propuesta concreta («Nadie ofrece más de 380 € y pediste 450 €. ¿Bajo a 420 € o la dejo como está?»).
- **Tope de gasto**: al 80 % aparece una línea informativa; al 100 % la misión se pausa y crea un OK: «Llevo 2,90 € de 3 €. ¿Sigo hasta 5 €?» (`budgetGate`).

### 7. Errores y casos límite
- **Un tercero no contesta en el plazo esperado** (`onTimeout`):
  - primero reescribe una vez («Les he vuelto a escribir»);
  - después prueba una alternativa;
  - si no hay alternativa, pregunta al usuario.
- **Conector caído durante la espera** (correo sin acceso): «Necesito algo» con «Volver a conectar» y la misión en `blocked`.
- **Misión olvidada**: 7 días sin abrirla y sin hitos → elección «¿Sigo con esto?» (Seguir · Pausar · Terminar).
- **Sin conexión del cliente**: al volver, el SSE se reanuda con `Last-Event-ID`. Si se ha perdido demasiado, se pide el estado completo (`GET /v1/missions/:id`) y se recalcula `since`.

## Medidas
| Elemento | Valor |
|---|---|
| Tarjeta de espera | `fr`, radio 22, padding 14/16; icono de 28 |
| Glifo espera/programado | 18 px, borde 2 px `--line` 25 %, reloj de 11 px, sin animación |
| Tarjeta `since` | `fr` radio 22, filete de 4 px en el acento, gap 10, líneas 13/1,4 |
| Caducidad | 12/600 `--acink`; barra de 4 px radio 4 |
| Fila de misión larga | `fr` radio 20, padding 12/14, icono de 36 radio 11 |
| Borde en modo punto | 30×64, punto de 8 px, mismos fillets de 26 |

## Cómo desarrollarlo
**PR V21-L.** Depende de C (niveles), E (borde y avisos) y F1 de nexo-plan (bucle del agente).

**Backend: misiones duraderas** (es lo crítico):
1. **Ningún proceso vivo durante una espera.** El bucle del principal se ejecuta por **turnos**: cada turno arranca, carga el `MissionCheckpoint` de Firestore, ejecuta hasta que el agente llama a `wait_until` o termina, guarda el checkpoint (transacción con `rev` para evitar dobles ejecuciones) y sale. El pod o worker se libera.
2. **Herramienta `wait_until`** para el principal: `{ reason, who?, kind: 'event'|'time', wakeOn: WakeTrigger[], nextCheckAt?, expected?: { text, by? }, onTimeout? }`. Crea `MissionWait`, emite `mission.wait` y `mission.activity`, y termina el turno.
3. **Despertadores**:
   - `time` y `nextCheckAt` → **Cloud Tasks** con `scheduleTime` y nombre de tarea `wake-{missionId}-{waitId}-{rev}`, idempotente.
   - `email` → watch de Gmail (Pub/Sub) filtrado por `threadId` o dominio.
   - `webhook` → `POST /v1/wake/:key` firmado.
   - `attention` → al resolver el `AttentionItem`.
   - `price` → reutiliza el planificador de rutinas.
   - `file` → al completar la subida.
   Todos acaban en `POST /internal/missions/:id/wake` (cola con un único consumidor por misión), que arranca un turno.
4. **Herramienta `milestone({ text, tone })`**: registra el hito y decide el aviso con `shouldPush` + `deliverAt`. Los avisos diferidos se guardan en `digests/{uid}/{fecha}` y una tarea de Cloud Tasks los entrega al fin del silencio.
5. **Compactación del contexto** al cerrar cada turno: si el contexto supera 60 k tokens, el principal genera `context.summary` + `facts` (precios, nombres, decisiones del usuario). El siguiente turno arranca con eso y no con el historial. El hilo visible para el usuario no cambia.
6. **Caducidad**: al crear un `AttentionItem` en una misión larga el servidor **exige** `expiry` (si falta, la pone a 24 h con `let_go`) y programa dos tareas: recordatorio y caducidad. Al caducar aplica `onExpire` (pasado por `safeDefault`), registra un hito y despierta la misión.
7. **Gasto**: el contador de `Usage` se comprueba antes de cada llamada al modelo con `budgetGate`. Con `stop`, pausa y crea el OK de ampliación.
8. **`since`**: `GET /v1/missions/:id` devuelve `since` calculado con `buildSince(milestones, lastSeenAt)`. `POST /v1/missions/:id/seen` actualiza `lastSeenAt`.
9. **Vigilante**: un job diario busca misiones sin turno en 7 días y crea la elección «¿Sigo con esto?».

**Frontend**:
- `apps/web/src/mission/WaitCard.tsx`, `SinceCard.tsx`, `ExpiryBar.tsx` (hook `useMinuteTick`, un tick por minuto compartido), `LongMissionsSection.tsx` (Inicio), `NotifyPrefsCard.tsx` (propuesta de plan).
- Los glifos `waiting_external` y `scheduled` van en `packages/ui/src/WorkGlyph.tsx`.
- Las cadenas de tiempo salen de `missionAge` y `formatDuration`; prohibido calcular estimaciones en el cliente.
- Service worker: agrupar por `tag = mission:{id}`; el aviso de la mañana usa `actions` con las acciones del OK (Confirmar / Otra hora) cuando el navegador lo permite.

**Prompt del principal** (añadir a la ficha 04):
> En misiones que dependen de terceros o de fechas, no simules trabajo: llama a `wait_until` con un motivo en lenguaje del usuario y una próxima revisión. Registra con `milestone` solo lo que cambia la situación. Todo OK lleva caducidad y una acción por defecto que no gasta ni envía. Si los hechos cambian, propón replantear con una opción concreta.

## Aceptación
- Unitarias de `contracts/v21.ts`: `inQuietHours` y `deliverAt` (incluido el tramo que cruza medianoche), `missionAge`, `activityOf`, `budgetGate`, `buildSince` (lo malo primero, máximo 4), `defaultRemindAt`, `safeDefault`, `edgeNow` (espera → `null`, solo bloqueo → `dot`), `workStateOf` con espera.
- **e2e con reloj falso** (Playwright `clock`) y API simulada:
  - misión que espera 2 días: ningún elemento animado mientras `waiting`;
  - hito a las 3:14 → ningún push hasta las 8:00 → un único push agrupado;
  - abrir la misión → tarjeta `since` → «Entendido» → no reaparece;
  - OK que caduca → recordatorio único → al caducar, línea plegada y hito;
  - tope de gasto → pausa + OK de ampliación.
- **Backend**:
  - matar el worker en mitad de un turno → el siguiente despertador retoma desde el último checkpoint sin duplicar efectos (claves de idempotencia en cada acción externa);
  - dos despertadores a la vez → un solo turno (control por `rev`).
- **Prueba real en mov-dev19** (Opus 5.5 en Vertex): misión «Vigila el precio de X durante 48 h y cómprame Y si baja de Z» con reloj acelerado en el planificador. Deja el registro de turnos en el PR.
- Visual: `flujos/17-mision-larga.png`.

## Referencias
`capturas/flujos/17-mision-larga.png` · `fuente/Rec-6-Larga.dc.html` · `contracts/v21.ts` (sección «Misiones largas»).
