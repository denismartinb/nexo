# 17 · Enrutador de Inicio y equipo de modelos

**Contrato:** `contracts/router.ts` v2 (pruebas: `contracts/router.test.mts`) · **PR:** P13–P15 (enrutador), P06, P08 y P25–P27 (equipo) · **Origen:** `AUDITORIA-R2.md` A2 y A3.

## Para qué

Cada vez que el usuario escribe en Inicio, Nexo decide dos cosas antes de trabajar:
1. **¿Es algo que ya existe?** Sigue en esa misión, cambia esa rutina, responde a la pregunta abierta, pregunta si duda o abre una misión nueva.
2. **¿Con qué modelos?** Divide el encargo en hilos y da a cada uno el modelo y el esfuerzo que mejor equilibran calidad, razonamiento y coste. **Manda la calidad.**

## Experiencia

### Seguir, preguntar o empezar

| Decisión | Qué ve el usuario |
|---|---|
| `continue` | El mensaje entra en esa misión y se abre su chat. Encima del mensaje, el chip `Sigo en «Hoteles en Oviedo»` con **Es otra cosa** |
| `routine_edit` | Chip `Cambio la rutina «Informe de rendimiento diario»` con **Es otra cosa**. El cambio se aplica a la rutina, no a una ejecución pasada |
| `answer_pending` | El mensaje responde a la pregunta que una misión tenía abierta. Se abre esa misión |
| `ask` | Hoja pequeña bajo el compositor: «¿Lo añado a algo que ya tienes?», con una o dos opciones y **Nueva misión** |
| `new` | Como hoy. Si el tema coincide con una misión que ya no admite turnos (cancelada o antigua), la nueva arranca con su contexto |

Reglas:
- **Sin temporizadores.** El chip se queda hasta la siguiente acción del usuario. La hoja espera a que elija. (Los cierres automáticos incumplen la accesibilidad y hacen silenciosa una decisión que no debe serlo.)
- «Es otra cosa» mueve el mensaje a una misión nueva y deja la original como estaba.
- El chip y la hoja quedan por encima del teclado y se anuncian al lector de pantalla.
- Con Inicio vacío de misiones no hay llamada de enrutado.
- Si el perfil o los embeddings tardan, la decisión cae en «nueva». Nunca bloquea el envío.
- Las ejecuciones de una rutina no son candidatas: lo es la rutina.

### Equipo

- **Dónde se ve el modelo:** solo en **Ver progreso › Equipo**. Una fila por hilo: nombre en lenguaje humano, modelo, estado y coste. Por ejemplo, `Planificar · Opus 5.5 · hecho · 0,27 €`. La búsqueda aparece dentro de su hilo (`Investigar · Sonnet 5.5 + búsqueda de Google`).
- **Si se escala**, el hilo muestra «Lo reviso con Opus 5.5 para asegurar el resultado» como línea de actividad.
- **Si un modelo no está disponible**, la fila lo dice: «Fable 5.2 no está disponible aquí: Opus 5.5».
- **OK de coste:** si la estimación supera el presupuesto del perfil, Nexo pregunta antes de empezar: «Esto costará unos 7 €. ¿Sigo?». Nunca baja la calidad de plan, código, diseño o verificación para caber.
- **Ajustes › Calidad** (sustituye a «Calidad» + «Modelo y proveedor»):
  - **Automática** (recomendada).
  - **Máxima siempre:** el suelo de los hilos de razonamiento es Opus 5.5.
  - **Ahorro:** el techo de los ejecutores es Sonnet 5.5. El verificador no se abarata.

## Cómo desarrollarlo

### Enrutador

