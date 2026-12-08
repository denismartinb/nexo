# P17 · Rutinas con estado en dev19 (I-R1, I-R4)

Prompt para la sesión local de Claude Code de Denis. Tope de gasto de esta tanda: **2 $**. Avisa antes de superarlo.

## Contexto

La rama `claude/zealous-mayer-ptvxdx` trae el estado de rutina detrás de la bandera `routine.state` (apagada por defecto):

- Un documento por rutina en `agente_v22_*` del Runner, `users/{uid}/routines/{id}`: plan congelado, criterios del verificador, serie de mediciones, línea base, último informe y contadores.
- **Encendida**: la primera ejecución planifica (Opus en dev19, tope 1,50 $) y guarda el plan con la herramienta `routine_record`; las siguientes siguen el plan con el papel `monitor` (en dev19 **Haiku 5.5 `high`**, porque Sonnet no está activado) y tope de **0,50 $**. Las ejecuciones no salen en la lista de misiones; se ven en la historia de la rutina («Último informe»).
- Sin presupuesto a mitad: la ejecución termina con «No pude terminar…» y, si la rutina manda email y `email.self` está activa, llega un email de «no pude terminar».
- En sombra no cambia nada de la ejecución; solo se crea el documento y se registran `routine.choice` y `routine.run`.

## Repetición tras la tanda 1c

En la tanda 1c, F quedó a medias por el broker (`d97ffbc`) y por los fallos que se corrigen en el commit «Tanda 1c: arreglos». Para repetir:

- Despliega el commit de esos arreglos o uno posterior: API, Runner y broker.
- **Repite los pasos 2 a 6.**
  - La primera ejecución (en sombra o encendida) debe elegir Opus aunque la rutina sea sencilla.
  - Una ejecución de rutina ya no ve `propose_routine`.
- **Crea las rutinas desde la web**, no por la API con la frase entera: la instrucción guardada debe ser la que redacta el agente.
- **Antes de empezar, crea el índice que falta** en las colecciones `agente_v22_`. Por él, `GET /v1/routines/<id>/runs` daba 500 (FAILED_PRECONDITION); el Terraform solo lo crea para `agente_nexo_*`:

```bash
gcloud firestore indexes composite create --project=mov-dev19 --collection-group=agente_v22_nexo_automation_runs_v1 --query-scope=COLLECTION --field-config=field-path=userId,order=ascending --field-config=field-path=at,order=descending
```

  Si las otras colecciones de `user-indexes.tf` dan el mismo error, crea su equivalente con el prefijo `agente_v22_`.

## Qué hacer

1. Despliega la API y el Runner de la rama en dev19 como en las tandas anteriores (mismas colecciones `agente_v22_*`). No toques nada de Devin.
2. **Sombra primero.** `PATCH /v1/flags {"name":"routine.state","mode":"shadow","scope":"user"}` desde la sesión de Denis. Crea una rutina desde la web: «Cada mañana a las 8 dime las 3 noticias de tecnología más importantes». Pulsa «Ejecutar ahora». Comprueba: la ejecución **sí** aparece en la lista de misiones (sombra), en Cloud Logging hay un `"event":"routine.choice"` con `mode: shadow` y el modelo que habría usado (`claude-opus-5-5` en la primera) y, al terminar, un `"event":"routine.run"`. `GET /v1/routines/<id>/state` devuelve el documento con `runs.count: 1`.
3. **Encendida.** Cambia a `mode: on` (solo Denis). Enciende también `email.self` para Denis si no lo está. Crea una rutina nueva: «Cada mañana a las 8 mira cuántas entradas nuevas tiene el blog de https://web.dev/blog y cuántas hablan de rendimiento, y mándame por email las dos cifras comparadas con días anteriores» (cifras que el agente puede leer de verdad: el sandbox no tiene internet y la medición real de rendimiento llega con P19).
   - **Ejecución 1** («Ejecutar ahora»): debe llamar a `routine_record` con `plan`, `measurements` y `report`. Apunta modelo (`m.model` en la misión: Opus), coste y si envió email. La misión **no** debe salir en la lista; ábrela desde la historia de la rutina. En la historia debe verse «Último informe», las cifras y «Plan que siguen las ejecuciones».
   - **Ejecución 2** («Ejecutar ahora» otra vez): modelo **Haiku**, presupuesto de la misión 50 céntimos, **no** vuelve a escribir plan (si lo manda, la respuesta de `routine_record` dice `planKept: true`), el informe usa la comparación (media, % de cambio, línea base) que devuelve `routine_record`. Si `verify.block` está encendida para Denis, en los registros **no** debe haber una segunda llamada de criterios (`writeCriteria`, esfuerzo `low`) en esta ejecución.
   - Pega el documento de `GET /v1/routines/<id>/state` tras las dos ejecuciones.
4. **I-R4 tope.** Edita la rutina para que pida algo largo («…y además resume las 10 últimas entradas del blog de web.dev con sus enlaces») y ejecútala. Si la ejecución pasa de 0,50 $, debe acabar en `failed` con «No pude terminar: se agotó el presupuesto de esta ejecución de la rutina», **sin** tarjeta de «Ampliar presupuesto», y debe llegar el email «No pude terminar: …». Si no llega al tope, dilo (no fuerces el gasto); la prueba local ya cubre el camino.
   - Ojo: editar la instrucción cambia la revisión, así que esta ejecución vuelve a planificar con Opus y tope de 1,50 $. Para probar el tope de 0,50 $, ejecútala **dos veces**: la segunda es la que va con Haiku y 0,50 $.
5. **Borrado.** Borra la rutina desde la web. `GET /v1/routines/<id>/state` debe dar 404 y no debe llegar ningún email más de ella.
6. **P18 desatendida.** Enciende también `routine.unattended` para Denis. Crea una rutina nueva (la del paso 3 ya está borrada) y en «Puede leer sin preguntarte» marca solo Gmail (conectado): «Cada mañana a las 8 mira el blog de https://web.dev/blog y, si hay algo sobre rendimiento, crea un evento en mi calendario para leerlo». Ejecútala dos veces. Debe: no quedarse esperando «Empezar» ni respuestas, **no** crear el evento (lo deja propuesto en el informe; `connector_call` devuelve el error de «no hago acciones fuera de Nexo» o «no tiene permiso»), ninguna tarjeta de aprobación. Busca `routine.unattended_answer` en los registros si preguntó algo.
7. Deja `routine.state` y `routine.unattended` en `shadow` para Denis al terminar. Revoca la credencial de la tanda.

## Qué quiero recibir

- Por ejecución: modelo, esfuerzo si se ve, coste, presupuesto de la misión, llamadas a herramientas (sobre todo `routine_record` con su entrada y su respuesta) y si salió en la lista de misiones.
- Los `routine.choice` y `routine.run` de Cloud Logging.
- El documento de estado tras las ejecuciones (sin datos personales fuera de los de Denis).
- Captura de la historia de la rutina en el móvil con «Último informe».
- Cualquier 4xx/5xx de `/internal/runner/routine-state` o `/internal/runner/state` con su cuerpo.
- Si Haiku siguió el plan o se desvió (por ejemplo, volvió a buscar fuentes distintas): es la duda principal de esta tanda.
- Gasto total.
