# PDF renderer y artefactos v2.1

Servicio privado de render con Chromium y Paged.js. No ejecuta HTML del modelo:
recibe un `PdfSpec` validado, genera HTML con React SSR y bloquea toda petición
de red del navegador. Las imágenes se insertan como data URL PNG/JPEG/WebP.

## Desarrollo

Node 24. Desde la raíz:

```sh
npm ci --prefix packages/pdf
npm ci --prefix services/pdf-renderer
cd services/pdf-renderer
npx playwright install chromium
npm test
npm run check
npm start
```

`POST /preview` devuelve HTML paginado y `POST /render` PDF. Ambos reciben
`{ "spec": PdfSpec, "title": string }`. `GET /health` comprueba el arranque.
Las fuentes locales se incluyen dentro del HTML; no depende de Google Fonts.

## Integración de la API

- `NEXO_PDF_RENDERER_URL`: URL del servicio privado. La API obtiene un ID token
  con la identidad de servicio; conceder invoker solo a esa identidad.
- `NEXO_OUTPUT_BUCKET`: bucket de exportaciones. En memoria se usa almacenamiento
  local al proceso, útil solo en desarrollo.
- `NEXO_APP_ORIGIN`: origen público utilizado en invitaciones y enlaces.
- `NEXO_COLLAB_SECRET`: secreto HMAC de al menos 32 caracteres.
- `NEXO_COLLAB_URL`: `wss://<servicio-api>/v1/collaboration`.

La autoridad Yjs de esta implementación reside en una instancia de la API.
Configurar **una instancia** mientras esté habilitada: el balanceo entre varias
instancias no proporciona afinidad documental. Los snapshots y el estado Yjs
se guardan en Firestore, y el cliente conserva cambios offline en IndexedDB.
Sin URL/secreto, el editor usa guardado HTTP con versiones optimistas.

No se crea infraestructura ni se cambia tráfico al añadir este servicio.
Desplegarlo mediante el proceso oficial del entorno, siempre con IAM privado.

## Interfaces para otros artefactos

`ArtifactViewer` acepta `children`, `toolbar` y `onRequest`; `onContextChange`
se conecta mediante `useArtifactSelection().setSelection`.
`ArtifactBody` selecciona PDF/documento. La integración de bloques 12–14 añade
`SheetEditor` y `CanvasEditor`, pasando el snapshot y `readOnly` en versiones
históricas o para lectores, y registra `registerEditorRoutes` junto a las rutas.

`executeArtifactTool(store, name, input)` implementa `pdf_build`, `pdf_patch`
y `doc_propose`. El dispatcher del runner debe ejecutarlo en el `asUser` del
launch autenticado; el usuario nunca se acepta del payload de la herramienta.

Los exports Google Docs y los correos de invitación se almacenan como pendientes:
solo su endpoint `/approve` puede ejecutar el conector externo. Un reintento de
aprobación ya iniciada no repite el envío. Los enlaces públicos son de lectura,
caducan y no vuelven a funcionar tras revocarlos y generar otro enlace.
