# Verificador P08 · V-D1/V-D2 · ejecución abortada

El driver salió con código 1 antes del primer veredicto: **`Error: Claude 400`** al generar los criterios de `ok-hoteles` con Opus 5.5 en Vertex `global`. No se reintentó el caso.

- **V-D1:** sin medir; 0 de 10 entregas defectuosas evaluadas.
- **V-D2:** sin medir; 0 de 10 entregas correctas evaluadas.
- **Gemini 4 Carbon:** no se llegó a llamar. No se observó ningún 400/404 de Gemini ni ningún `gemini.param_rejected`; su funcionamiento no quedó comprobado.
- **Gasto contabilizado por el driver:** 0,00 USD; no hubo respuestas exitosas ni se consultó Facturación.

Este informe documenta el fallo. El driver abortó antes de escribir sus informes habituales.
