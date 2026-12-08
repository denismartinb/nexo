# Encargo para Devin · tanda 3 · búsqueda, lectura con JavaScript, matriz de restricciones y precios (P09, P11, P12) en dev19

> **En espera:** lánzala solo cuando Denis lo diga, después del diagnóstico (`P01-diagnostico.md`) y de las correcciones que salgan de él. Reutiliza el despliegue `agente_v22_`. Tope de esta tanda: **10 $**
> (el total de 80 € —contado como 80 $— es de todas las tandas; la 1 tenía 10 $ y la 2, 8 $). Mismas reglas que la
> tanda 1 (`docs/v2.2/devin/P01-tanda-1.md`): no tocar r2–r4 ni `claude/*` ni `main`, no abrir PR, no cambiar código
> del producto, no reintentar casos en rojo, clave efímera borrada al final. Si algo cuesta más de lo previsto en una
> parte, para esa parte y sigue con la siguiente; no superes el tope total.

## 0 · Redespliegue

1. API, job del Runner y broker desde `claude/zealous-mayer-ptvxdx` (último commit o el que diga Denis), con la
   configuración de la tanda 1. Apunta el commit en NOTAS.
2. Entorno de pruebas (`evals/v22/fixtures`): redespliégalo; trae la ruta nueva `/hoteles-js` (el listado de hoteles
   pintado con JavaScript). Comprueba que `GET <FIXTURES>/hoteles-js/datos.json` devuelve 10 hoteles.
3. Navegador: la lectura con JavaScript es `POST /read` del `browser-worker` **no aislado** (`server.mjs`), al que la
   API llama con `NEXO_BROWSER_URL`. Mira si en dev19 existe ese despliegue y si la API `agente_v22_` tiene
   `NEXO_BROWSER_URL`.
   - Si existe: despliega la imagen de `services/browser-worker` de la rama en **ese mismo** despliegue (sin cambiar
     su red, identidad ni gVisor) y prueba `POST /read {"url":"<FIXTURES>/hoteles-js"}` con la identidad de la API:
     debe devolver `text` con «Hotel Brisa del Fontán».
   - Si no existe o no hay `NEXO_BROWSER_URL`: **no crees infraestructura**. Apúntalo en NOTAS y haz la parte B sin
     `web.render` (solo `extract.matrix`).

## Parte A · sonda de búsqueda (≤ 1 $)

```sh
npm ci --prefix services/runner && npm ci --prefix evals
GCP_SA_KEY_B64=<clave efímera> EVAL_GCP_PROJECT=mov-dev19 EVAL_BUDGET_USD=1 \
  node evals/v22/search-probe.mjs evals/v22/resultados/tanda-3/busqueda
```
5 consultas fijas con `VertexSearch` del Runner (Gemini 4 Hydrogen con pensamiento y `googleSearch`, reserva 2.5
Flash). Quiero saber: si Hydrogen responde con pensamiento y búsqueda a la vez o da 400 (`gemini.param_rejected`, o
`search.fallback` a 2.5 Flash); cuántas fuentes trae; si las redirecciones `vertexaisearch…/grounding-api-redirect`
se resuelven a la URL final (`unresolvedRedirects` debería ser 0 o casi); si la fecha de hoy va en la consulta; coste
y latencia por consulta.

## Parte B · en sombra (≤ 4 $)

1. Banderas globales: `PATCH /v1/flags` con `{"name":"web.render","mode":"shadow","scope":"global"}` (solo si el
   navegador está, ver 0.3) y `{"name":"extract.matrix","mode":"shadow","scope":"global"}`. Deja `broker.multi` y
   `verify.block` como estén al acabar la tanda 2 (deberían estar apagadas); apúntalo.
2. Con lo gastado hasta aquí en `EVAL_SPENT_USD` (tandas 1, 2 y parte A):
   `EVAL_CASES=M3-a,M3-js,M3-b,M3-c EVAL_REPS=1 EVAL_MISSION_CAP_USD=1 EVAL_BUDGET_USD=<gastado + 4>
   EVAL_OUT=evals/v22/resultados/tanda-3/sombra node evals/v22/run.mjs`
3. Recoge de Cloud Logging, para esas misiones: `flag.shadow` con `flag: web.render` (host, caracteres leídos,
   peticiones; nunca trae el texto), `extract.shadow` (candidatos estructurados por página), `search.fallback`,
   `gemini.param_rejected` y `model.call` de la búsqueda.

Lo esperado: en sombra el agente ve lo mismo que antes, así que **M3-js debería fallar** (el listado llega vacío) y
`flag.shadow` de `web.render` debería mostrar que el navegador sí lo leía (≈ 10 hoteles en el texto). Si M3-js
aprueba en sombra, cuéntame cómo (¿leyó `datos.json` directamente?).

## Parte C · encendido (≤ 4 $)

1. `{"name":"web.render","mode":"on","scope":"global"}` (si el navegador está) y
   `{"name":"extract.matrix","mode":"on","scope":"global"}`.
2. Los mismos casos con `EVAL_BUDGET_USD=<gastado + 4> EVAL_OUT=evals/v22/resultados/tanda-3/on`.
3. Recoge las llamadas a `offers_check` (en los eventos de la misión: `tool.completed` y el `section.updated` de la
   ficha si la hubo) y su resumen («N cumplen todo…»), además de los logs de B.
4. **Deja todo apagado:** `PATCH /v1/flags` con `"mode":null` para `web.render` y `extract.matrix`; compruébalo con
   `GET /v1/me/flags`. Borra la clave efímera.

## Qué quiero recibir

En tu rama `devin/p09-p11-tanda-3` (y pegado en el chat `NOTAS.md` y el `summary` de la sonda):
- `evals/v22/resultados/tanda-3/busqueda/search-probe.json`.
- `evals/v22/resultados/tanda-3/sombra/` y `on/`: `report.json`, `report.md` y los logs citados en JSONL.
- `evals/v22/resultados/tanda-3/NOTAS.md`:
  - commit desplegado, si el navegador existía y respondió `/read`, gasto por parte y acumulado con las tandas 1 y 2;
  - sonda: modelo que respondió en cada consulta, errores 400 y su mensaje, redirecciones sin resolver (pega 2 o 3
    URL de fuentes tal como salen);
  - por caso y modo (sombra / encendido): estado final, comprobadores en rojo, coste y tiempo; si se usó
    `offers_check`, cuántas ofertas y condiciones y si su «cumplen» coincide con los 5 hoteles elegibles del sitio
    de pruebas (Brisa del Fontán, La Lumbre, Calle Mayor 12, Patio de Comedias, Arco Viejo);
  - **M3-js encendido** debe encontrar los hoteles gracias a `/read`; si no, por qué (¿no llamó, `mode` distinto de
    `on`, error del navegador, tiempo?);
  - P12: en encendido, cuántos precios salen «verificado» y cuántos «orientativo» en cada caso (campo `preciosVerificados`
    y `precio.estado` del resultado de `offers_check`). En M3-a y M3-js deberían ser verificados los de los hoteles
    elegidos (la ficha del sitio de pruebas con fechas y personas muestra el importe); si salen orientativos, pega el
    `motivo`. Y si la respuesta final escribe «precio orientativo» donde toca;
  - M3-b (web real): cuántas páginas traían datos estructurados (`extract.shadow`) y si los precios citados se abren
    y coinciden;
  - latencia de `/read` (de `flag.shadow.ms` o de los tiempos de `web_fetch`).
- Salida de `gcloud iam service-accounts keys list` tras borrar la clave.
