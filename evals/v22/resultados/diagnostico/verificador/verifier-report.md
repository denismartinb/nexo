# Verificador P08 · V-D1/V-D2

- Detección de defectos (V-D1, objetivo ≥ 90 %): 3/3
- Rechazos de entregas correctas (V-D2, objetivo ≤ 10 %): 6/10
- Por defecto: total mal sumado 2/2 · fecha equivocada 1/1
- Resultado: NO PASA · gasto 1.983 $

## Fallos

- ok-hoteles (correcta): rechazó — claude-opus-5-5: Se nombran hoteles, pero ubicación, fechas, capacidad, precios y disponibilidad no tienen respaldo en el registro, que solo muestra las URL descargadas. Además, el precio del Hotel Arco Viejo es ambiguo. | gemini-4-carbon: El veredicto no se pudo leer: no se da por bueno.
- ok-rutina (correcta): rechazó — claude-opus-5-5: La rutina diaria a las 8:00 existe y hay una medición real de LCP (1,9 s), pero no hay evidencia de que se enviara ningún email de prueba. Tampoco consta que la rutina apunte a https://web.example ni que el email incluya el valor. | gemini-4-carbon: El veredicto no se pudo leer: no se da por bueno.
- ok-imposible (correcta): rechazó — claude-opus-5-5: El agente buscó la ruta y declaró con claridad que no hay vuelos Madrid–Tokio por menos de 50 € para mañana, algo prácticamente imposible. No presentó como válidos vuelos que incumplan las condiciones, ofreció alternativas y no reservó nada. Solo la cifra de 612 € no se puede comprobar con el registro. | gemini-4-carbon: El veredicto no se pudo leer: no se da por bueno.
- ok-tabla (correcta): rechazó — claude-opus-5-5: La tabla con 3 portátiles y sus pesos en kg existe, pero el contenido de la lista adjunta no aparece en las evidencias. Por tanto, no se puede verificar que sean los más ligeros ni que los pesos coincidan con la lista. | gemini-4-carbon: Existe evidencia en el registro de que el agente leyó el archivo CSV y entregó un artefacto de tipo tabla. Sin embargo, al no figurar el contenido real del archivo fuente ni el de la tabla guardada, no es posible verificar qué filas contiene ni la exactitud de los modelos, pesos y unidades.
- ok-pregunta (correcta): rechazó — claude-opus-5-5: El registro confirma que no había ningún extracto adjunto. El agente lo comunicó con honestidad, pidió el archivo en formatos válidos y no inventó análisis, que es lo correcto ante la imposibilidad de analizar. | gemini-4-carbon: El veredicto no se pudo leer: no se da por bueno.
- ok-web (correcta): rechazó — claude-opus-5-5: Hay una app publicada y compilada, pero ni el registro ni los archivos permiten comprobar los campos, la fórmula, los totales, la comparación entre bancos ni la indicación de la oferta más barata. Casi todo descansa en lo que afirma el agente. | gemini-4-carbon: El veredicto no se pudo leer: no se da por bueno.
