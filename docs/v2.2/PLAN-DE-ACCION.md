# Plan de acción · Nexo v2.2, de demo a producto terminado

Sustituye a la fase v2.2 de `PLAN-DE-TRABAJO.md`. Sale de tres fuentes:
- la auditoría del corte r2 (`AUDITORIA-R2.md`);
- una segunda revisión independiente del plan y del código, hecha con Fable 5.2;
- pruebas con modelos reales en mov-dev19 (7 de diciembre de 2026).

Las pruebas que cierran cada PR están en `PLAN-DE-PRUEBAS.md`.

## 1 · Objetivo y decisiones tomadas

**Producto terminado** = los tres encargos de referencia salen bien tres veces de tres, con coste conocido, y no hay ninguna misión «hecha» que no lo esté:
- **M1** Rendimiento de mi web o repo cada mañana, por email.
- **M2** Webapp de gastos con clasificación, alertas por email y UX cuidada.
- **M3** Hoteles en Oviedo con fechas, personas y precio máximo.

Decisiones del dueño:

| Tema | Decisión | Consecuencia en el plan |
|---|---|---|
| Alcance | Un solo usuario ahora. Quizá 10 personas del equipo más adelante | Sin altas, planes ni facturación. Sí aislamiento por usuario en cada dato nuevo, para no rehacerlo. El gobierno multiusuario queda fuera (anotado en §8) |
| Modelos | Todo lo disponible en Vertex y Model Garden, incluido **Gemini 4 Neon** | Registro de modelos con capacidades; los campeones de cada papel los decide la evaluación, no una tabla fija |
| Apps (M2) | **Alojadas por Nexo** en una URL propia, con datos y email | Hace falta un backend gestionado por app («Nexo Data»): es plataforma, no plantilla |
| Pruebas reales | Autorizadas con la cuenta de servicio de dev19 | Línea base real hecha sobre Legacy; la del Runner es el primer PR |
| Prioridad | Que el encargo salga bien, antes que el coste | El coste se optimiza solo donde una comprobación determinista valida la salida |

## 2 · Estado real medido

### Modelos en mov-dev19 (`global`), probados uno a uno

| Modelo | Estado | Qué hacer |
|---|---|---|
| Claude Opus 5.5 | Responde | — |
| Claude Haiku 5.5 | Responde | — |
| **Claude Fable 5.2** | **429: cuota 0** para `anthropic-claude-fable` | Pedir cuota. Hasta entonces el plan lo hace Opus con esfuerzo alto |
| **Claude Sonnet 5.5** | **404: no habilitado** | Habilitarlo en Model Garden. Hasta entonces sus papeles los cubre Opus |
| Gemini 4 Carbon, Neon, Hydrogen, Argon | Responden (solo en `global`, no en `europe-west1`) | Añadir al catálogo. Argon tiene una retirada anunciada: no usarlo |
| Gemini 4 con búsqueda de Google | Lanza las consultas, pero la respuesta llegó vacía con 1.024 tokens de salida | El pensamiento consume el tope: subir `maxOutputTokens` y fijar `thinking_level` |
| Gemini 2.5 Flash, 3.5 Flash | Responden | 2.5 queda solo como reserva |

Precios de Gemini 4, de listados de terceros y **sin verificar en Vertex**: Neon 3 $ / 15 $, Carbon 4 $ / 20 $, Hydrogen 1,50 $ / 7,50 $ por millón de tokens.

### Línea base con Opus 5.5 real (motor Legacy, el del QA)

| Encargo | Resultado | Tiempo | Qué pasó |
|---|---|---|---|
| **M1** literal | **«Hecha» sin hacer nada** | 55 s | No crea la rutina, no mide y no envía email: pide tu dirección y «conectar Gmail». El verificador rechaza dos veces («no se ha creado la rutina, no se ha analizado, no hay email») y **la misión se marca verificada igualmente** |
| M1 sin rutina ni email («analiza web.dev y dame los valores») | «Hecha» sin datos | 115 s | Dos búsquedas. Responde con honestidad que no encuentra valores reales y explica los umbrales. Dos rechazos del verificador y aceptación automática |
| **M2** literal | **Bloqueada** | 15 s | 403 «requiere la API del conector» por la palabra «email», antes de llamar al modelo |
| M2 sin «email» | **No termina** (detenida a los 6 min) | > 6 min | Plan de 4 pasos de texto: investigar, diseñar, «escribir el código» y revisar. El paso de código **se corta por el tope de salida** y se reintenta «de forma más concisa». No hay compilación, vista previa ni publicación |
| **M3** literal | **Parcial** | 150 s | Tabla de 11 alojamientos con enlaces y precios «desde» de comparadores. Avisa de que **no están confirmados para esas fechas ni para 3 personas**. Asume diciembre y 300 € por noche para los tres sin preguntarlo. Un rechazo del verificador y una corrección |

