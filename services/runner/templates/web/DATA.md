# Datos en el navegador

Si la app guarda datos de la persona (gastos, tareas, notas…), usa `src/lib/store.ts`; no llames a `localStorage` directamente.

- `createStore({ app: 'gastos', version: 1, initial: { gastos: [] } })`. Al cambiar la forma de los datos, sube `version` y añade `migrations[n]`. Nunca borres datos al actualizar.
- Si `store.persistent` es `false` (vista previa privada o dirección compartida), muestra un aviso visible: «Vista previa: los datos no se guardan al recargar». La app debe funcionar igual, en memoria.
- Ofrece **Exportar** (`exportJson`, descarga de un `.json`) y **Borrar mis datos** (`clear`, con confirmación). Los datos solo están en este navegador: dilo en la interfaz.
- Sin servidores externos: `fetch` solo a la propia app. Nada de claves ni secretos en el cliente.
- **Recorrido de uso obligatorio:** escribe `nexo-flow.json` en la raíz del proyecto con lo que haría una persona: crear un dato, **recargar** y comprobar que sigue ahí. El verificador lo ejecuta en un navegador real con los nombres accesibles de tus controles:

```json
{ "steps": [
  { "fill": "Concepto", "value": "Café" },
  { "fill": "Importe", "value": "2,50" },
  { "select": "Categoría", "value": "Comida" },
  { "click": "Añadir gasto" },
  { "expect": "Café" },
  { "reload": true },
  { "expect": "Café" },
  { "expect": "2,50" }
] }
```

Etiqueta cada control con `<label for>` o `aria-label` (un `<select>` dentro de su `<label>` suma la opción elegida al nombre): el recorrido los busca por su nombre exacto.

Pasos admitidos: `fill` (etiqueta y `value`), `select` (etiqueta y `value`), `check` (etiqueta), `click` (nombre del botón o enlace), `reload`, `expect` y `expectNot` (texto visible). Debe haber un `reload` y al menos un `expect` después.

## Datos en el servidor (Nexo Data)

Solo si las instrucciones de la misión dicen que Nexo Data está disponible. Úsalo cuando la persona quiera ver sus datos en otro dispositivo, compartir la app con alguien, recibir avisos por email o clasificar automáticamente. Si no, basta con `store.ts`.

- Escribe `nexo-data.json` en la raíz del proyecto (junto a `nexo-flow.json`). El verificador lo valida y la publicación lo usa para crear el backend:

```json
{ "version": 1,
  "collections": { "gastos": { "label": "Gastos" }, "ajustes": {} },
  "classify": { "collection": "gastos", "text": "concepto", "target": "categoria",
    "labels": ["Comida", "Transporte", "Casa", "Ocio", "Otros"],
    "rules": { "Comida": ["super", "mercado", "restaurante"], "Transporte": ["metro", "taxi", "gasolina"] } },
  "tasks": [
    { "id": "umbral-mes", "kind": "threshold", "collection": "gastos", "sum": "importe", "date": "fecha", "period": "month",
      "above": { "collection": "ajustes", "id": "umbral", "field": "valor" }, "subject": "Has superado tu límite del mes", "unit": "€" }
  ] }
```

- Colecciones: hasta 8, nombres en minúsculas. Cada persona solo ve lo suyo. Un apunte es un objeto JSON de hasta 16 KB; `id`, `createdAt` y `updatedAt` los pone el servidor. Fechas como `"2026-12-08"`.
- Tareas: `threshold` avisa por email **una vez por periodo** (`day`, `week`, `month`) cuando la suma de `sum` supera `above` (un número o un apunte que la persona puede cambiar en la app, como `ajustes/umbral`); `digest` manda un resumen del periodo anterior a la `hour` indicada. El texto del email lo compone el servidor con las cifras: la app no envía correos libres ni a otras direcciones.
- Clasificación: `classify(texto)` devuelve una de las `labels` (con modelo y, si no se puede, con tus `rules`). Muestra la sugerencia y deja que la persona la cambie.
- En el código usa `src/lib/data.ts`: `const data = createData({ app: 'gastos', collections: ['gastos', 'ajustes'] })` y empieza por `await data.status()`:
  - `server`: datos en el servidor; muestra el email y «Cerrar sesión».
  - `login`: pantalla de acceso con email → «Enviar código» → código de 6 cifras → «Entrar». Explica que solo entran las personas a las que el dueño dio acceso.
  - `local` (vista previa): funciona en este navegador con el mismo código; muestra «Vista previa: los datos no se guardan al recargar» si `persistent` es `false`.
- Mantén **Exportar** (`exportJson`) y **Borrar mis datos** (`eraseMe`, con confirmación).
- El recorrido `nexo-flow.json` se ejecuta en la vista previa (modo `local`): debe crear, recargar y comprobar igual que antes.
