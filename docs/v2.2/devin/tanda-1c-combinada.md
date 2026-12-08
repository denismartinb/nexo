# Tanda 1c · combinada en dev19: reserva caliente, línea base, verificador, enrutador, P16, P17 y P18

Prompt para la sesión local de Claude Code de Denis (con su `gcloud`), como la tanda 1b. **Tope de la tanda: 15 $.** Avisa antes de superarlo y para si un bloque se come el margen de los siguientes.

| Bloque | Qué | Tope | Detalle |
|---|---|---|---|
| A | Reserva caliente del Runner | 0,20 $ | `docs/v2.2/devin/reserva-caliente.md` |
| B | Línea base repetida (M1 y M3 ×1) | 7 $ | abajo |
| C | V-D1/V-D2 | 3 $ | abajo |
| D | Enrutador (U-R4 y U-R2) | 0,20 $ | abajo |
| E | P16 email propio | 1 $ | `docs/v2.2/devin/P16-email.md` |
| F | P17 rutinas con estado y P18 desatendidas | 2 $ | `docs/v2.2/devin/P17-rutinas.md` |
| | Margen | 1,60 $ | |

El orden importa: A antes que B (para que la línea base no mida arranques en frío) y B, C y D con todas las banderas apagadas, antes de encender las de E y F.

## 0 · Preparación

1. `git fetch origin claude/zealous-mayer-ptvxdx` y trabaja sobre el commit `6b586d7` de esa rama (lleva los arreglos de la tanda 1b, el broker con las rutas de P16 y P17 y P19 apagado; no uses commits posteriores). No toques ramas, PR ni despliegues `devin/*` ni `v21-r*`.
2. **IAP.** Antes de nada, Denis restaura en la consola el cliente OAuth propio de IAP de `nexo-v22-api` (Cloud Run → Seguridad → IAP), con el mismo ID y secreto que tenía. Comprueba que la web de dev19 abre con su cuenta. Para el driver, usa el mismo apaño que en la 1b (cliente de escritorio en `programmaticClients` solo de `nexo-v22-api` y proxy local con el ID token de Denis) y quítalo al acabar.
3. **Despliegue único** de API, callbacks, Runner y broker desde esa rama, igual que en la 1b (Cloud Build desde `git archive`, colecciones `agente_v22_`, `NEXO_ENGINE=runner`, misión 150 ¢, sin `NEXO_FLAGS`). **Sin apaño de `dates.ts`:** el Dockerfile ya lo copia. Si la imagen del Runner no arranca, para y pega el error (y la salida de `node scripts/check-images.mjs`).
4. **Tope diario:** pon `NEXO_RUNNER_DAILY_BUDGET_CENTS=2000` en API y callbacks durante la tanda y devuélvelo a 800 al acabar (en la 1b el día UTC ya venía gastado y todo se paraba en «Ampliar presupuesto»).
5. `GET /v1/me/flags`: todo en `off`, fuente `default`. Pégalo.

## A · Reserva caliente

Sigue `reserva-caliente.md` entero. Si Terraform quiere tocar algo más que los recursos de la reserva, **no apliques** y sigue con B (apuntando que los arranques en frío siguen sin cubrir). Si la reserva queda arriba, haz su medida (5 misiones cortas) y deja la reserva subida durante B.

## B · Línea base repetida

Igual que en la 1b, con las banderas apagadas:

```sh
EVAL_API_URL=<proxy local> EVAL_TOKEN=<si hace falta> EVAL_FIXTURES=<url de nexo-eval-fixtures> \
EVAL_GCP_PROJECT=mov-dev19 EVAL_BUDGET_USD=7 EVAL_SPENT_USD=0 EVAL_MISSION_CAP_USD=1.5 EVAL_REPS=1 \
EVAL_CASES=M3,M1 EVAL_OUT=evals/v22/resultados/tanda-1c node evals/v22/run.mjs
```

Esta vez **entra M3-js** (no la excluyas). Lo que más interesa:

- Cuántas misiones acaban en `failed` por rechazos del revisor de entrega y **por qué**: busca en Cloud Logging `"event":"delivery.rejected"` (lleva `attempt`, `problem` y `reason`) y `"event":"delivery.review_unreadable"`. Pega todas las líneas.
- Que el revisor sale en `model.call` con `effort: "medium"` (no `default`).
- Arranques: para cada Job, pod creado → contenedor en marcha, y si cayó en el nodo de la reserva.
- Para cada caso en rojo, una línea con tu lectura de la causa mirando los eventos de la misión.

## C · V-D1/V-D2

```sh
EVAL_GCP_PROJECT=mov-dev19 EVAL_BUDGET_USD=3 node evals/v22/verifier-run.mjs evals/v22/resultados/tanda-1c/verificador
```

Cambió el texto de los criterios y del verificador (solo lo pedido; un criterio que pide algo no pedido cuenta como cumplido), así que interesan las **dos** cifras: defectos detectados (≥ 90 %, la 1b dio 10/10) y correctas rechazadas (≤ 1 de 10, la 1b dio 2). Para cada rechazo de una correcta, pega los criterios escritos y el motivo.

## D · Enrutador

```sh
EVAL_GCP_PROJECT=mov-dev19 EVAL_BUDGET_USD=0.2 node evals/v22/router-run.mjs evals/v22/resultados/tanda-1c/enrutador
```

El plazo es ahora 3,5 s. Quiero: cuántos perfiles de Haiku corta el plazo (la 1b: 22 de 60), acierto de U-R4 con Haiku (objetivo ≥ 90 %) y de U-R2 con embeddings reales (continuaciones ≥ 80 %, fusiones erróneas), y las latencias (mediana, p95, máx.) del perfil y del embedding.

## E · P16 email propio

Sigue `P16-email.md` desde su paso 2 (el despliegue ya está hecho). Si Gmail no está conectado y no se puede conectar, sáltalo y dilo.

## F · P17 y P18

Sigue `P17-rutinas.md` desde su paso 2, incluido el paso 6 (desatendida). Necesita `email.self` encendida para Denis (queda así tras E si fue bien).

## Al acabar

- Banderas: `routine.state` y `routine.unattended` en `shadow` para Denis; `email.self` encendida para Denis solo si E fue bien. El resto apagadas. Pega `GET /v1/me/flags`.
- Ninguna rutina activa en `agente_v22_` salvo las que dejes a propósito (dilo).
- Tope diario de vuelta a 800; `programmaticClients` sin el cliente de escritorio; sin claves ni tokens locales.
- La reserva caliente se queda con su horario (8:00–23:00).

## Qué quiero recibir

En una rama `local/p01-tanda-1c` (no toques `claude/*`) y en el chat, `evals/v22/resultados/tanda-1c/NOTAS.md` con:

1. Commit, digests de las imágenes, revisiones y configuración (sin secretos).
2. Por bloque: lo que pide su sección o su archivo, y el gasto.
3. `report.json`/`report.md` de B, `verifier-report.*` de C y el informe de D.
4. La comparación con la 1b: aprobados de B, rechazos del revisor, V-D1/V-D2, cortes del enrutador y arranques en frío.
5. Gasto total, desglosado como en la 1b, y cualquier 4xx/5xx de `/internal/runner/*` con su cuerpo.

## Qué no hacer

- No cambiar el código del producto para que pasen los casos ni reintentar casos en rojo. Si algo del repo impide medir, apáñalo solo en la construcción, dilo y pon el diff en NOTAS (como `dates.ts` en la 1b).
- No abrir PR ni tocar `claude/*`, `main`, `devin/*` ni los despliegues r2–r4.
