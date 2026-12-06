# Navegador aislado de nexo-agente

Esta instalación es nueva y opcional. No reutiliza ni reemplaza el Deployment
`nexo-browser-worker`, ni cambia las políticas del namespace `nexo`.

Revisar primero [el runbook de despliegue](../../../docs/F2-despliegue.md#navegador-kms-bucket-sts-y-red)
para las variables, permisos y pasos reservados al titular. Los manifiestos
no están listos para aplicar directamente: las IP privadas y el CIDR de
Direct VPC y el digest oficial ya están fijados, pero falta completar
los Secrets y ConfigMaps indicados. `ca.pem` es la CA pública de ambos
endpoints browser; no contiene claves privadas.

- `broker.yaml`: namespace, ServiceAccounts e ILB full para los Jobs F2 con perfiles.
- `admission.yaml`: política y binding que instala el operador, con el mismo
  digest de sesión que el broker. Verificar ambos antes de conceder el RBAC.
- `owner-rbac.yaml`: solo Role y RoleBinding, en el bloque del titular junto
  al RBAC de workspace de F5. No incluirlo en el lote del operador.
- `legacy.yaml`: ILB para sesiones legacy, `/inspect` y `/project-preview`;
  el renderer de proyectos tiene un ClusterIP propio y no recibe credenciales.
- `network.yaml`: default-deny para todo el namespace; las únicas rutas
  entre workloads son broker → Job y legacy → renderer, no al namespace `nexo`.

Ambos frontales validan tokens de identidad de Google con audiencia
`nexo-agente-browser-worker`. Las acciones de usuario pasan solo desde web
y con delegación F5-06. `POST /operations/{id}/control` y
`POST /sessions/{id}/action` en modo aislado no aceptan `actor`; verifican
el HMAC SHA-256 sobre `JSON.stringify(['nexo-browser-user-v1', id, user, expires, action])`,
válido hasta 30 segundos. Las sesiones validan revisión e ID de la aprobación
pendiente; el HMAC no llega a callbacks, renderer ni Jobs.

Cada Job ejecuta un solo Chromium con 1 vCPU / 2 GiB. Cierra al finalizar o tras 15 minutos sin entradas y el Job desaparece por TTL. `/work` es efímero y privado al navegador; compartirlo con adjuntos/runner exige un traspaso explícito de archivos. Las capturas se guardan en objetos privados y `browser.frame` expone solo su referencia por SSE. Los cuadros de entrada están enmascarados y ninguna imagen de fase manual se entrega al modelo.

El proxy de aplicación valida y fija la IP de cada petición HTTPS y aplica cuotas de sesión. Sigue redirecciones de navegación GET como navegaciones nuevas y redirecciones de subrecursos únicamente del mismo origen. No hay WebSockets **hacia sitios externos** ni service workers; el WebSocket del **usuario hacia Nexo** sí está permitido. Las escrituras HTTP requieren autorización explícita de la petición; GET/HEAD se tratan como consultas según la semántica HTTP. Los sitios que escriben con GET no ofrecen una separación de lectura/escritura verificable por el método; no se deben usar como sitios de confianza para ejecutar efectos.

Pruebas locales:

```sh
cd services/browser-worker
npm ci
npx playwright install chromium
NEXO_STORE=memory NEXO_MODEL=scripted npm test
```

Con las dependencias de `services/api` también instaladas y credenciales de Vertex disponibles solo en el entorno, `node full-opus-smoke.mjs` prueba Chromium y Opus 5.5 en `mov-dev19/global` contra una tienda sintética. No contacta ni modifica un comercio real.
