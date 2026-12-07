# Nexo · Plan maestro

## Qué estamos construyendo

Un agente personal que trabaja solo, las 24 horas, para una persona no técnica. Le dices lo que quieres conseguir y:

1. **Actúa de verdad**: busca en internet, navega como tú, usa tu correo y tu calendario, escribe y ejecuta código, diseña, construye y publica webs.
2. **Delega**: reparte el trabajo entre subagentes y te enseña en una frase qué está haciendo.
3. **Es proactivo**: ejecuta rutinas a su hora, vigila lo que le pides y propone cosas sin que se lo pidas.
4. **Te interrumpe solo cuando debe**: para aprobar una acción concreta, decidir entre opciones o desbloquear. Te avisa aunque no tengas la app abierta.
5. **Se deja corregir** a mitad de camino hablándole.
6. **Entrega resultados** con nombre, versión y enlace.

La interfaz es la dirección **Brisa**: dos vistas (Inicio y Chat) sin barra lateral, una conversación única donde vive todo, la Z de partículas como estado vivo del agente y un lienzo lateral para los resultados.

## De dónde partimos

Lee `revision-nexo.html`. En resumen: hoy cada paso de misión es una llamada de texto sin herramientas; el navegador no ejecuta JavaScript ni hace clic; las webs generadas caben en 24 KB y no tienen URL; las aprobaciones no autorizan nada; hay un solo usuario escrito en el código; y la interfaz enseña el mecanismo (modelos, minutos, versiones de plan).

## Principios (aplican a cada PR)

1. **Capacidad antes que superficie.** No se construye una pantalla para algo que el backend no hace.
2. **Nada simulado en producción.** Si una función no existe, no aparece.
3. **Lenguaje de tarea, no de sistema.** En la interfaz no aparecen: modelo, token, plan v2, webhook, cron, worker, Vertex. Sí: «Trabajando en…», «Todos los lunes a las 9:00».
4. **Toda acción con efecto externo pasa por una aprobación que dice exactamente qué va a ocurrir.**
5. **Sin cómputo en reposo.** Sin misiones, cero pods.
6. **Cada cambio llega con su prueba** y con evidencia en la PR (captura, salida de pruebas o enlace a la misión en dev19).
7. **Contratos primero.** `packages/contracts` es la frontera entre api, runner y web.

## Fases

| Fase | Documento | Resultado | Depende de |
|---|---|---|---|
| F0 | `fases/F0-sanear-la-base.md` | CI, fallos corregidos, datos por usuario, código ordenado | — |
| F1 | `fases/F1-agente-real.md` | Agente con herramientas en pod por misión, correcciones en vivo, aprobaciones reales, coste | F0 |
| F2 | `fases/F2-actuar-en-el-mundo.md` | Navegador real, conectores, memoria, rutinas, notificaciones | F1 |
| F3 | `fases/F3-construir-y-publicar.md` | Webs de calidad con URL pública | F1 (F2-01 para la autocrítica visual) |
| F4 | `fases/F4-ux-brisa.md` | Interfaz Brisa pixel-perfect sobre datos reales | F0-10; pantallas por tandas según lleguen F1–F3 |
| F5 | `fases/F5-producto.md` | Acceso abierto, entornos, operación, seguridad | F1–F4 |

### Orden de trabajo recomendado

```
F0 ──► F1 ──► F2 ──► F3 ──► F5
        │      │      │
        └──────┴──────┴──► F4 (tandas A–E en paralelo)
```

- **F4 tanda A** (sistema de diseño, la Z, armazón, Inicio, compositor) puede empezar en cuanto termine F0-10, contra el modelo guionizado.
- **F4 tanda B** (chat único, subagentes, aprobaciones) necesita el contrato de eventos de F1-06.
- **F4 tanda C** (tarjetas de resultado y lienzo) necesita F2-01 y F3.
- **F4 tanda D** («Tu día»: en curso, rutinas, temas) necesita F2.
- **F4 tanda E** (ajustes y lo que el diseño no dibuja) al final, con validación del titular.
- **F2-09 · Llavero seguro de credenciales** ([tarea](fases/F2-actuar-en-el-mundo.md#f2-09--llavero-seguro-de-credenciales)): pendiente de arrancar tras la tanda actual de UX. Se apoya en el navegador completo (F2-01), la toma de control (F2-02) y Ajustes (F4-E1).

Si hay que recortar: F3-07 (apps con backend), F2-07 (repaso proactivo), F2-08 (voz) y F5-07 (otros canales) son los primeros en caer. **F1 no se recorta.**

## Cómo trabajar

- Una PR por paquete de trabajo (`F1-03`, etc.), contra la rama de integración `nexo/next` creada desde `devin/1796515696-nexo-agente-ux`. Título: `F1-03 · Herramientas de la primera tanda`.
- Cada PR: descripción de qué cambia y por qué, cómo probarlo, evidencia. Sin PR de más de ~800 líneas netas salvo movimientos de archivos.
- No desplegar sobre `nexo-api`: ese servicio lo redespliega otro agente desde `devin/fase-4-5`. Todo va a `nexo-agente` y a recursos con prefijo `nexo-agente-`.
- Pruebas reales en dev19 con Opus 5.5 por Vertex. CI y e2e con el modelo guionizado.
- Si algo del plan resulta imposible o claramente peor que una alternativa, no improvises en silencio: escríbelo en la PR con la evidencia, propón la alternativa y sigue con lo que no dependa de esa decisión.
- Las preguntas que solo el titular puede responder están en `PREGUNTAS-ABIERTAS.md`. Cada una tiene un valor por defecto para no bloquear.

## Definición de hecho global

Nexo está terminado cuando una persona no técnica, sin ayuda:
1. entra con su cuenta de Google y lanza su primer objetivo en menos de un minuto;
2. recibe un informe con fuentes reales;
3. conecta su correo y aprueba una respuesta desde una notificación en el móvil;
4. crea una rutina escribiendo una frase y la ve ejecutarse al día siguiente;
5. pide una web, la ve construirse, pide un cambio y la comparte por su URL;
6. y la interfaz que ha usado coincide con Brisa en la comparación visual automática.

## Índice del paquete

| Archivo | Para qué |
|---|---|
| `PROMPT-DEVIN.md` | Mensaje inicial para Devin |
| `PLAN.md` | Este documento |
| `revision-nexo.html` | Diagnóstico del estado actual con rutas y líneas |
| `arquitectura/ARQUITECTURA-OBJETIVO.md` | Diseño técnico de destino |
| `arquitectura/API.md` | Contrato de API |
| `fases/F0…F5` | Paquetes de trabajo con criterios de aceptación |
| `diseno-brisa/BRISA-SPEC.md` | Especificación visual exacta |
| `diseno-brisa/tokens.css` | Tokens y animaciones |
| `diseno-brisa/ParticleZ.tsx` | La Z de partículas portada a React |
| `diseno-brisa/componentes.md` | Mapa de componentes |
| `diseno-brisa/fuente/*.dc.html` | Fuente original del diseño: valores exactos en estilos en línea |
| `starter/contracts/events.ts` | Contrato de eventos |
| `starter/.github/workflows/ci.yml` | CI lista para copiar |
| `VERIFICACION.md` | Misiones de aceptación por fase y lista de seguridad |
| `PREGUNTAS-ABIERTAS.md` | Decisiones del titular, con valor por defecto |
