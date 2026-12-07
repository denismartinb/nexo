# Auditoría crítica · corte `fable-v21-r2-2026-12-07`

Commit 6d437e5 (PR #59), el mismo que pasó el QA20. Fecha: 7 de diciembre de 2026.

> **Nota (segunda revisión).** Este informe se ha contrastado con una revisión independiente hecha con Fable 5.2 y con pruebas reales contra Opus 5.5 en mov-dev19. Las correcciones están integradas y marcadas como «Corrección». El plan de construcción vigente es `PLAN-DE-ACCION.md` y sus pruebas, `PLAN-DE-PRUEBAS.md`.

Pregunta de la auditoría: **¿puede Nexo hacer de verdad estos tres encargos, con calidad y al mejor coste?**

- **M1** «Accede todas las mañanas a mi web o a un repo, analiza unas métricas de performance y dame un email.»
- **M2** «Desarrolla una webapp que permita almacenar gastos personales, clasificarlos y enviar alertas por email. Diseña la UX inspirada en la UI/UX de Apple.»
- **M3** «Busca hoteles del 12 al 16 en el centro de Oviedo para 3 personas por menos de 100 € por noche y persona.»

## Veredicto

La base es sólida, pero hoy el producto **no hace ninguno de los tres encargos**:
- **M1 y M2** se bloquean antes de llamar al modelo.
- **M3** puede dar una respuesta, pero sin fechas resueltas, sin precios contrastados y sin verificar las restricciones.

Lo que funciona:
- 288 pruebas unitarias del API, 98 del runner y 214 e2e, todas en verde.
- Interfaz cuidada y contratos claros.

Las causas son de arquitectura, no de acabado:
1. **Un guardián por expresión regular** bloquea cualquier encargo que diga «email».
2. **El motor por defecto (Legacy)** usa herramientas textuales (una búsqueda por paso, sin leer páginas, sin ejecutar código) y un verificador ciego que **da por buena la misión tras dos rechazos**.
3. **Un solo modelo para toda la misión.** El plan y la verificación se hacen con esfuerzo `low`.
4. **Faltan herramientas** para medir (PageSpeed, GitHub, histórico), para construir apps con backend y para extraer datos estructurados.
5. **Inicio crea siempre una misión nueva**, aunque escribas una continuación de la anterior.

Las pruebas en verde no detectan nada de esto, porque ninguna prueba ejecuta un encargo real de principio a fin.

## Cómo se ha probado

| Prueba | Resultado |
|---|---|
| Unitarias `services/api` (memoria, modelo de guion) | 288 ok · 0 fallos · 1 omitida. Requieren `npm ci` en 8 paquetes más; el README solo menciona uno |
| Unitarias `services/runner` | 98 ok · 0 fallos |
| E2E web del repo (Playwright, 1440 px y 390 px, motor Legacy) | 214 ok · 8 omitidas · 0 fallos |
| **E2E propio: los tres encargos escritos en Inicio** (393×852, Legacy, modelo de guion) | **M1 bloqueada · M2 bloqueada · M3 completada (guion) · la continuación de M3 abre otra misión** |
| Simulación del motor Legacy sin red (modelo falso) | Confirma la parada tras 6 recuperaciones y la aceptación automática tras 2 «no» del verificador |
| **Opus 5.5 real en Vertex (dev19), motor Legacy** | **M1 queda «hecha» sin crear la rutina, medir ni enviar nada · M2 bloqueada (403) · M3 parcial, con precios orientativos sin confirmar.** Detalle en `PLAN-DE-ACCION.md` §2 |
| Modelos habilitados en dev19 | Opus 5.5, Haiku 5.5 y Gemini 4 responden. **Fable 5.2 da 429 (cuota 0) y Sonnet 5.5 da 404 (no habilitado)** |

Avisos de entorno:
- El repo exige Node ≥ 24, pero las pruebas corren en 22.
- Playwright 1.65 espera Chromium 1255.
- `packages/contracts/dist` no está en el repo y hay que compilarlo antes que nada.

![Los tres encargos en Inicio](capturas/auditoria/01-e2e-tres-misiones.png)

*De izquierda a derecha: M1 y M2 se quedan en «No tengo el acceso necesario…». M3 entrega un documento. La pregunta «Y si en vez de 3 somos 4 personas…» abre una misión nueva en lugar de seguir en la de hoteles.*

## Hallazgos

P0 = impide los encargos objetivo · P1 = limita la potencia o la calidad · P2 = experiencia.

### P0 · Bloqueantes

**A1. «email» bloquea la misión entera.** Afecta a M1, M2 y QA #18.
- `wantsConnector` (`services/api/connectors/mission-tools.ts:16-18`) trata como conector de Gmail cualquier mención de `email|correos|agenda|reuniones|calendario|drive`.
- Con esa intención, el motor quita la búsqueda y el navegador al planificador (`engine.ts:500-524`). Si el plan incluye investigación, lanza `403 «Este encargo requiere la API del conector»` (`engine.ts:536-538`).
- Resultado: «No tengo el acceso necesario». Reproducido en el e2e y con Opus real.
- **Corrección:** este veto solo existe en el motor Legacy. El Runner no lo llama. Si el Runner pasa a ser el motor, arreglarlo aquí no sirve: lo que hace falta es una herramienta de email propio en el Runner.
- «Organízame la agenda del viaje a Lisboa» también cae.
- **Arreglo:** distinguir *enviarme un email* (canal propio, destinatario fijado en el servidor, sin OK), *enviar a otros* (con OK) y *leer mi buzón* (conector). Modelado en `profileMission()`: `emailToSelf`, `emailToOthers`, `readsMailbox`.

**A2. Inicio no sabe continuar.**
- `send()` crea siempre una misión: `apps/web/src/brisa/use-brisa-actions.ts:86-108`, con `activeId` vacío en Inicio (`Brisa.tsx:123`).
- No hay comparación con misiones abiertas ni embeddings para enrutar. Los de `memory.ts:28-60` solo se usan para la memoria.
- La API de hilos (`routes/threads.ts`) no la llama nadie.
- **Arreglo:** enrutador de Inicio (ficha 17, `matchMission`).

**A3. Un modelo para todo, y el plan con el mínimo esfuerzo.**
- Un único `mission.model` sirve para planificar, ejecutar, verificar y chatear: `services.ts:139-158` en Legacy y `services/runner/broker.ts:80,90` en Runner. Los subagentes heredan ese modelo.
- Todas las llamadas JSON (planificador, verificador, código de proyectos) fuerzan `effort:'low'` con 90 s de límite (`model.ts:430-431`, `46-49`). En el Runner no se fija ningún esfuerzo (`session.ts:102-108`): Opus corre a `medium` también para código.
- **Error:** si eliges «Equilibrada» puedes acabar en Opus. El cliente no envía `quality` (`use-brisa-actions.ts:89`) y el servidor usa entonces `saved.vertexModel` (`routes/runner.ts:69-74`).
- El catálogo solo expone Gemini 2.5 Flash, Gemini 2.5 Pro y Opus 5.5 (`model-catalog.ts:36-37`). Fable 5.2, Sonnet 5.5 y Haiku 5.5 están dados de alta pero ocultos.
- **Precios desfasados** en dos tablas: `config.ts:152-157` y `services/runner/budget.ts:11-17`. Además, `runner/vertex.ts:44` borra el modelo que pide cada llamada y `broker.ts:16` rechaza Fable. Todos tiran por lo alto, así que el control de presupuesto corta antes de tiempo:

  | Modelo | En `config.ts` | Real |
  |---|---|---|
  | Haiku 5.5 | 1 $ / 5 $ | 0,10 $ / 0,50 $ (×10) |
  | Sonnet 5.5 | 3 $ / 15 $ | 2 $ / 10 $ |
  | Opus 5.5 | 5 $ / 25 $ | 4 $ / 20 $ |

- **Arreglo:** equipo de modelos por hilo (ficha 17, `pickModel`).

**A4. El verificador no puede fallar.**
- Tras 2 rechazos marca la misión como verificada (`engine.ts:816-819`). La simulación lo confirma: con un verificador que siempre dice «no», la misión acaba `completed`.
- No ve adjuntos ni tiene herramientas (`engine.ts:807-811`). Por eso rechaza cosas que no se pueden arreglar (QA #13, #16, #20) y luego las da por buenas.
- El Runner termina cuando un turno acaba en texto (`services/runner/runner.ts:286`). **Corrección:** sí verifica los proyectos web (`delivery.ts:31-80`: auditoría con Chromium y revisión visual, 3 rondas). No verifica el resto.
- Con Opus real, M1 recibió dos rechazos («no se ha creado la rutina, no se ha analizado, no hay email») y quedó verificada.
- **Arreglo:**
  - un verificador independiente, de modelo distinto y de nivel igual o superior al ejecutor, con herramientas y adjuntos;
  - si no aprueba, la misión **no** se da por hecha: pasa a «Necesito algo» o se escala de modelo.

**A5. El motor por defecto es el limitado.**
- `engineMode` es `legacy` por defecto (`config.ts:148`). Su «herramienta» de búsqueda es una sola llamada a Gemini Flash por paso, con el pensamiento apagado, 2.048 tokens de salida y una consulta de 450 caracteres (`web-search.ts:98-112`).
- No lee páginas ni ejecuta código, y el modelo nunca llama herramientas.
- El Runner (Agent SDK con herramientas reales) estaba apagado en el QA. **Corrección:** su búsqueda es la misma llamada única a Gemini 2.5 Flash (`runner/search.ts:51-60`), y nunca se ha probado en la nube más allá de una misión de 7 tokens.
- En modo Runner, los encargos de proyecto o con `model` se desvían a Legacy (`routes/runner.ts:44-60`).
- **Arreglo:** Runner como único motor de misiones nuevas, y Legacy congelado.

### P1 · Potencia y calidad

**B1. M1 no tiene con qué medir.**
- No hay herramienta de PageSpeed ni de Lighthouse, ni conector de GitHub. Los conectores son solo Gmail, Calendar, Drive y Slack.
- `web_fetch` rechaza JSON, no ejecuta JS y tiene 15 s de límite y 200 KB de tope antes de limpiar.
- El `shell` del runner no tiene internet: la red del pod solo deja DNS y el proxy.
- No hay serie histórica por rutina, así que no puede decir «el LCP ha empeorado un 18 % desde el lunes».
- El email automático es un enlace «Misión completada». Cada `gmail.send` pide OK.
- La regla de 15 minutos para «Empezar» puede parar una rutina desatendida.

**B2. M2 no puede construir una app real.**
- `wantsInteractiveProject` no reconoce «webapp» (`mission-intent.ts:3-5`).
- Las plantillas de proyecto son estáticas:
  - CSP `connect-src 'none'`;
  - sandbox sin `same-origin`, que rompe el almacenamiento;
  - sin backend, base de datos, autenticación, cron ni email.
- La publicación está apagada en dev19 (`sites_domain=null`).
- El código se genera con `effort:'low'`.
- La primera compilación fallida gasta del presupuesto general de 6 y no del de reparación (`engine.ts:448`).

**B3. M3 sin datos fiables.**
- El prompt de sistema no lleva la fecha. «Del 12 al 16» es ambiguo, porque no dice de qué mes.
- `browser_step` solo existe si la misión se creó con una URL (`services/runner/runner.ts:182`), y queda atado a esa única URL (`services.ts:372-377`).
- No hay extracción estructurada ni normalización de precios (por noche y persona, impuestos, tasa turística), ni comprobación de cada restricción contra la fuente.

**B4. Los reintentos no aprenden.**
- El planificador reintenta sin ver el error de validación (`engine.ts:521`). Los reintentos mantienen la misma herramienta.
- Con un presupuesto global de 6 recuperaciones se llega a «El encargo se ha detenido». Esto explica QA #7, #8, #13 y #17.

**B5. Adjuntos.**
- Una misión con adjuntos se salta el planificador y recibe un único paso `draft` (`engine.ts:516-520`).
- XLSX ilegible en ambos motores: `model.ts:35-37`, `services/runner/session.ts:39-49` y `tools/files.ts:4-7`.
- En Legacy no se guarda el tipo MIME (`mission-inputs.ts:4-6`).
- Límite de 70 KB (`Composer.tsx:27`).
- No hay clip mientras la misión trabaja o espera (`Brisa.tsx:177-178`, `runner-service.ts:340-342`).

**B6. Imagen y vídeo.**
- Generación de imagen sin imagen de entrada (`image-generator.ts:38,61`). Imagen da 404 en el proyecto.
- No hay vídeo.
- Los infográficos salen de una plantilla de noticias (`infographic-render.ts:19-37`), que falla si se usa como póster.

### P2 · Experiencia

- **C1.** Se muestra «Modelo: claude-opus-5-5» en «Ver progreso» (`apps/web/src/ui/MissionProgress.tsx:24`). Rompe la regla «sin nombres de modelo en el flujo». El modelo pasa a la sección **Equipo** de la ficha 17.
- **C2.** La pestaña del borde vivo (`EdgeTab.module.css:1`, `top:226px; z-index:40`) cae sobre el botón de enviar del compositor de Inicio en móvil (y≈232–290, `z-index:5`) justo después de enviar. No hay e2e que lo mida. Hipótesis de probabilidad alta.
- **C3.** Markdown a medias (`rich-content.ts`, `rich-inline.tsx`). Sin `>` ni `---`, ni cursiva, ni listas anidadas: las marcas se ven literales.
- **C4.** Hay OK fuera del chat: «Aprobar» en Inicio (`DayMissionActions.tsx:29`), «Reservar» en el borde (`EdgeTab.tsx:124`) y las tarjetas de NeedsYou. Contradice la regla «OK dentro del chat».
- **C5.** Bloqueo genérico «No tengo el acceso necesario / Continuar encargo», sin decir qué acceso falta ni qué hará «Continuar».
- **C6.** Un chat corto se dibuja arriba, con hueco antes del compositor (`Thread.module.css:2`). Es una hipótesis.
- **C7.** `missingDocumentQuestion` marca como **completada** una misión que solo pregunta por un documento (`runner-service.ts:236-246`).

## Enrutador: qué misión y qué modelos

Contrato en `packages/contracts/src/router.ts` (versión 2, con 17 casos de continuación y las propiedades de la política en `packages/contracts/router.test.mjs`) y ficha `funcionalidades/17-enrutador-y-equipo.md`.

La primera versión del contrato tenía errores que encontró la segunda revisión, ya corregidos:
- mandaba a la última misión cualquier frase que empezara por «ahora», «pero» o «mejor»;
- trataba «envía un email a mi jefe» como email propio, es decir, sin OK;
- tomaba «programa una reunión» por software;
- al escalar podía acabar en Fable con esfuerzo máximo para redactar un resumen.

### 1 · ¿Seguir, preguntar o empezar?

| Texto en Inicio | Decisión |
|---|---|
| «Y si en vez de 3 somos 4 personas y subimos a 120 €?» · «Y si somos 4?» | sigue en *Hoteles en Oviedo* |
| «Los hoteles de Oviedo, ¿alguno con parking?» | sigue en *Hoteles en Oviedo* |
| «En la app de gastos añade una categoría de mascotas» | sigue en *App de gastos* |
| «Cambia la hora del informe a las 7» | **cambia la rutina** *Informe de rendimiento diario* |
| «Busca vuelos de Madrid a Oviedo el 12» | **pregunta** |
| «Busca hoteles en Gijón del 20 al 22 para 2 personas» | nueva (otro lugar) |
| «Ahora escríbeme un poema para mi madre» · «Pero qué tiempo hace mañana en Madrid?» | nueva |
| Respuesta corta a una pregunta que Nexo tiene abierta | va a esa misión |
| Mismo tema que una misión cancelada | nueva, con el contexto de aquella |

Requisito previo: **títulos generados** al crear cada misión. Hoy el título es el principio del objetivo, y sin título ni embeddings varios de estos casos caen en «pregunta».

### 2 · ¿Qué modelo en cada hilo?

Regla: **la calidad primero**. Se sube donde el trabajo es difícil de deshacer o lo vas a juzgar; se baja donde es mecánico y una comprobación determinista lo valida.

- El bucle con herramientas lo conduce Claude. Gemini 4 entra en llamadas únicas: búsqueda con Google (Hydrogen), extracción y **segunda opinión de otra familia** (Carbon) sobre el plan y el resultado.
- El verificador nunca es más débil que lo que revisa, y no escala con los reintentos para que sus veredictos sean comparables.
- Escalada del ejecutor: primero más esfuerzo, después el modelo siguiente y por último el tope de ese tipo de trabajo. Lo mecánico nunca llega a Fable. Tras 3 intentos: «Necesito algo».
- Un encargo sencillo («¿qué hora es en Tokio?») va por la vía directa: un solo hilo, sin plan ni verificador aparte.
- Si un modelo no está habilitado o no responde, entra el siguiente candidato y se dice por qué.

| Encargo | Con todo habilitado | Con lo que hay hoy en dev19 |
|---|---|---|
| **M1** | Plan → Fable 5.2 · Medir → Haiku · Comparar con histórico → Opus (dispara alertas) · Email → Haiku · Verificar → Opus. ≈ 1,24 $ la primera vez, **≈ 0,24 $ cada mañana** | Plan → Opus `xhigh` · resto igual. ≈ 0,98 $ y ≈ 0,15 $ cada mañana |
| **M2** | Plan → Fable 5.2 · Segunda opinión → Gemini 4 Carbon · Diseño → Opus · Código → Opus · Revisión → Fable 5.2 · Segunda opinión → Carbon. ≈ 7 $ | Plan y revisión → Opus. ≈ 6,3 $ |
| **M3** | Plan → Opus · Investigar → Sonnet + búsqueda Gemini 4 Hydrogen · Extraer → Haiku · Comparar → Sonnet · Redactar → Sonnet · Verificar → Opus. ≈ 1,23 $ | Sonnet no está: lo cubre Opus. ≈ 1,57 $ |

Las cifras son estimaciones con caché, a precios de lista. Las de Gemini 4 vienen de listados de terceros. Se sustituyen por telemetría real en cuanto exista el registro por llamada.

**Sobre «Neón»:** es **Gemini 4 Neon** (`gemini-4-neon`), disponible desde el 18 de noviembre de 2026 y habilitado en dev19. Entra en el registro junto a Carbon e Hydrogen. Si la comparativa real lo sitúa por delante en algún papel, pasa a campeón de ese papel.

## Plan de evolución

Sustituido por `PLAN-DE-ACCION.md`: 33 PR en 8 hitos, con el orden corregido (primero la batería real y la línea base del Runner; el verificador después del broker multimodelo; el email propio como PR aparte; apps con datos partido en tres).

## Pendiente

- Línea base real del **Runner** en dev19 (P01). La hecha hasta ahora es sobre Legacy.
- Cuota de Fable 5.2 y alta de Sonnet 5.5 en mov-dev19.
- Las 8 decisiones de `PLAN-DE-ACCION.md` §8.
