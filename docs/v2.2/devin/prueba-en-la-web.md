# Prueba de Denis en la web de dev19 (despliegue de la rama con P24–P27)

**Ya desplegado el 9-dic por la sesión de la nube** (commit `6eb2a97`, banderas con `NEXO_FLAGS`; detalle en ESTADO, fila «Web»). Lo que queda es la prueba a mano de Denis (punto 2) y, al acabar, volver a dejar las banderas como estaban.

**Tope: 6 $** (unos 0,40 $ cada encargo de hoteles; una app, unos 5,90 $, así que la de M2 solo hasta la pregunta del coste). El despliegue en sí no gasta en modelos. Sale de la reserva de la tanda 3 (10 $ → 4 $). Avisa antes de superarlo.

No toques ramas, PR ni despliegues `devin/*` ni `v21-r*`.

## 0 · Despliegue

1. `git fetch origin claude/zealous-mayer-ptvxdx` y despliega el commit `a2b3e7a` (P24–P27). No uses commits posteriores: la sesión de la nube sigue subiendo trabajo a esa rama.
2. Despliega la API, los callbacks, el Runner, el broker y **la web** desde esa rama, como en la tanda 1c:
   - Cloud Build desde `git archive`.
   - Colecciones `agente_v22_`, `NEXO_ENGINE=runner` y misión de 150 ¢.
   - Sin `NEXO_FLAGS`: las banderas se encienden solo para Denis, en el paso 1.
   - Si alguna imagen no arranca, para y pega el error y la salida de `node scripts/check-images.mjs`.
3. Comprueba que `GET /v1/me/roles` devuelve `champions.measuredAt: null`: la imagen de la API lleva `evals/roles.json`.
4. Comprueba que la web de dev19 abre con la cuenta de Denis.

## 1 · Banderas para Denis

Usa `PATCH /v1/flags`, siempre con `scope: "user"`:

| Bandera | Modo | Qué verá Denis |
|---|---|---|
| `engine.runner` | `on` | Todo encargo nuevo va al Runner |
| `broker.multi` | `on` | Modelo y esfuerzo por llamada (lo necesita el equipo) |
| `team.live` | `on` | Un hilo por papel; hitos «Hecho: …» entre fases |
| `team.ui` | `on` | **Ver progreso › Equipo** y **Ajustes › Calidad** |
| `budget.ok` | `on` | Pregunta antes de un encargo caro («Esto costará unos … ¿Empiezo?») y pausa con resumen al llegar al tope |
| `dates.rule` | `on` | Fecha de hoy y supuestos en la ficha |
| `extract.matrix` | `on` | Comprobación de cada condición en ofertas (hoteles) |
| `verify.block` | `shadow` | Se registra qué habría decidido el verificador, sin bloquear |
| `router.shadow` | `shadow` | El enrutador registra su decisión |

Pega el resultado de `GET /v1/me/flags`.

## 2 · Qué conviene probar (lo hace Denis en la web)

Avísale de esta lista cuando termines el despliegue:
1. **Hoteles:** «Busca hoteles del 12 al 16 en el centro de Oviedo para 3 personas por menos de 100 € por noche y persona». Abre «Ver progreso» y mira la sección Equipo: una fila por fase con modelo, estado y coste, y el coste por modelo.
2. **Calidad:** en Ajustes › Calidad, cambia a «Ahorro» y repite un encargo corto. En Equipo debe salir Haiku en lugar de Opus. Después vuelve a «Automática».
3. **Una pregunta rápida:** «¿Qué hora es en Tokio?». Debe salir una sola fila, sin Fable.
4. **OK de coste (no gasta nada):** encarga el literal de la app de gastos (M2) y comprueba que pregunta «Esto costará unos … ¿Empiezo?». Responde «No, déjalo» si no quieres gastar unos 6 $.

## 3 · Durante la prueba

- Vigila el gasto con los `model.call` y avisa al acercarte al tope.
- Al acabar, pega:
  - por misión: los `model.call` agregados por modelo y esfuerzo (comprueba que el `model` de cada línea es el que respondió, no siempre el de la misión);
  - las líneas `team.live` y `team.phase`;
  - el gasto total.

## Al acabar

Deja las banderas como estaban, salvo que Denis diga otra cosa (lo normal es dejar en `shadow` `team.live` y `budget.ok`). Revoca credenciales, o mantenlas si sigues con P19/P20.
