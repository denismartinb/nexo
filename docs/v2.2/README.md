# Nexo v2.1 · Paquete para Devin

Interfaz v2.1 de Nexo (sobre el diseño Brisa): una sola voz (sin subagentes a la vista), Liquid Glass, borde vivo cuatro artefactos editables (PDF, documento, hoja y lienzo) misiones que duran horas o días y misiones en una web con navegador en directo y toma de control.
Lienzo de diseño original: https://claude.ai/artifact/NqRovNPrrn2McTkUJtnngK

| Archivo | Qué es |
|---|---|
| `AUDITORIA-R2.md` | **Nuevo.** Auditoría crítica del corte `fable-v21-r2-2026-12-07`: e2e, hallazgos con archivo:línea, enrutador de misión y modelos, y primer plan v2.2 (sustituido por `PLAN-DE-ACCION.md`) |
| `PLAN-DE-ACCION.md` | **Plan de construcción v2.2**: decisiones, estado real medido en dev19, arquitectura de destino, 8 hitos y 33 PR con dependencias, banderas y tamaño |
| `PLAN-DE-PRUEBAS.md` | **Plan de pruebas v2.2**: 9 capas, casos por encargo (M1, M2, M3), qué prueba cada PR y criterios de salida |
| `PROMPT-DEVIN.md` | Mensaje para pegar a Devin: contexto, orden de trabajo y reglas |
| `PLAN-DE-TRABAJO.md` | **Empieza aquí para implementar**: los 18 PR en orden, dependencias, qué entrega cada uno y la definición de hecho |
| `funcionalidades/` | **Nuevo en v2.1.** 17 fichas, una por funcionalidad: experiencia detallada + cómo desarrollarla. Empieza por `00-INDICE.md` |
| `SPEC-V2.md` | Pantallas y componentes base: medidas, tokens y comportamiento (algunas secciones sustituidas: ver nota al principio) |
| `FUNCIONALIDADES.md` | Backend v2: principal + subagentes internos, rutinas y resultados, recordatorios, artefactos versionados, perfil |
| `contracts/v2.ts` · `contracts/v21.ts` · `contracts/router.ts` | Tipos y funciones puras compartidas (v21 amplía v2; `tsc --strict`) |
| `tokens-v2.css` | Color de las 6 combinaciones (Brisa, Grafito, Musgo × claro/oscuro) + vidrio y borde vivo |
| `ACEPTACION.md` | Pruebas visuales (36 pantallas + 16 flujos), e2e, accesibilidad, rendimiento y unitarias |
| `PREGUNTAS-ABIERTAS.md` | Decisiones pendientes, cada una con valor por defecto |
| `capturas/pantallas/` | Referencia pixel perfect: `{Pantalla}-{paleta}-{modo}.png`, 390 px de ancho, 1× (6 pantallas × 6 temas) |
| `capturas/flujos/` | 18 láminas de experiencia: los 6 tipos de misión, misiones largas, misiones en una web, los 4 artefactos, PDF A4, Liquid Glass, borde vivo y galerías |
| `capturas/actual/` | Capturas de la app hoy (misión en una web) con los problemas que corrige la ficha 16 |
| `capturas/v2-anteriores/` | Capturas de la v2 original, solo como histórico |
| `fuente/` | Artboards del prototipo (`.dc.html`) con los estilos exactos; `fuente/retirado/` = pantallas que **no** se implementan |

Pantallas (captura → fuente → ruta):
Inicio `Main` `/` · Misiones `Chats` `/misiones` · Misión `Mision` `/m/:id` · Perfil `Perfil` `/perfil` · Editar rutina `Rutina` `/rutinas/:id` · Artefacto (informe) `Informe` `/a/:id`.
Láminas de experiencia → `fuente/Rec-*` (misiones, incluidas `Rec-6-Larga` y `Rec-7-Navegador`), `fuente/Art-*` (artefactos), `Liquid-Glass`, `Borde-vivo`, `Galeria-*`.

Retirado respecto a v2: pantallas Subagentes y detalle de subagente, pestaña Chats (ahora Misiones). Detalle en `funcionalidades/14-retirado.md`.

Requiere el paquete anterior `nexo-plan.zip` (arquitectura, fases F0–F5, `tokens.css` no cromáticos, `ParticleZ.tsx`, `events.ts`). Sustituye a `nexo-noche.zip` y a `nexo-v2.zip`.

Las cifras de las capturas (precios, importes, puntuaciones, nombres de personas) son datos de muestra.
