# Funcionalidades v2.1 · índice

Cada ficha tiene la misma estructura:

1. **Qué es**: una frase.
2. **Experiencia**: lo que el usuario ve y hace, paso a paso, con estados, textos literales, gestos, animaciones, vacíos y errores. **Es la parte que hay que igualar.**
3. **Medidas**: valores exactos que no están en `SPEC-V2.md` (si no se dicen, valen los de SPEC-V2 §1).
4. **Cómo desarrollarlo**: PR, componentes de frontend (ruta en el repo), backend (servicios, herramientas del agente, datos, API, eventos), librerías y orden de pasos.
5. **Aceptación**: lo mínimo para dar el PR por bueno (se suma a `ACEPTACION.md`).
6. **Referencias**: capturas y archivo fuente.

| # | Funcionalidad | PR | Capturas |
|---|---|---|---|
| 01 | [Liquid Glass y sensación nativa](01-liquid-glass-y-nativo.md) | V21-A | `flujos/12-liquid-glass.png` |
| 02 | [Inicio: «Necesita tu OK» accionable](02-inicio-necesita-tu-ok.md) | V21-B | `pantallas/Inicio-*.png` |
| 03 | [Pestañas Inicio · Misiones y lista de misiones](03-pestanas-y-lista-de-misiones.md) | V21-B | `pantallas/Misiones-*.png` |
| 04 | [Misión sin subagentes: los 4 niveles](04-mision-niveles.md) | V21-C | `flujos/01…06`, `pantallas/Mision-*.png` |
| 05 | [Fichas (plantillas de misión)](05-fichas.md) | V21-D | `flujos/03`, `05`, `06` |
| 06 | [Borde vivo](06-borde-vivo.md) | V21-E | `flujos/13-borde-vivo.png` |
| 07 | [Rutinas: de misión a rutina y aviso en el borde](07-rutinas-v21.md) | V21-E | `flujos/05`, `13`, `14` |
| 08 | [Visor de artefactos común](08-visor-de-artefactos.md) | V21-F | `flujos/07`, `09`, `10`, `11` |
| 09 | [PDF bien maquetado](09-pdf.md) | V21-G | `flujos/07`, `08` |
| 10 | [Documento online colaborativo](10-documento.md) | V21-H | `flujos/09` |
| 11 | [Hoja de cálculo](11-hoja.md) | V21-I | `flujos/10` |
| 12 | [Lienzo en vivo](12-lienzo.md) | V21-J | `flujos/11` |
| 13 | [Galería de salidas en la conversación](13-galeria-de-salidas.md) | V21-K | `flujos/15`, `14`, `16` |
| 14 | [Lo que se retira de v2](14-retirado.md) | V21-C | — |
| 15 | [Misiones largas (horas o días)](15-misiones-largas.md) | V21-L | `flujos/17-mision-larga.png` |
| 16 | [Misiones en una web: navegador en directo y toma de control](16-navegador-en-vivo.md) | V21-M | `flujos/18-mision-web-navegador.png`, `actual/*` |
| 17 | [Enrutador de Inicio y equipo de modelos](17-enrutador-y-equipo.md) | V22-3, V22-4 | `auditoria/01-e2e-tres-misiones.png` · contrato `packages/contracts/src/router.ts` |

Orden recomendado: A → B → C → D → E → **L** → **M** → F → G → H → I → J → K (L va justo después de E porque cambia el bucle del agente a turnos con checkpoints; cuanto antes, menos se rehace). A, B y F no dependen del backend nuevo y se pueden empezar en paralelo con C.

Glosario que se usa en todas las fichas:

| Término | Significa |
|---|---|
| **Principal** | El agente con el que habla el usuario. El único que escribe en el hilo. |
| **Subagente** | Trabajador interno del backend (subagente del Claude Agent SDK). **Nunca se nombra en la interfaz.** Se presenta como sección o paso. |
| **Sección** | Bloque de una ficha («Vuelos», «Hotel»). La rellena un subagente. |
| **Paso** | Fila de un plan («Buscar vuelos»). Lo ejecuta un subagente o el principal. |
| **OK** | Aprobación con importe y condiciones (`AttentionItem` `approval`). |
| **Elección** | Pregunta con opciones (`decision`). |
| **Necesito algo** | Bloqueo que el usuario puede desbloquear: subir un archivo, dar acceso, responder (`blocker`). |
| **Artefacto** | Resultado con versiones que se abre a pantalla completa: informe, PDF, documento, hoja, lienzo, web. |