1. **Títulos (P13).** Al crear la misión, Haiku 5.5 genera un título de 2 a 5 palabras. Hoy es `goal.slice(0,100)` (`runner-service.ts:230`) y no sirve ni para el chip ni para reconocer la misión. Hay que rellenar las existentes.
2. **Candidatas (P13).** Misiones de los últimos 14 días y rutinas activas, como `Candidate`: objetivo, título, 3 últimos turnos del usuario, estado, `lastUserTurnAt` (no `updatedAt`), `continuable`, `projectId`, pregunta abierta y embedding (`memory.ts:28-60`).
3. **`POST /v1/route` (P14).** Entrada: texto y adjuntos. Hace una llamada a Haiku 5.5 con salida estructurada para el perfil (`MissionProfile`, `source:'model'`) y aplica `matchMission`. `profileMission()` del contrato queda como pista instantánea y como reserva sin red. No se fuerza `tool_choice`.
4. **Sombra.** Primero solo registra la decisión (`router.match`, con hash del texto y no el texto) y se sigue creando misión nueva. Se enciende cuando el conjunto etiquetado de ≥ 300 casos da fusiones erróneas ≤ 1 %.
5. **Cliente (P15).** `use-brisa-actions.ts:86-108` llama primero a `/v1/route`. Desaparecen las decisiones por expresión regular de `Brisa.tsx:116`, `mission-intent.ts` y `browser-intent.ts`.
6. **Destinos.** `continue` → `runner.message`; `routine_edit` → `routine-edit.ts`; `answer_pending` → responde al `ask_user`; `new` con `contextFrom` → misión nueva con el objetivo y el resultado de la anterior como contexto.
7. Los umbrales de `MATCH` son provisionales y se calibran por separado con y sin embeddings.

### Equipo

1. **Broker (P06).** Modelo y esfuerzo por llamada, comprobados contra la lista permitida. Hoy `runner/vertex.ts:44` borra el modelo pedido y `broker.ts:16` rechaza Fable.
2. **Registro (P03).** Evento `model.call` por llamada: hilo, modelo, esfuerzo, tokens, caché, latencia, motivo de parada, reintentos y coste. Precios en `MODELS`, una sola tabla.
3. **Modos.** `MODE[kind]` dice si un hilo necesita el bucle de agente (`loop`, solo Claude) o es una llamada única (`call`, cualquier familia). `pickModel` no asigna nunca un modelo sin bucle a un hilo `loop`.
4. **Hilos (P25).** Una sesión del Agent SDK por hilo, con su modelo. El paso entre hilos es un **resumen de traspaso** escrito. Nunca se reanuda una sesión con otro modelo: los bloques de pensamiento están ligados al modelo. Manifiesto de reanudación: hilo → sesión, modelo, intento y estado.
5. **Verificación (P08).** `verifierFor(ejecutor)`: nivel ≥ ejecutor, otro modelo si existe, contexto propio, herramientas de lectura y adjuntos. No escala con los reintentos. En apps, además, **segunda opinión** de Gemini 4 Carbon sobre el plan y el resultado.
6. **Escalada.** `pickModel(..., { attempt })`: 1 sube el esfuerzo, 2 sube de modelo dentro de la familia, 3 llega al tope de ese tipo de hilo (`TOP`). Después, «Necesito algo». Sin aceptación automática.
7. **Reserva por disponibilidad.** `fallbackChain()` da los candidatos siguientes ante 429, 529 o `refusal`. Es distinto de la escalada por calidad.
8. **Campeones (P26).** La batería real compara candidatos por papel y escribe `evals/roles.json`, que `pickModel` recibe como `overrides`. Así entran Gemini 4 Neon y los modelos nuevos de Model Garden sin tocar código.
9. **Rutinas.** La primera ejecución planifica. Las siguientes usan el plan congelado con `monitor` + `write` + verificación ligera (`perRunCents`).
10. **Presupuesto.** `BUDGET_CENTS` por perfil. `needsBudgetOk` dispara el OK de coste.

## Aceptación

- `node --experimental-strip-types contracts/router.test.mts` imprime `OK`.
- E2E: M3 y después «Y si en vez de 3 somos 4 personas…» ⇒ **una** misión con dos turnos y el chip. «Es otra cosa» ⇒ dos misiones.
- E2E: «Busca vuelos de Madrid a Oviedo el 12» con *Hoteles en Oviedo* abierta ⇒ hoja de duda, sin temporizador.
- E2E: «Cambia la hora del informe a las 7» ⇒ cambia la rutina.
- Con modelo real en dev19, el registro muestra en cada hilo el modelo que da `pickModel` para los modelos disponibles, y cada llamada lleva su coste.
- «¿Qué hora es en Tokio?» no llama a Opus ni a Fable.
- Ninguna pantalla muestra un nombre de modelo fuera de **Ver progreso › Equipo**.
