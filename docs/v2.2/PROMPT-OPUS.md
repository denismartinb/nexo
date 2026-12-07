# Mensaje de arranque para la sesión que implementa

Pégalo tal cual en un hilo nuevo de Claude Code sobre `denismartinb/nexo`.

---

Vas a implementar Nexo v2.2 en el repo `denismartinb/nexo`. El diseño, la auditoría y el plan ya están hechos y subidos; tu trabajo es construirlo PR a PR hasta dejar un producto terminado que yo pueda usar a diario.

**Punto de partida.** Todo está en la rama `claude/elegant-turing-xnzcp7`. Haz `git fetch origin claude/elegant-turing-xnzcp7` y crea tu rama de trabajo desde ahí (`main` está muy atrás, no partas de `main`). Esa rama contiene el código R4 de Devin más los PR 58 y 60, el paquete de diseño en `docs/v2.2/` y el contrato del enrutador ya dentro de `packages/contracts`.

**Lee antes de tocar nada, en este orden:** `CLAUDE.md` (mapa, comandos y reglas), `docs/v2.2/ESTADO.md` (qué está hecho), `docs/v2.2/PLAN-DE-ACCION.md` (los 33 PR, P00–P32) y `docs/v2.2/PLAN-DE-PRUEBAS.md`. Consulta `docs/v2.2/AUDITORIA-R2.md` y `packages/contracts/src/router.ts` cuando llegues a cada parte. Los números de línea de la auditoría son del tag r2: localiza por símbolo.

**Qué quiero conseguir.** Que estos tres encargos, escritos tal cual en Inicio, salgan bien y con calidad, y que el plan de pruebas lo demuestre:
- M1: «Accede todas las mañanas a mi web o a un repo, analiza unas métricas determinadas de performance y dame un email».
- M2: «Desarrolla una webapp que permita almacenar gastos personales, clasificarlos y enviar alertas por email. Diseña también la UX inspirada en la UI/UX de Apple».
- M3: «Busca hoteles del 12 al 16 en el centro de Oviedo para 3 personas por menos de 100 € por noche y persona».

Y dos comportamientos en cada mensaje de Inicio: primero decidir si ya hay una misión que trate de eso para seguir en ella; después decidir el modelo o el equipo de modelos óptimo (cada hilo del problema con el suyo). Priorizo que la tarea salga bien por encima del coste.

**Cómo trabajar.**
- Sigue el orden del plan: termina P00 y continúa con H0 y H1. Un PR del plan = una serie de commits coherente, con sus pruebas del plan de pruebas en verde y `ESTADO.md` actualizado en el mismo commit que lo cierra. Haz push al terminar cada uno.
- No abras pull requests en GitHub salvo que te lo pida. No toques las ramas, PR ni despliegues de Devin (`devin/*`, `v21-r*`).
- Lo que cambie el comportamiento del agente va detrás de bandera y primero en sombra, como dice el plan.
- Las ocho decisiones de `PLAN-DE-ACCION.md` §8 tienen valor por defecto: aplícalo y sigue. Pregúntame solo si algo te bloquea de verdad o cambia el alcance.
- Si al implementar ves que el plan se equivoca en algo, corrige el plan en el mismo commit y dime qué cambiaste y por qué. No lo sigas a ciegas.
- Sé honesto en el estado: «hecho» significa probado. Si algo queda a medias o no se pudo probar, dilo en `ESTADO.md`.

**Pruebas reales.** Lo que se puede probar en local (unitarias, integración con el modelo guionizado, e2e de Playwright) hazlo sin preguntar. Las pruebas contra dev19 (`mov-dev19`: Vertex, Firestore, Cloud Run) cuestan dinero y usan la cuenta de servicio del entorno (`GCP_SA_KEY_B64`): te autorizo a usarla para la batería del plan con un tope de **[PON AQUÍ EL TOPE, p. ej. 30 $]** en total; avísame antes de superarlo. Revoca la credencial al acabar cada tanda. En dev19 hoy responden Opus 5.5, Haiku 5.5 y Gemini 4 (solo `global`); Fable 5.2 no tiene cuota y Sonnet 5.5 no está activado, así que el código debe funcionar con lo que haya.

**Primer paso.** Lee lo indicado, comprueba que la base pasa sus pruebas, dime en cinco líneas qué vas a hacer en esta sesión y empieza por lo que falta de P00.
