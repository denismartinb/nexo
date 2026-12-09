# P26 · Campeones por papel en dev19

Prompt para la sesión local de Claude Code de Denis, con su `gcloud`. Tiene dos partes con topes distintos:
- **Parte A: tope de 2,50 $.** Cabe en lo libre.
- **Parte B: no la corras sin el OK de Denis en la conversación con la sesión de la nube.** Supera lo libre de los 80 €.

Avisa antes de superar cualquiera de los dos topes.

## Contexto

La rama `claude/zealous-mayer-ptvxdx` trae los campeones por papel:
- `evals/roles.json` está validado (`parseRoles`). Hoy va **sin medir** (`measuredAt: null`), así que no cambia nada.
- La API lo lee al arrancar y lo manda al Runner. `pickModel` lo usa como `overrides`: el campeón va primero y los priores quedan detrás de reserva. Solo actúa con `team.live` encendida. Si el archivo no es válido, la API registra `roles.invalid` y siguen los priores.
- **Prueba de papeles por usuario:** `PUT /v1/me/roles/trial {arm, roles, ttlHours≤72}` (solo el dueño), `GET /v1/me/roles` y `DELETE /v1/me/roles/trial`. Gana a los campeones papel a papel y caduca sola (12 h por defecto).
- La segunda opinión del verificador usa al campeón de `second_opinion` si es Gemini y está disponible, y solo con `team.live` en `on`. Si no, usa Carbon como siempre.

Dos scripts:
- `evals/v22/roles-bench.mjs`: papeles de **llamada única** (extraer, redactar y segunda opinión). Compara Gemini 4 Neon, Hydrogen y Carbon con Haiku y Opus. La nota es objetiva:
  - **Extraer:** acierto campo a campo contra el inventario del sitio de hoteles.
  - **Redactar:** la misma comprobación de M3 que la batería.
  - **Segunda opinión:** V-D1/V-D2, contando solo la capa de Gemini.
  - Las llamadas a Claude se reutilizan entre candidatos.
- `evals/v22/roles-run.mjs`: **brazos de la batería** P01. Cada brazo pone sus banderas y su prueba de papeles para el usuario de la batería, corre los casos y lo deshace al acabar, aunque falle. Brazos:
  - `sin-equipo`;
  - `equipo` (priores);
  - `solo-opus`;
  - `opus-low|medium|high|xhigh`;
  - `sin-verificador`.
  Elige los campeones por calidad: aciertos, luego menos «Hecho» falsos, luego juez. El coste solo desempata.

En dev19 solo responden Opus, Haiku y Gemini 4 (`global`). Sonnet y Fable no.

No toques ramas, PR ni despliegues `devin/*` ni `v21-r*`.

## A · Banco de llamada única, sin despliegue (≈ 2 $)

Hace falta `npm ci` en `evals` y en `services/runner`, como para `verifier-run.mjs`.

```bash
EVAL_GCP_PROJECT=mov-dev19 EVAL_BUDGET_USD=2.5 EVAL_REPS=3 EVAL_BENCH=extract,write,second_opinion node evals/v22/roles-bench.mjs
```

Escribe `bench-report.json` (con `champions`) y `bench-report.md` en `evals/v22/out/bench-<fecha>`. Si se corta por tope, dilo y pega hasta dónde llegó.

Pega:
- `bench-report.md` entero: candidato, calidad, peor repetición, errores, $ por llamada y ms.
- De cada candidato que no sea perfecto, 2 o 3 fallos de `rows` (`wrong` en extraer; `why` y `excerpt` en redactar).
- En segunda opinión: `caught`/`defects` y `falseRejects`/`correct` de Carbon y de Neon, y cuántos veredictos fueron ilegibles.
- El gasto total.

## B · Brazos de la batería (solo con OK de Denis)

Estimación con el coste medio de la tanda 1c (unos 0,40 $ por misión de M3):

| Opción | Brazos | Casos × rep. | Misiones | Coste |
|---|---|---|---|---|
| Mínima | `equipo`, `solo-opus`, `sin-equipo` | M3-a, M3-e, M1-h × 1 | 9 | ≈ 4 $ |
| Recomendada | lo mismo | × 2 | 18 | ≈ 8 $ |
| Con barrido | + `opus-low`, `opus-high` | × 2 | 30 | ≈ 13 $ |

1. Despliega API, callbacks, Runner y broker de la rama. La API lleva `evals/roles.json` en la imagen.
2. Corre la batería por brazos con el informe de A:

```bash
EVAL_API_URL=… EVAL_TOKEN=… EVAL_FIXTURES=… EVAL_GCP_PROJECT=mov-dev19 EVAL_BUDGET_USD=<tope acordado> \
EVAL_ARMS=equipo,solo-opus,sin-equipo EVAL_CASES=M3-a,M3-e,M1-h EVAL_REPS=<1|2> \
EVAL_BENCH=evals/v22/out/bench-<fecha>/bench-report.json node evals/v22/roles-run.mjs
```

3. Al acabar, comprueba con `GET /v1/me/flags` y `GET /v1/me/roles` que las banderas volvieron a como estaban y que no queda prueba de papeles.

Pega:
- `roles-report.md`.
- El `roles.json` propuesto. **No lo copies a `evals/roles.json`**: lo decide la sesión de la nube con Denis.
- Por brazo: los `model.call` agregados por modelo y esfuerzo, para ver que cada brazo usó lo que debía.
- Los «Hecho» falsos.
- El gasto.

## Al acabar

Revoca credenciales, o mantenlas si sigues con P19/P20, como acordaste. Si B corrió, deja `team.live` en `shadow` para Denis.

## Qué quiero recibir

- **A:** `bench-report.md`, los fallos de muestra, el desglose de la segunda opinión y el gasto.
- **B (si hay OK):** `roles-report.md`, el `roles.json` propuesto, los `model.call` por brazo y el gasto.
