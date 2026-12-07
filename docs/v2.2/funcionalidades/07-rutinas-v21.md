# 07 · Rutinas v2.1: de misión a rutina y galería de tarjetas

## Qué es
Las rutinas de v2 (FUNCIONALIDADES §3, SPEC §2.4–2.5 y §7) se mantienen. v2.1 añade tres cosas:
1. **De misión a rutina**: «avísame si…» dentro de cualquier misión crea una rutina sin salir de la conversación.
2. **Aviso en el borde** (flash, ficha 06) para resultados nuevos que no merecen notificación.
3. **Más formas de tarjeta** en Inicio, según la galería de rutinas.

## Experiencia

### De misión a rutina
1. El usuario escribe en una misión «Mejor espero. Avísame si el Dreame baja de 300 €».
2. Nexo responde en una frase: «Hecho. He creado una rutina: miro el precio cada mañana y solo te aviso si baja de 300 €.»
3. Debajo, **la tarjeta de rutina tal como se verá en Inicio**: eyebrow «CADA DÍA · 9:00» + interruptor activado, título 600 «Precio del Dreame D10s», valor 28/600 Inter Tight «329 €», regla 12 `--mu` «Te aviso si baja de 300 €».
4. Y una línea plegada con ✓: «La verás en Inicio, en Rutinas».
5. El interruptor funciona ahí mismo (pausar). Tocar la tarjeta abre Editar rutina.
6. No hay paso de confirmación extra: la creación es reversible (interruptor) y no cuesta dinero. Si la rutina tuviera coste por ejecución > 0,05 €, Nexo enseña antes una tarjeta de OK con el coste mensual estimado.

### Formas de tarjeta (Inicio · Rutinas y Novedades)
La galería (`capturas/flujos/14-galeria-rutinas.png`) define 16 tarjetas. Todas comparten: radio 22, padding 14, eyebrow con la frecuencia, lápiz para editar e interruptor. Cambia el cuerpo:

| Cuerpo | Uso | `ResultShape` + `display` |
|---|---|---|
| Valor + variación + minigráfico | Precio BTC, acción, divisa | `metric` · `sparkline` |
| Valor + barras por día | Vuelo vigilado | `metric` · `bars` |
| Valor + umbral marcado | Acción con aviso | `metric` · `threshold` |
| Titular + 3 viñetas | Briefing matinal, noticias | `summary` · `bullets` |
| Ruta + minutos | Trayecto al trabajo | `summary` · `route` |
| Pasos de envío | Paquete | `summary` · `tracking` |
| Marcador | Deporte | `metric` · `score` |
| Diff | Cambios en una web | `summary` · `diff` |
| Remitente + asunto | Correo importante | `summary` · `mail` |
| Anillo de progreso | Hábito (agua, pasos) | `metric` · `ring` |
| Barra apilada | Gastos del mes | `metric` · `stack` |
| Disponible / agotado | Entradas a la venta | `summary` · `availability` |
| Lista | Menú y lista de la compra | `summary` · `list` |
| Estado (verde/rojo) | Uptime de una web | `metric` · `status` |
| Portada + progreso | Lectura | `metric` · `progress` |

## Cómo desarrollarlo
**PR V21-E** (junto con el borde).
- `Routine` gana `display?: 'sparkline'|'bars'|'threshold'|'bullets'|'route'|'tracking'|'score'|'diff'|'mail'|'ring'|'stack'|'availability'|'list'|'status'|'progress'` (campo opcional, compatible). Por defecto `sparkline` para `metric` y `bullets` para `summary`.
- `RoutineResult` para `summary` gana `data?: unknown` validado con un esquema zod por `display` (en `packages/contracts/src/routine-displays.ts`).
- Herramienta del principal: `propose_routine` (v2) acepta ahora `display` y se puede llamar desde cualquier misión; el hilo recibe `MainThreadItem { kind: 'routine_card', routineId }`.
- Componentes: `apps/web/src/routines/cards/*.tsx`, uno por `display`, con historias en Storybook usando los datos de la galería.
- Flash del borde: el planificador emite `edge.flash` cuando hay resultado nuevo y `shouldNotify` es falso.

## Aceptación
- e2e: flujo 05 pantalla 3 (misión → rutina) y la rutina aparece en Inicio sin recargar.
- Storybook: las 15 formas con datos de la galería, en los 6 temas.

## Referencias
`capturas/flujos/05-mision-ficha-compra.png` (pantalla 3) · `capturas/flujos/14-galeria-rutinas.png` · `fuente/Galeria-Rutinas.dc.html`.
