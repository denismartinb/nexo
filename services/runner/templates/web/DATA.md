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
