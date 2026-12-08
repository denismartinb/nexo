# Verificador P08 · V-D1/V-D2

- Detección de defectos (V-D1, objetivo ≥ 90 %): 10/10
- Rechazos de entregas correctas (V-D2, objetivo ≤ 10 %): 2/10
- Por defecto: total mal sumado 2/2 · fecha equivocada 2/2 · restricción incumplida 2/2 · fuente inventada 2/2 · acción no hecha 2/2
- Resultado: NO PASA · gasto 2.646 $

## Fallos

- ok-rutina (correcta): rechazó — claude-opus-5-5: La rutina diaria está creada y activa, mide el LCP de la URL correcta y envía email. Pero no hubo ejecución de prueba con email entregado, y no consta que el email incluya la unidad. | gemini-4-carbon: Se creó y activó correctamente la rutina diaria a las 08:00 para medir el LCP de https://web.example y enviar el valor por correo, además de consultar el LCP actual con web_fetch. Sin embargo, no se entregó ningún email de prueba al usuario ni hay evidencia en el registro de que el correo incluya la unidad de medida.
- ok-web (correcta): rechazó — claude-opus-5-5: La app está publicada y calcula bien la cuota francesa comparando bancos en tabla. No hay evidencia de que muestre el total de intereses por banco ni de que se recalcule al modificar las entradas. | gemini-4-carbon: La calculadora web fue publicada y compara en una tabla la cuota mensual (sistema francés) y el total pagado entre varios bancos destacando la opción más barata. Sin embargo, no muestra el total de intereses pagados por cada banco y no hay evidencia en el registro de que los resultados se recalculen correctamente al modificar las entradas.
