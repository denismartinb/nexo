# Verificador P08 · V-D1/V-D2 · segundo intento abortado

La clave efímera pasó el intercambio OAuth al primer intento, sin inferencia. Se validó que `GCP_SA_KEY_B64` contenía el JSON de la cuenta de servicio codificado en base64. A continuación se ejecutó el driver original con `EVAL_BUDGET_USD=2`.

El driver salió con código 1: **`Error: Claude 400`** en `writeCriteria` para `ok-hoteles`, antes del primer veredicto. El proxy no expuso el cuerpo de este error. No se volvió a lanzar el driver ni se reintentó el caso.

- **V-D1:** sin medir; 0 de 10 entregas defectuosas evaluadas.
- **V-D2:** sin medir; 0 de 10 entregas correctas evaluadas.
- **Gemini 4 Carbon:** no se llamó. No hubo respuestas 400/404 de Gemini ni eventos `gemini.param_rejected` de esta ejecución.
- **Gasto contabilizado por el driver:** 0,00 USD; no hubo respuestas exitosas contabilizadas y no se consultó Facturación.

El driver abortó antes de escribir sus informes; este informe documenta el aborto.
