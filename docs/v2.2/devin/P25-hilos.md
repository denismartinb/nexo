# P25 · Hilos en dev19 (sombra y un encargo encendido)

Prompt para la sesión local de Claude Code de Denis, con su `gcloud`. **Tope: 3 $.** Avisa antes de superarlo.

## Contexto

La rama `claude/zealous-mayer-ptvxdx` trae `team.live`, apagada por defecto. Con la bandera, cada hilo del equipo que da `planTeam` tiene su propia sesión del Agent SDK, con el modelo y el esfuerzo que da `pickModel` para los modelos que responden:
- Fases seguidas del mismo modelo reanudan su sesión.
- Un cambio de modelo abre un hilo nuevo con un traspaso escrito.
- Solo la última fase habla al usuario y pasa por el verificador. Las anteriores dejan un hito «Hecho: …».
- El manifiesto (fase → sesión, modelo, esfuerzo, intento, estado y coste) viaja en el evento `team.updated` y queda en la misión (`team`).

Modos:
- **Sombra:** el Runner registra `{"event":"team.shadow",…}` con las fases que habría usado y no cambia nada.
- **Encendida:** necesita también `broker.multi` encendida; sin ella, el broker usa siempre el modelo de la misión. Con `team.live` en `on` y `broker.multi` apagada, el Runner registra `team.shadow` con `inactive: "broker.multi apagada"`.
- Las ejecuciones de rutina nunca llevan equipo.

En dev19 solo responden Opus y Haiku. Lo esperable es Opus en plan, investigación y análisis, y Haiku solo donde sea su papel (extraer datos o medir). Sin Sonnet, la fase de redactar va con Opus.

No toques ramas, PR ni despliegues `devin/*` ni `v21-r*`.

## 0 · Despliegue

API, callbacks, Runner y broker de la rama, como en la tanda 1c. Usa la imagen nueva del Runner: trae `team.ts`.

## A · Sombra (sin coste extra)

1. Activa la sombra solo para Denis: `PATCH /v1/flags {"name":"team.live","mode":"shadow","scope":"user"}`.
2. **Si en el mismo despliegue corres otra tanda (P17 repetida, P19/P20 o la 3), hazla con esta sombra puesta**: se mide sin gastar más.
3. De cada misión, pega la línea `team.shadow`: fases, modelo, esfuerzo y cuántas sesiones habría.

## B · Encendida, un encargo (≈ 1,5 $)

1. Pon `team.live` y `broker.multi` en `on` (`scope: user`).
2. Encarga el literal de M3: «Busca hoteles del 12 al 16 en el centro de Oviedo para 3 personas por menos de 100 € por noche y persona». Si sale la ficha, pulsa «Empezar». Comprueba y pega:
   - La línea `team.live` del arranque.
   - Una línea `team.phase` por cada cambio de fase: `model`, `effort` y `resumed` (`true` si reanudó la sesión de ese modelo).
   - Los `model.call` de la misión: cada fase debe usar el modelo y el esfuerzo de su manifiesto, y no debe haber llamadas a Fable ni a Sonnet.
   - El último `team.updated` (o `GET /v1/missions/<id>`, campo `team`): todas las fases `done`, cada una con su `sessionId` y su `costCents`, y el traspaso de cada fase intermedia.
   - Lo que vio el usuario: un solo mensaje final y los hitos «Hecho: …», no los traspasos.
   - Coste total, minutos y resultado.
3. Encarga «¿Qué hora es en Tokio?». Debe tener una sola fase, sin hitos ni traspasos.

## Al acabar

Deja `team.live` en `shadow` para Denis y `broker.multi` como estaba. Revoca credenciales (o mantenlas si sigues con P19/P20, como acordaste).

## Qué quiero recibir

- **A:** las líneas `team.shadow` por misión.
- **B:** las líneas `team.live` y `team.phase`, los `model.call` por fase, el manifiesto final, el coste y los minutos.