Coste de la línea base: 32 llamadas a Opus 5.5, 147.000 tokens de entrada y 114.000 de salida, unos 2,90 $.

Lectura: con el modelo real el texto es bueno y honesto, pero el producto no **actúa**: no mide, no programa, no envía, no construye y no confirma precios. Y da por hecho lo que su propio verificador rechaza.

### Correcciones a la auditoría tras la segunda revisión

- **El veto de «email» (A1) solo existe en Legacy.** Arreglarlo ahí es trabajo perdido si el Runner pasa a ser el motor. En el Runner el arreglo es otro: una herramienta de email propio.
- **El Runner nunca se ha probado en la nube** más allá de una misión de 7 tokens. Es el motor de destino y no tiene línea base.
- El Runner **sí verifica los proyectos web** (auditoría con Chromium y revisión visual, 3 rondas). No verifica el resto.
- La búsqueda del Runner es **la misma** llamada única a Gemini 2.5 Flash sin pensamiento. Gana repetir y leer páginas, no buscar mejor.
- En modo Runner, un encargo de «calculadora» o con `model` **se desvía a Legacy** (`routes/runner.ts:44-60`).
- Hay **dos** tablas de precios desfasadas: `config.ts:152-157` y `services/runner/budget.ts:11-17`. El broker rechaza Fable (`broker.ts:16`).
- Referencias de línea corregidas: esfuerzo `low` en `model.ts:430-431`; navegador en `runner.ts:182`; archivos de interfaz bajo `apps/web/src/ui/` y `apps/web/src/edge/`.
- Las evaluaciones del repo son **30 preguntas de aritmética**. Ninguna usa herramientas.
- `PREGUNTAS-ABIERTAS` n.º 13 fijaba 0,10 € por ejecución de rutina. Con eso M1 se pausa el primer día: sube a 0,50 $.

## 3 · Arquitectura de destino

1. **Un solo motor: el Runner** (Claude Agent SDK con herramientas reales). Legacy queda en solo lectura.
2. **Broker multimodelo.** Cada llamada lleva modelo y esfuerzo, se comprueba contra una lista permitida y deja un registro con su coste. Los modelos Gemini se usan en llamadas únicas (búsqueda con Google, extracción, segunda opinión, crítica visual). El bucle con herramientas lo conduce Claude: Gemini no puede hacerlo hoy.
3. **Hilos.** Una sesión por hilo, cada una con su modelo. El paso de un hilo a otro es un **resumen de traspaso** escrito, nunca la transcripción ni una sesión reanudada con otro modelo.
4. **Verificación en dos capas.** Un verificador Claude independiente con herramientas de lectura, y una **segunda opinión de otra familia** (Gemini 4 Carbon) sobre el plan y el resultado en los encargos grandes. Sin aprobación no hay «Hecho».
5. **Enrutador de Inicio.** Perfil del encargo con Haiku (salida estructurada) y decisión de continuar, preguntar o empezar con `matchMission`. Las expresiones regulares quedan solo como pista instantánea.
6. **Rutinas con estado.** Plan congelado, configuración de herramientas, serie de mediciones y último informe. Cada ejecución no es una misión nueva en la lista.
7. **Email propio.** Remitente de Nexo con dominio y firma, destinatario fijado en el servidor, sin OK. A cualquier otro destinatario, con OK.
8. **Apps con datos.** Local primero (datos en el navegador) y, después, backend gestionado por app.
9. **Campeones por evaluación.** Cada papel tiene candidatos ordenados (`packages/contracts/src/router.ts`). La batería real decide quién gana y lo escribe en `evals/roles.json`.

## 4 · Hitos

