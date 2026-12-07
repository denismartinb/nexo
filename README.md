# Nexo Agente

Nexo recibe un encargo, sigue trabajando cuando cierras la web y pide confirmación antes de realizar acciones que la requieran. La web usa Brisa: `/` para empezar y `/chat?m=<id>` para volver a un encargo.

## Arranque local

Desde la raíz, con Node 24:

```sh
npm run setup        # instala los 11 paquetes con su lockfile y compila contratos y web
npm test             # reglas propias, secretos, tipos y unitarias de todo (L0 + L1)
NEXO_AUTH_MODE=local NEXO_STORE=memory NEXO_MODEL=scripted NEXO_WEB_DIR="$PWD/apps/web/dist" npm --prefix services/api start
```

Abre [localhost:8080](http://localhost:8080). El proveedor guionizado no usa credenciales ni llama a Vertex; los datos locales se pierden al reiniciar.

E2E: `npm run test:e2e`. Si el Chromium instalado no coincide con la versión de Playwright, indica el ejecutable con `NEXO_CHROMIUM=/ruta/al/chrome`. Dependencias: `npm run audit` (altas y críticas de producción).

## Arquitectura

```mermaid
flowchart LR
  U[Usuario] --> W[Web Brisa y API]
  W --> I[Identity Platform beta / IAP interno]
  W --> D[(Firestore y Cloud Storage)]
  W --> Q[Cloud Tasks]
  Q --> C[Callbacks privados]
  C --> D
  C --> V[Vertex AI]
```

La beta usa Google, lista de espera e invitaciones. Opus 5.5 vía Vertex es el proveedor público; Ajustes muestra el coste estimado, no hay cobro y se puede exportar o borrar la cuenta. La conexión personal de Claude se conserva solo para el modo interno.

- [API y configuración de la beta](services/api/README.md)
- [Web y pruebas](apps/web/README.md)
- [Infraestructura](infra/README.md)
