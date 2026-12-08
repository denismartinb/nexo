# P24 · Coste en dev19 (sombra, OK previo y pausa con resumen)

Prompt para la sesión local de Claude Code de Denis (con su `gcloud`). **Tope: 2 $.** El OK previo y la cancelación no llaman a ningún modelo: la estimación es local. Solo gasta la misión de B (estimada en ≈ 1,40 $, con un tope de 3 $: si pasa de 2 $, párala y avisa). Avisa antes de superar el tope.

## Contexto

La rama `claude/zealous-mayer-ptvxdx` (el commit de P24 o uno posterior) trae `budget.ok`, apagada por defecto:

- **Sombra:** al crear cada misión se estima su coste por perfil con `planTeam`. Se registra `{"event":"budget.plan",…}` y, al terminar, `{"event":"budget.actual","ratio":…}`. No se pregunta nada y el tope sigue siendo el de siempre (5 $).
- **Encendida:**
  - El tope pasa a ser el del perfil: 1,50 $ un encargo sencillo, 3 $ uno de varios pasos y 15 $ una app.
  - Si la estimación supera el tope o los 3 $, la misión no arranca. Primero pregunta «Esto costará unos X $. ¿Empiezo?», con el reparto por fases, y se aplica como tope lo estimado + 30 %.
  - Al llegar al tope, la misión se para con un resumen de lo gastado (total, tope, estimación y gasto por modelo) y ofrece «Seguir hasta Y $» o «Parar aquí».

No toques ramas, PR ni despliegues `devin/*` ni `v21-r*`.

## 0 · Despliegue

Despliega la API de la rama como en la tanda de P05. Solo cambia la API; el Runner y el broker pueden quedarse como estén.

## A · OK previo sin gasto (E-G1, M2-g, primera mitad)

1. Activa la bandera solo para Denis: `PATCH /v1/flags {"name":"budget.ok","mode":"on","scope":"user"}`.
2. Crea una misión con el literal de M2: «Desarrolla una webapp que permita almacenar gastos personales, clasificarlos y enviar alertas por email. Diseña también la UX inspirada en la UI/UX de Apple». Comprueba que:
   - el estado es `waiting_user`, y en los eventos el primer `attention.requested` llega antes que cualquier `tool.started`;
   - el título lleva la cifra y el texto lleva el reparto por fases y el tope.
3. Pulsa «No, déjalo». La misión debe quedar `cancelled`, con coste 0 y sin ningún trabajo lanzado (pega `launchSeq`).

## B · Ratio real frente a estimado (M2-g, segunda mitad, barato)

Con la bandera en `on`, encarga: «Busca hoteles del 12 al 16 en el centro de Oviedo para 3 personas por menos de 100 € por noche y persona». Debe arrancar sin preguntar, con un tope de 3 $. Al acabar, pega la línea `budget.actual` y el `ratio`; el criterio es ≤ 1,3.

## C · Pausa con resumen (I-G1), sin forzar gasto

Llegar al tope a propósito costaría al menos 1,50 $ más, así que no lo fuerces: la pausa ya está probada en local con el modelo guionizado.

Si en esta tanda o en la 3 alguna misión se para por el tope, pega el título y el texto de la pregunta («He llegado al tope…» o «Mi estimación se quedó corta…», con el gasto por modelo). Después pulsa «Parar aquí» y comprueba que no gasta más.

## D · Sombra

Pon `"mode":"shadow"`, crea una misión cualquiera y pega su `budget.plan`, que debe tener `appliedCents: 500` y no preguntar.

## Al acabar

Deja `budget.ok` en `shadow` para Denis: el paso a `on` lo decide él después de ver los ratios de la tanda 3. Revoca las credenciales.

## Qué quiero recibir

- **A:** los eventos hasta la primera pregunta, el título y el texto de esa pregunta, y el estado final con su coste.
- **B:** las líneas `budget.plan` y `budget.actual`, el coste (`model.call`) y los minutos.
- **C:** solo si alguna misión se paró por el tope: `budget.paused`, la pregunta y lo que pasó tras «Parar aquí».
- **D:** la línea `budget.plan`.
