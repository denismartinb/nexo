# Pruebas de extremo a extremo

Con Node 24, ejecuta `npm ci`, `npx playwright install chromium` y `npm run test:e2e` en esta carpeta. Playwright construye la web e inicia una API nueva con memoria y proveedor determinista, sin credenciales de nube. El puerto 8080 debe estar libre; nunca reutiliza un servidor de una revisión anterior.

La suite comprueba creación y entrega, aprobar/rechazar, corrección por chat, rutinas, recuperación de conexión y las regresiones de atención/progreso/compositor. Ejecuta cada caso a 1440×900 y 390×844, con axe sin hallazgos graves en las pantallas principales. Los errores conservan traza y captura en `test-results/` y el informe queda en `playwright-report/`.

`npm run screenshots` regenera `../screenshots/` desde esa misma aplicación conectada a la API real local; solo el proveedor es determinista. Las capturas son evidencia regenerable y no se versionan. No se carga la demo visual.

# Nexo · Web y demo aislada

## Componentes Brisa

`npm run storybook` abre los componentes aislados; `npm run build-storybook` comprueba y construye el catálogo en CI. Incluye Hero, Composer y ParticleOrb con sus estados, viewport de 1440×900 y 390×844 y auditoría de accesibilidad. Sus fixtures viven exclusivamente en stories y no se importan ni se publican con el producto.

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
