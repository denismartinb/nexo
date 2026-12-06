# Preguntas abiertas para el titular

Ninguna bloquea: si no hay respuesta, usa el valor por defecto y déjalo anotado en la PR.

| # | Pregunta | Afecta a | Por defecto |
|---|---|---|---|
| 1 | ¿Proveedor de modelo principal: Vertex AI o API de Anthropic directa? | F1-00, coste | Vertex AI, Opus 5.5 en `global` para calidad máxima, un modelo rápido para repaso y títulos |
| 2 | ¿Se mantiene el inicio de sesión con suscripción de Claude? | F1-09 | Apagado por defecto, solo desarrollo. El README del worker indica que la validación de términos está pendiente |
| 3 | ¿Dominio para los sitios publicados? | F3-05 | Dejar la variable `sites_domain` sin valor y publicar solo vista previa privada hasta tenerlo |
| 4 | ¿Presupuesto por misión y diario? | F1-07 | 5 USD por misión, 20 USD al día |
| 5 | ¿Proyecto y cuenta de Google para las pantallas de consentimiento OAuth de los conectores? | F2-03 | Cliente OAuth en dev19 en modo prueba, con el titular como usuario de prueba |
| 6 | ¿Quién puede entrar durante la beta? | F0-09, F5-01 | Lista de admisión con el correo del titular |
| 7 | ¿Se quiere generación de imágenes? | F3-02 | No; ilustración SVG |
| 8 | ¿Apps con backend (F3-07) entran en el alcance? | F3 | No en la primera vuelta |
| 9 | ¿Canales de mensajería (Telegram, WhatsApp)? | F5-07 | No en la primera vuelta; push y correo sí |
| 10 | ¿Idiomas de la interfaz? | F4 | Español, con las cadenas en un único archivo para poder traducir |
| 11 | ¿Tema oscuro? | F4 | Solo el tema claro de Brisa; tokens preparados para añadirlo |
| 12 | Con las palabras HECHO y LISTO la letra de partículas deja de ser la Z (pasa a C y S). ¿Se mantiene el selector de palabra? | F4-A4 | Sí, tal como está en el diseño |
| 13 | Ajustes, conexiones, memoria y uso no están dibujados en Brisa. ¿Validas la propuesta de F4-E (dentro del lienzo, sin tercera vista)? | F4-E | Sí; se envían capturas antes de fusionar |
| 14 | Exportaciones PNG de los artboards de Brisa para la comparación de imagen | F4 | Sin ellas, solo comprobación numérica |
