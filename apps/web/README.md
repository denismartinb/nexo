# Nexo · Web Brisa

Sigue el [arranque local](../../README.md#arranque-local) o ejecuta `npm run dev -- --port 5173` con la API en el puerto 8080. Vite reenvía `/v1` y `/auth` a la API. `npm run build` valida TypeScript y construye el bundle que sirve la API. Si no hay conexión, la web muestra un error recuperable, no resultados ficticios.

## Pruebas

Con Node 24, ejecuta `npm ci`, `npm test`, `npx playwright install chromium` y `npm run test:e2e`. Playwright sirve una compilación nueva e inicia la API en memoria con el proveedor guionizado, sin credenciales de nube. El puerto 8080 debe estar libre. La suite prueba 1440×900 y 390×844, con axe en las pantallas principales.

`npm run screenshots` regenera `../screenshots/` con la misma API local. Las capturas generadas y `dist/` no se versionan.

## Componentes

`npm run storybook` abre las stories de Brisa, entre ellas Hero, Composer y ParticleOrb en sus distintos estados. `npm run build-storybook` construye el catálogo. Los fixtures de las stories no se incluyen en el producto.
