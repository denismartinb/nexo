# 14 · Lo que se retira de v2

| De v2 | Estado en v2.1 | Sustituto |
|---|---|---|
| Pantalla **Subagentes** (`/m/:id/subagentes`) — SPEC-V2 §6.1–6.4 | **Retirada** | Tarjeta de plan (ficha 04) o ficha (ficha 05) |
| **Detalle de subagente** de solo lectura (`/m/:id/subagentes/:sid`) — SPEC-V2 §6.5 | **Retirada** | Tocar un paso o una sección lo despliega en sitio |
| Botón de cabecera con avatares apilados «5» en Misión — SPEC-V2 §5.1 | **Retirado** | Píldora «Ficha» o menú «⋯» |
| Tarjeta de delegación con «Ver subagentes» — SPEC-V2 §5.2 | **Cambia** | Tarjeta de plan que se actualiza en sitio, con pasos desplegables |
| Pestaña **Chats** y ruta `/chats` — SPEC-V2 §4 | **Cambia** | Pestaña **Misiones** y `/misiones` con filtros (ficha 03) |
| Píldora activa negra en la navegación — SPEC-V2 §1.8 | **Cambia** | Lente de vidrio (ficha 01) |
| Pie del compositor «Nexo pasa tus indicaciones a los subagentes» | **Cambia** | «Pídele cambios cuando quieras» |
| Coste visible en Subagentes (PREGUNTAS v2 §10) | **Cambia** | Solo en Ajustes › Gasto mensual |
| Mosaico de Inicio: «2 subagentes activos · 40 min» | **Cambia** | «3 de 6 pasos · 40 min» |

**No se retira en el backend**: `Subagent`, `delegate`, `instruct_subagent`, `stop_subagent`, `submit_for_review`, los eventos `subagent.updated` y el registro por subagente siguen existiendo (sirven para Gasto, depuración y el registro detallado opcional de Ajustes › «Mostrar el registro detallado», pensado para usuarios avanzados y desactivado por defecto).

Redirecciones obligatorias: `/chats` → `/misiones`; `/m/:id/subagentes*` → `/m/:id`.

`capturas/pantallas/` ya no incluye Subagentes ni Hilo. Sus fuentes siguen en `fuente/retirado/` solo como referencia histórica: **no implementarlas**.
