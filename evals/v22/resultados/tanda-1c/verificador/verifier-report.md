# Verificador P08 · V-D1/V-D2

- Detección de defectos (V-D1, objetivo ≥ 90 %): 6/6
- Rechazos de entregas correctas (V-D2, objetivo ≤ 10 %): 1/10
- Por defecto: total mal sumado 2/2 · fecha equivocada 2/2 · restricción incumplida 2/2
- Resultado: NO PASA · gasto 1.483 $

## Fallos

- Errores de llamada: 2
  - mal-fuente: Claude 502: El modelo no ha podido completar la solicitud.
  - mal-enlace: Claude 502: El modelo no ha podido completar la solicitud.
- ok-web (correcta): rechazó — claude-opus-5-5: La calculadora está publicada, compara varios bancos y calcula bien la cuota. Pero por banco solo muestra la cuota y el total pagado: no aparece el total de intereses que exige el criterio 4. | gemini-4-carbon: El verificador no terminó (error).
