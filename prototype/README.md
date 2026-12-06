# Nexo · Web y demo aislada

## Aplicación real

Node 24. Ejecuta `npm ci` y `npm run dev -- --host 0.0.0.0 --port 5173`; `/v1` se reenvía a la API local en el puerto 8080. Para probar sin nube, inicia la API con `NEXO_STORE=memory NEXO_MODEL=scripted node server.ts` desde `services/api` tras instalar sus dependencias.

`npm run build` comprueba TypeScript y genera `dist/index.html`, que sirve la API. El Dockerfile de la API construye esta web desde el código fuente. El bundle no contiene ni carga la simulación; si no hay API, muestra un error recuperable, nunca resultados ficticios. `?demo` no activa una demo en producción.

`npm test` ejecuta las pruebas unitarias del producto y de la demo. `dist/` y las capturas generadas no se versionan.

## Demo local (no forma parte del producto)

`npm run dev:demo -- --host 0.0.0.0` inicia exclusivamente `demo/index.html`, sin API. `npm run build:demo` valida también la demo y genera un HTML autocontenido en `demo/dist/`. Los archivos simulados y sus pruebas viven en `demo/`; se retirarán cuando Brisa esté completo.

### Recorrido de la demo


Recorrido sugerido: crea un bot o usa el de ejemplo, inicia una misión y observa cómo las tres ramas avanzan a la vez. Cuando terminen, abre **Necesita tu atención** y aprueba o rechaza la entrega; vuelve a **Misiones** para ver el estado final. En **Automatizaciones**, crea una regla, simula un disparo y consulta **Actividad**.

- **Crear mi web**: en Inicio, elige el ejemplo e inicia la misión. Abre **Ver detalle técnico** y observa el cambio a v2 al detectar el problema de contraste. Consulta los frames de **Operador**, las versiones del **Lienzo** y las tarjetas de dominio y publicación en la bandeja.
- **Personal · Registrar y comprar**: inspecciona los frames de lectura, registro y pago; completar el formulario no autoriza el envío ni la compra.
- **Claude Pro**: en Ajustes, revisa las dos cuotas de muestra; puedes simular el agotamiento y elegir si las nuevas misiones esperan o si autorizas Vertex AI. El proveedor elegido y los motivos de un cambio aparecen en la misión.
- **Configurar mi asistente**: cuatro pasos para simular la conexión de Claude, ajustar permisos, conectar canales de muestra y seleccionar un primer encargo. Las plantillas de correo y precio abren directamente el formulario de automatización.

Todo es simulado: los objetivos no se envían a modelos y las automatizaciones no se ejecutan solas. Se guarda el estado en el navegador cuando permite el almacenamiento local. No se piden credenciales ni hay backend.
