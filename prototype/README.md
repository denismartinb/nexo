# Nexo · Prototipo navegable

`npm ci` instala las dependencias. `npm run dev -- --host 0.0.0.0 --port 5173` inicia la vista local. `npm run build` genera un HTML autocontenido en `dist/index.html`: puede abrirse directamente, sin servidor ni acceso a red. `npm test` comprueba las transiciones del plan (Node 24).

Recorrido sugerido: crea un bot o usa el de ejemplo, inicia una misión y observa cómo las tres ramas avanzan a la vez. Cuando terminen, abre **Necesita tu atención** y aprueba o rechaza la entrega; vuelve a **Misiones** para ver el estado final. En **Automatizaciones**, crea una regla, simula un disparo y consulta **Actividad**.

- **Crear mi web**: en Inicio, elige el ejemplo e inicia la misión. Abre **Ver detalle técnico** y observa el cambio a v2 al detectar el problema de contraste. Consulta los frames de **Operador**, las versiones del **Lienzo** y las tarjetas de dominio y publicación en la bandeja.
- **Personal · Registrar y comprar**: inspecciona los frames de lectura, registro y pago; completar el formulario no autoriza el envío ni la compra.
- **Claude Pro**: en Ajustes, revisa las dos cuotas de muestra; puedes simular el agotamiento y elegir si las nuevas misiones esperan o si autorizas Vertex AI. El proveedor elegido y los motivos de un cambio aparecen en la misión.
- **Configurar mi asistente**: cuatro pasos para simular la conexión de Claude, ajustar permisos, conectar canales de muestra y seleccionar un primer encargo. Las plantillas de correo y precio abren directamente el formulario de automatización.

Todo es simulado: los objetivos no se envían a modelos y las automatizaciones no se ejecutan solas. Se guarda el estado en el navegador cuando permite el almacenamiento local. No se piden credenciales ni hay backend.