| Hito | Qué se consigue | Criterio de salida |
|---|---|---|
| **H0 Cimientos** | Rama base, instalación de un comando, evaluación real, banderas, registro por llamada, modelos habilitados | Línea base del **Runner** en dev19 para QA20 y M1–M3, con coste por llamada |
| **H1 Motor fiable** | Runner por defecto, broker multimodelo, reintentos y reservas, verificador | 0 misiones «hechas» con el verificador en contra; QA20 ≥ 12 |
| **H2 M3** | Búsqueda mejor, fechas, extracción, restricciones una a una | M3 en PASS (variantes a–e) |
| **H3 Enrutador** | Títulos, perfil, `/v1/route`, chip y hoja de duda | 0 fusiones erróneas en el conjunto etiquetado; M3-d en PASS |
| **H4 M1** | Email propio, rutinas con estado, modo desatendido, medir, GitHub | M1 en PASS (a–h) y 7 días seguidos sin huecos |
| **H5 M2** | Apps publicadas con datos, diseño con rúbrica, OK de coste | M2 en PASS (a–g) |
| **H6 Equipo** | Hilos con su modelo, campeones por evaluación, sección Equipo | El equipo iguala o mejora a «solo Opus» en aciertos, a coste ≤ 1,2× |
| **H7 Salida** | Seguridad, privacidad, adjuntos, experiencia, aceptación | Todos los criterios de `PLAN-DE-PRUEBAS.md` §3 |

Orden pensado para tener pronto algo que funcione entero: M3 es el más corto, M1 necesita rutinas y email, M2 es el mayor.

## 5 · PR, en orden

Tamaño: S ≤ 1 día de Devin · M 2–3 días · L una semana. «Bandera» = se despliega apagado y se enciende por entorno.

### H0 · Cimientos

