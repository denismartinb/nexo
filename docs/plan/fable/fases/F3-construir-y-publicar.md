# Fase 3 · Construir y publicar

**Objetivo:** el agente diseña y construye webs y aplicaciones con calidad profesional y las publica en una URL compartible.

**Salida de fase:** «Hazme una web para mi estudio de arquitectura con portfolio y formulario de contacto» termina con una URL pública, diseño cuidado en escritorio y móvil, y posibilidad de pedir cambios y volver a una versión anterior.

---

## F3-01 · Plantilla e imagen del sandbox
- `services/runner/templates/web/`: Vite + React 19 + TypeScript + Tailwind 4 + shadcn/ui (componentes ya generados en `src/components/ui`) + lucide-react + motion + Recharts + React Router + react-hook-form + zod. `node_modules` instalado en la imagen.
- Segunda plantilla `static/` para páginas de una sola pieza.
- `AGENTS.md` dentro de la plantilla con las convenciones que el agente debe seguir.
- Proxy de npm: repositorio remoto de Artifact Registry como única salida de red del pod para paquetes. Bloquear scripts de instalación (`ignore-scripts`) salvo lista permitida.
- Eliminar los límites de `workspace.ts:12` (24 KB) y `project.ts:23`. Nuevos: 50 MB por proyecto, 10 min por build, 4 Gi de memoria.

## F3-02 · Guía de diseño para el agente
- `prompts/design.md`, cargado cuando la misión es de diseño o web. Contenido: pedir o inferir marca, público y tono antes de construir; elegir una dirección visual concreta (tipografía, paleta, retícula) y escribirla como tokens antes de componer; jerarquía, espaciado y contraste AA; contenido real, nunca texto de relleno; estados vacíos, de carga y de error; adaptación a 390 px.
- Imágenes: generación con el modelo de imagen de Vertex si está habilitado en el proyecto; si no, ilustración SVG propia. Nunca enlaces a imágenes externas sin licencia.
- Bucle de autocrítica obligatorio: tras construir, capturar a 1440 y 390 con el navegador, revisar contra una lista (alineación, desbordes, contraste, texto cortado, foco de teclado) y corregir antes de entregar. Máximo 3 rondas.

## F3-03 · Verificación
- Build, tipado, lint y pruebas dentro del pod.
- Comprobaciones con el navegador: sin errores de consola, sin peticiones fallidas, enlaces internos válidos, axe sin violaciones graves, Lighthouse rendimiento ≥ 80 y accesibilidad ≥ 90.
- Sustituye el bucle de reparación de `project.ts` (18 intentos con parches por archivo): ahora es el agente quien lee el error y edita.

## F3-04 · Vista previa
- Cada build genera una versión inmutable en `gs://…/users/{uid}/projects/{projectId}/v{n}/`.
- Vista previa privada servida por la API con cabeceras de aislamiento y dominio separado del de la app (origen distinto, sin cookies de sesión).
- En la UI: panel de resultado con selector de versión, conmutador escritorio/móvil y pantalla completa. Evento `artifact.updated` recarga el panel.

## F3-05 · Publicación
- Terraform: bucket de sitios, balanceador HTTPS externo, certificado comodín para `*.{var.sites_domain}`, Cloud CDN. El dominio es una variable; para dev19 usar el que indique el titular (preguntar si no está definido: ver `../PREGUNTAS-ABIERTAS.md`).
- `deploy.publish(projectId, version)` → `ask` con la URL de destino y la captura. Al aprobar, copia la versión al prefijo público `{slug}/` y purga CDN.
- `slug` elegido por el agente, único, cambiable por el usuario.
- `POST /v1/projects/{id}/rollback`. Despublicar borra el prefijo público.
- Formularios de contacto: función genérica `POST /sites/{slug}/forms/{name}` que guarda el envío y notifica al dueño. Límite de frecuencia y captcha invisible.
- Página de aviso para contenido denunciado y mecanismo de retirada.
- **Aceptación:** la URL publicada abre sin sesión desde otra red; la vuelta atrás cambia el contenido en menos de 60 s.

## F3-06 · Proyectos continuos
- Un proyecto persiste entre misiones: «cambia el color del botón de mi web» abre el proyecto existente (el agente lo localiza por memoria y lista de proyectos), edita, verifica y propone publicar.
- Código fuente descargable como zip desde la UI.

## F3-07 · Aplicaciones con backend (opcional, al final)
- Plantilla `fullstack/`: mismo frontend + API con Hono + SQLite sobre volumen, empaquetada en contenedor.
- Cloud Build → Artifact Registry → servicio de Cloud Run por proyecto, mínimo 0, máximo 2, sin acceso a recursos del proyecto Nexo (cuenta de servicio vacía).
- `ask` obligatorio con coste estimado.
- Empezar solo cuando F3-01 a F3-06 estén cerradas.

## F3-08 · Otros entregables
- `document`: Markdown renderizado con exportación a PDF y DOCX (conversión en el pod).
- `table`: CSV con vista de tabla ordenable y exportación a XLSX.
- `chart`: especificación JSON renderizada con Recharts.
- `slides`: presentación HTML con exportación a PDF.
- Todos versionados y compartibles con enlace de solo lectura.

## Definición de hecho de la fase
- Las 5 misiones de `../VERIFICACION.md` sección F3 producen sitios que pasan F3-03 sin intervención.
- Revisión humana de diseño de 3 sitios generados por el titular antes de cerrar.
