# Evaluaciones Nexo · F5

Treinta misiones sintéticas sin efectos externos, con criterios exactos en `missions.mjs`. El flujo nocturno (02:17 UTC) crea y observa misiones reales de dev mediante IAP, con identidad de servicio aislada. La web y callbacks deben servir el mismo digest desde una sola revisión por servicio durante la prueba. No publiques metas, resultados brutos, IDs de misión ni credenciales en el informe.

El artefacto `nexo-dev-eval` y el resumen indican tasa de éxito, duración y coste USD estimado de los registros de uso de Opus 5.5. La cobertura informa para cuántas misiones se encontraron registros; donde falten registros se conserva `null`, no cero. El total de coste corresponde solo a la cobertura observada, con tarifas de referencia de tokens de entrada y salida, sin descuentos de caché ni otros costes de plataforma. La vista de logs queda restringida al sink de Nexo Agente.

**Promoción:** fija en el GitHub Environment prod `EVAL_BASELINE_RUN_ID` al ID de una ejecución completa y revisada de `Nexo · evaluaciones nocturnas` para el digest aceptado; al arrancar, el responsable revisa y acepta una línea base inicial explícitamente. Renueva el ID antes de que expire su artefacto (90 días). La puerta usa el último informe completado, no omite fallos ni acepta muestras directas de Vertex. Requiere el mismo conjunto de 30 misiones, modelo, digest solicitado y un informe dev de menos de 48 h. Una caída de más de 5 puntos porcentuales bloquea la autenticación de despliegue. Si cambia el conjunto, exige aprobar una nueva línea base. Una ejecución manual desde `main` puede adelantar la comparación.

```sh
npm ci --prefix evals
npm test --prefix evals
EVAL_GCP_PROJECT=PROYECTO node evals/vertex.mjs 4
```

La última orden usa ADC o un secreto efímero provisto por el entorno, solo contra Vertex global. Prueba el modelo y la puntuación, no el orquestador/IAP/Cloud Tasks ni sirve para promover a prod.

Muestra real: Opus 5.5 global devolvió **4/4**, coste estimado **USD 0.020315** y duración **8.705 s**; criterios aprobados: presupuesto, inventario, agenda y nota ponderada.