| PR | Qué hace | Dónde | Depende | Bandera | Tam. |
|---|---|---|---|---|---|
| **P00 Base** | Rama de integración desde R4 (que ya contiene el tag r2 y el PR #61) **más** los PR #58 y #60 (arreglos del Runner y de móvil que el corte no lleva). `npm run setup` único. Node 24 fijado. `packages/contracts/src/router.ts` y su prueba dentro de `packages/contracts` y del CI. Tabla del estado real de cada PR v2.1 frente al corte | raíz, `.github`, `packages/contracts` | — | — | S |
| **P01 Evaluación real** | Batería que ejecuta encargos contra dev19 3 veces, con comprobadores deterministas, evaluador con rúbrica, coste y capturas. Entorno de pruebas: web con rendimiento controlable, repo, sitio de alojamientos con trampas, buzón de pruebas, reloj inyectable. **Línea base del Runner** | `evals/`, `infra/terraform` (entorno de pruebas) | P00 | — | L |
| **P02 Banderas** | Banderas por entorno y por usuario en Firestore, con apagado inmediato y modo sombra (calcular y registrar sin actuar) | `services/api/config.ts`, nuevo `flags.ts` | P00 | — | S |
| **P03 Registro y precios** | Evento `model.call` por llamada (hilo, modelo, esfuerzo, tokens, caché, latencia, parada, reintentos, coste). **Una** tabla de precios (`MODELS`) en lugar de las dos actuales. Recibos por modelo (el panel que los muestra va en P27) | `runner/budget.ts`, `api/config.ts:152`, `runner-service.ts:929`, `runner.ts:206` | P00 | — | M |
| **P04 Modelos** | Cuota de Fable 5.2, alta de Sonnet 5.5, Gemini 4 en el catálogo, sonda periódica que publica qué modelos responden (`available`). Decisión de residencia de datos (`global` frente a `eu`) | `model-catalog.ts:36`, `infra` | — | — | S + gestión |

### H1 · Motor fiable

| PR | Qué hace | Dónde | Depende | Bandera | Tam. |
|---|---|---|---|---|---|
| **P05 Runner por defecto** | Quita los desvíos a Legacy (`routes/runner.ts:44-60`) y, con ellos, las decisiones por expresión regular de `mission-intent.ts` y `browser-intent.ts` (movidas desde P15). Fecha, hora y zona horaria en el prompt. Navegador disponible sin URL inicial y sin atarlo a una sola (`runner.ts:182`, `services.ts:372-377`). Legacy en solo lectura con «continuar como misión nueva». Retira el proveedor de suscripción personal de Claude. *Corrección del 8-dic:* con la bandera encendida nada de eso se usa, pero el código de Legacy, sus expresiones regulares y el trabajador de la suscripción personal se quedan como vuelta atrás mientras la bandera exista (riesgo «Legacy sigue disponible con bandera») y se borran al retirarla, tras P32 | `routes/runner.ts`, `runner/prompts`, `services.ts` | P01 | `engine.runner` | M |
| **P06 Broker multimodelo** | Modelo por llamada con lista permitida (`broker.ts:80,90`; hoy `vertex.ts:44` borra el modelo pedido). Esfuerzo hasta la petición (`session.ts:102`). Cabeceras beta. Adaptador para llamadas únicas a Gemini. Límites revisados: turnos, salida, tiempo | `services/runner/broker.ts`, `vertex.ts`, `session.ts`, `model-limits.ts` | P03 | `broker.multi` | M |
| **P07 Fiabilidad** | 429, 529 y `refusal`: reintento con espera y reserva con `fallbackChain` (hoy `vertex.ts:54` no reintenta y gasta un reinicio). Limitador por modelo. Efectos exactamente una vez también en email y publicación | `vertex.ts`, `runner.ts:296-303`, `effects.ts` | P06 | — | M |
| **P08 Verificador** | Criterios de aceptación escritos por el plan. Verificador con `verifierFor`, contexto propio, herramientas de lectura y adjuntos. Segunda opinión de otra familia en encargos grandes. Tres intentos con `pickModel(attempt)` y después «Necesito algo». **Sin aceptación automática.** Primero en sombra | `runner.ts:286`, nuevo `verify.ts`, `delivery.ts` | P06 | `verify.block` | L |

### H2 · M3 de principio a fin

| PR | Qué hace | Dónde | Depende | Tam. |
|---|---|---|---|---|
| **P09 Búsqueda** | Herramienta de búsqueda sobre Gemini 4 Hydrogen con pensamiento y tope de salida suficiente, con la fecha. Enlaces finales en vez de redirecciones. Tarifa de búsqueda en el coste. `web_fetch` con JSON y lectura de páginas con JS a través del navegador en modo lectura | `runner/search.ts:51-60`, `tools/web-fetch.ts` | P06 | M |
| **P10 Fechas y supuestos** | Regla única para fechas («del 12 al 16» = la próxima vez que ocurra, dicha en la respuesta). Política de supuestos: una o varias habitaciones, impuestos, desayuno. Se guardan en la ficha y se pueden cambiar | nuevo `dates.ts`, prompt | P05 | S |
| **P11 Extracción y restricciones** | Esquemas (alojamiento, vuelo, producto). Normalizador de precio. **Matriz restricción a restricción**: cumple, no cumple o no se sabe, con enlace y hora de consulta. La ficha de viaje es el soporte | nuevo `extract/`, `ficha_propose` | P09 | M |
| **P12 Precios reales** | Fuente de disponibilidad y precio para fechas y personas concretas. **Requiere decisión** (§8.1). Sin fuente, el resultado se etiqueta «precio orientativo» y nunca «verificado» | herramienta en el broker | P11 | M |

### H3 · Enrutador de Inicio

| PR | Qué hace | Dónde | Depende | Bandera | Tam. |
|---|---|---|---|---|---|
| **P13 Títulos y candidatas** | Título generado con Haiku al crear (hoy es `goal.slice(0,100)`, `runner-service.ts:230`) y relleno de las existentes. `lastUserTurnAt`. Resumen de candidata con origen, rutina, proyecto, si admite turnos y pregunta abierta. Embeddings por misión | `runner-service.ts`, `memory.ts:28-60` | P05 | — | M |
| **P14 `/v1/route`** | Perfil con Haiku (salida estructurada) y `matchMission`. Falla hacia «nueva» si algo tarda. Clave de idempotencia. **En sombra**: registra la decisión y sigue creando misión nueva. Conjunto de calibración de ≥ 300 casos | nuevo `routes/route.ts` | P13 | `router.shadow` | M |
| **P15 Inicio** | Chip «Sigo en…» con «Es otra cosa», hoja de duda, «Cambio la rutina…», respuesta a una pregunta abierta. Sin temporizadores. Sustituye a la decisión por expresión regular de Inicio (`Brisa.tsx:116`). *Corrección del 8-dic:* las de `mission-intent.ts` y `browser-intent.ts` desvían en el servidor hacia capacidades de Legacy y caen con P05 | `use-brisa-actions.ts:86-108`, `ui/` | P14 | `router.live` | M |

### H4 · M1 de principio a fin

| PR | Qué hace | Dónde | Depende | Bandera | Tam. |
|---|---|---|---|---|---|
| **P16 Email propio** | Remitente con dominio propio y firma (SPF, DKIM, DMARC). Plantilla HTML con texto alternativo. Herramienta `email_self`: destinatario fijado en el servidor, límite de envíos, contenido externo como texto. Una sola entrega por ejecución. Baja con un clic | `email.ts:16-66`, `runner/policy.ts`, `infra` DNS | P07 | `email.self` | M |
| **P17 Estado de rutina** | Documento por rutina: plan congelado, configuración, serie de mediciones, último informe y línea base. Migración de las reglas actuales. Las ejecuciones no aparecen como misiones. Modelo por `pickModel`. Tope de 0,50 $ por ejecución. *Corrección del 8-dic:* cambia el modelo, el tope y el contexto de cada ejecución, así que nace detrás de `routine.state` y primero en sombra (regla del plan) | `automation-types.ts:30-38`, `services.ts:434-441`, `routine-displays.ts:17` | P05 | `routine.state` | L |
| **P18 Desatendido** | Permisos concedidos al crear la rutina. Si hace falta preguntar, informa y sigue. Tres fallos seguidos pausan y avisan. Regla de recuperación tras una caída. Reparto de las ejecuciones de la misma hora. Herramientas mínimas: sin conectores no concedidos, sin publicar | `runner-service.ts:835,872`, `automations.ts` | P17 | `routine.unattended` | M |
| **P19 Medir** | Herramienta `pagespeed` en el broker: mediana de 3 pasadas, móvil y escritorio, datos de laboratorio y de campo por separado. Umbrales y alerta solo fuera del ruido | broker, `runner/tools` | P17 | `measure.pagespeed` (corrección: no tenía bandera y añade una herramienta al agente; sin sombra, porque solo lee) | M |
| **P20 Repos y accesos** | GitHub de solo lectura con GitHub App (workflows, releases). Almacén de secretos por usuario. Sesión de navegador guardada utilizable desde rutinas, con el acceso hecho una vez al crearla | conectores, `credential-vault.ts` | P18 | `github.read` (corrección: añade una herramienta al agente; sin sombra, porque solo lee) | L |

### H5 · M2 de principio a fin

| PR | Qué hace | Dónde | Depende | Bandera | Tam. |
|---|---|---|---|---|---|
| **P21 Apps locales** | Plantilla con datos en el navegador. Política de la vista previa y del sitio publicado que permita almacenamiento (`web-policy.ts:13-17`). Publicación en dev19 (`sites_domain` hoy es `null`). Verificador que **usa la app**: añade un gasto, recarga, comprueba. *Corrección del 8-dic:* la bandera gobierna la guía y la verificación como app; la política de los sitios publicados va sin bandera (endurece: antes no tenían ninguna). Guardar en el navegador exige un origen por app, así que publicar en dev19 necesita un subdominio (`sites_domain`); en dirección compartida la app va en caja de arena y no guarda | `runner/templates/web`, `services/projects`, `verify-project.ts` | P08 | `apps.publish` | L |
| **P22 Nexo Data** | Backend gestionado por app: colecciones, acceso de usuarios (solo el dueño por defecto), tareas programadas, email a destinatarios verificados, clasificación con modelo a través de un proxy con tope. Aislamiento entre apps y frente a Nexo. Cuotas, exportación y borrado | pasarela pública de `services/projects` (no un servicio nuevo: ya sirve cada app en su origen) y API interna; `infra` | P21, P16 | `apps.data` | L×2 |
| **P23 Diseño** | Guía propia inspirada en los principios de Apple (claridad, contenido primero, profundidad, tipografía de sistema, objetivos de 44 pt). Bucle de capturas criticadas con visión y rúbrica. Escáner que impide fuentes y recursos de marca. *Corrección del 8-dic:* cambia al agente y bloquea entregas, así que va detrás de bandera y primero en sombra | `prompts/design.md`, `verify-project.ts:20` | P21 | `design.rubric` | M |
| **P24 Coste** | Presupuesto por perfil (`BUDGET_CENTS`). OK con la cifra antes de empezar si la estimación supera el tope del perfil **o 3 $** (`BUDGET_ASK_ABOVE_CENTS`); el OK autoriza lo estimado + 30 %. Nueva pregunta si la estimación se queda corta. Pausa con resumen de lo gastado. *Corrección del 8-dic:* sin el umbral de 3 $ M2 no preguntaba (≈ 5,9 $ estimados frente a 15 $ de tope de app), y M2-g y E-G1 lo exigen. Además cambia cuándo arranca el agente, así que va detrás de `budget.ok` y primero en sombra | `runner-service.ts:233`, atención nueva | P03 | `budget.ok` | S |

### H6 · Equipo de modelos

| PR | Qué hace | Dónde | Depende | Bandera | Tam. |
|---|---|---|---|---|---|
| **P25 Hilos** | Una sesión por hilo, resumen de traspaso, manifiesto de reanudación (hilo → sesión, modelo, intento, estado). `planTeam` y `pickModel` en vivo. Prompt y herramientas estables por modelo para aprovechar la caché. *Precisión del 8-dic:* `team.live` solo actúa con `broker.multi` encendida (el broker es quien respeta el modelo pedido); la verificación y la segunda opinión del resultado siguen en el verificador de P08, y la del plan (`plan2`) queda para después de P26 | `runner.ts`, `session.ts:66-74` | P08 | `team.live` | L |
| **P26 Campeones** | Comparativa en la batería: solo Opus frente a equipo, barrido de esfuerzo, Gemini 4 Neon y Carbon en sus papeles. Resultado en `evals/roles.json`, que `pickModel` lee como `overrides`. *Precisión del 9-dic:* los papeles con bucle se comparan por brazos de la batería, con una prueba de papeles por usuario; los de llamada única (extraer, redactar, segunda opinión) en un banco con nota objetiva. Ahí compiten Neon y Carbon, porque Gemini no puede llevar un bucle de agente. La segunda opinión del verificador lee su campeón. El archivo lo escribe el script, pero entra en el repo solo tras revisarlo | `evals/` | P25, P01 | — | M |
| **P27 Equipo en pantalla** | Sección Equipo en Ver progreso, con coste por hilo y por modelo (panel de coste, datos de P03). Ajustes › Calidad (Automática, Máxima, Ahorro) en lugar de los dos controles actuales. Fuera la etiqueta «Modelo:». *Precisión del 9-dic:* detrás de `team.ui`; el coste por modelo exige cobrar cada llamada con el modelo que respondió (antes, siempre el de la misión) | `ui/MissionProgress.tsx:24`, `Settings.tsx:38-57` | P25 | — | S |

### H7 · Salida

| PR | Qué hace | Tam. |
|---|---|---|
| **P28 Seguridad** | Tras leer datos privados en una sesión, la navegación y `web_fetch` quedan limitados a sitios ya vistos o piden OK. Batería de inyección en todos los canales. Modelo de amenazas del alojamiento de apps (dominio aparte, cookies, abuso) | M |
| **P29 Privacidad** | Caducidad de eventos, puntos de control y entregables. Exportar y borrar cubren los almacenes nuevos (títulos, embeddings, series, secretos, datos de apps). Confirmación de retención para Fable | S |
| **P30 Adjuntos** | XLSX y CSV legibles, tipo MIME guardado, clip siempre visible y también con la misión en marcha, 20 MB a almacenamiento, imagen con imagen de entrada | M |
| **P31 Experiencia** | Hallazgos C2–C7 de la auditoría, markdown completo, catálogo de textos de bloqueo, primer uso (zona horaria, email verificado, notificaciones en iPhone), accesibilidad de las superficies nuevas | M |
| **P32 Aceptación** | Batería completa L4–L8, rutina de 7 días reales, guion del dueño en iPhone, manuales de vuelta atrás y de incidencias | M |

Los PR de interfaz v2.1 pendientes (fichas 01–16) se intercalan por la sesión de frontend. No tocan el bucle del agente salvo V21-L y V21-M, que van **después** de P08 porque comparten puntos de control y esperas.

## 6 · Reglas para todos los PR

- **Nada de «hecho» sin verificador a favor.** Si no aprueba: escalar y, después, «Necesito algo».
- **Ninguna expresión regular decide el destino de un encargo.** Solo dan una pista instantánea.
- **Cada llamada a un modelo** lleva modelo y esfuerzo explícitos, pasa por la lista permitida y deja su registro con coste.
- **Nunca se reanuda una sesión con otro modelo.** El cambio de modelo es siempre un hilo nuevo con traspaso escrito.
- **Email sin OK solo al propio usuario**, con el destinatario fijado en el servidor. Pagar, publicar, borrar y enviar a terceros, siempre con OK.
- **Todo dato nuevo** nace con usuario propietario, caducidad y ruta de exportación y borrado.
- **Cada PR que toca el agente** se despliega en dev19 y pasa su parte de la batería real antes de fusionar. Regresión máxima: 5 puntos de aciertos o 20 % de coste por acierto.
- **Sombra antes que vivo** en verificador, enrutador y equipo.
- Los hilos en paralelo no entran en esta versión: el Runner es un solo proceso por misión.

## 7 · Datos existentes

- Misiones de Legacy: solo lectura, con «continuar como misión nueva» (llevan objetivo y resultado como contexto). No son candidatas del enrutador.
- Reglas de rutina actuales: migración única al documento de estado de P17.
- Ajustes guardados (`quality`, `provider`, `vertexModel`): pasan a Calidad Automática, Máxima o Ahorro.
- Presupuesto fijo al crear la misión: pasa a depender del perfil.

## 8 · Decisiones que necesito de ti

Cada una lleva el valor que se aplicará si no dices nada.

1. **Fuente de precios reales para viajes (M3).** Las webs de reservas bloquean el acceso automático y el precio depende de fechas y personas. Opciones: una API de pago (búsqueda de hoteles de Google a través de un proveedor, Amadeus o la API de Booking) o quedarse en precios orientativos con enlaces. *Por defecto: orientativo y etiquetado así, más navegador en vivo cuando pidas confirmar una opción concreta. La API se añade cuando la apruebes.*
2. **Remitente de los emails de Nexo.** Hace falta un dominio para enviar con firma. *Por defecto: un subdominio que tú indiques, con proveedor transaccional. Si no hay dominio, se envía con tu cuenta de Gmail conectada y solo a ti.*
3. **Clasificación de gastos en la app (M2).** ¿Con modelo (más precisa; coste por uso a tu cargo, con tope) o con reglas? *Por defecto: modelo con tope de 1 $ al mes por app y reglas como reserva.*
4. **Residencia y retención.** Claude en Vertex se llama por el extremo `global`. Fable 5.2 exige retención de 30 días. ¿Es aceptable para tus datos? *Por defecto: sí en dev19, por ser uso personal. Se revisa antes de abrirlo al equipo.*
5. **Cuota de Fable y alta de Sonnet en dev19.** ¿Lo pides tú o lo solicito con la cuenta de servicio si tiene permiso? *Por defecto: lo pides tú. El plan funciona mientras tanto con Opus, Haiku y Gemini 4.*
6. **Topes de gasto.** *Por defecto: 1,50 $ un encargo sencillo, 3 $ uno de varios pasos, 15 $ una app, 0,50 $ cada ejecución de rutina y 150 $ al mes en total.*
7. **¿Puede Nexo pagar o reservar?** *Por defecto: nunca introduce datos de pago. Llega hasta el último paso, te pide el OK con importe y botón exacto, y el pago lo haces tú con «Entrar yo».*
8. **Sitios y repos privados (M1).** ¿Tu web necesita acceso con usuario? ¿El repo es privado? *Por defecto: se soportan ambos (P20), pero M1 se acepta primero con web pública y repo público.*

Fuera de alcance por ahora: altas de usuarios, planes y facturación, consola de administración y gobierno del equipo. Se diseñan cuando decidas abrirlo.

## 9 · Riesgos

| Riesgo | Señal | Respuesta |
|---|---|---|
| El Runner en la nube falla de formas no vistas (nunca se ha probado) | Línea base de P01 por debajo de Legacy | H1 no avanza hasta igualarla; Legacy sigue disponible con bandera |
| El equipo de modelos cuesta más y no mejora a «solo Opus» | Comparativa de P26 | Se queda Opus como ejecutor único, con verificador y segunda opinión; el equipo solo donde gane |
| Sin fuente de precios, M3 no pasa de «orientativo» | Variante M3-b por debajo del 90 % | Decisión 1 |
| Fable sin cuota | 429 persistente | Opus con esfuerzo `xhigh` en plan; Gemini 4 Carbon como segunda opinión |
| Nexo Data crece demasiado | P22 pasa de dos semanas | Aceptar M2 con datos locales (P21) y publicar el backend después |
| Inyección en rutinas desatendidas | Batería S-1 y S-2 | Herramientas mínimas y contenido externo como texto |
