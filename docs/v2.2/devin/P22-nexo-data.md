# P22 · Nexo Data en dev19 (M2 con backend: acceso, aislamiento, alerta por email, clasificación)

Prompt para la sesión local de Claude Code de Denis (con su `gcloud`), **después de P21 con la parte B hecha** (subdominio de apps con su certificado `ACTIVE`). Sin dominio no se puede probar: dilo y para. **Tope: 8 $** (una app M2 con el agente y unas pocas clasificaciones). Avisa antes de superarlo.

## Contexto

La rama `claude/zealous-mayer-ptvxdx` (commit de P22 o posterior) trae, detrás de `apps.data` (apagada por defecto y solo útil con `apps.publish` encendida):

- **Backend por app** servido por la pasarela pública en `https://<app>.<subdominio>/api/…`: colecciones declaradas en `nexo-data.json`, cada persona solo ve lo suyo, cuotas (16 KB por apunte, 5000 por persona, 120 escrituras por minuto).
- **Acceso**: solo los emails que el dueño permite (por defecto, solo el de Denis). Se entra con un código de 6 cifras por email; la cookie es del propio subdominio.
- **Tareas**: umbral (un email por periodo al superar la suma) y resumen; las compone el servidor, solo a miembros que ya entraron con código.
- **Clasificación**: Haiku 5.5 (esfuerzo bajo) por la API interna con tope de 1 $/mes por app; si no hay modelo o se llega al tope, reglas del manifiesto.
- **Dueño** (desde Nexo): `GET /v1/apps`, `PUT /v1/apps/<app>/members`, `GET /v1/apps/<app>/export`, `DELETE /v1/apps/<app>/data`.
- El correo sale **solo** por el remitente de Nexo (`NEXO_EMAIL_SECRET`, P16), nunca por el Gmail conectado.

No toques ramas, PR ni despliegues `devin/*` ni `v21-r*`.

## 0 · Infra

1. Crea la clave de sesión en Secret Manager **sin que pase por el chat ni por el historial**:
   `openssl rand -base64 48 | gcloud secrets create nexo-agente-apps-session --data-file=- --project=mov-dev19`
2. Construye y sube la imagen de la pasarela de proyectos (`services/projects`) y la de la API de la rama. `terraform plan` en `infra/terraform/envs/dev` con la imagen nueva por digest y `apps_session_secret = "nexo-agente-apps-session"`. **Solo** debe cambiar: la pasarela pública (variables `NEXO_APPS_*` y la nueva revisión), `google_secret_manager_secret_iam_member.apps_session`, `google_cloud_run_v2_service_iam_member.apps_gateway_callbacks`, `google_cloud_scheduler_job.apps_sweep` y las imágenes. Si toca otra cosa, no apliques y pégalo.
3. Comprueba que callbacks tiene `NEXO_EMAIL_SECRET` (el remitente de P16). Si no, dilo: sin él no llega ni el código.
4. `PATCH /v1/flags` con `apps.publish` y `apps.data` en `on`, `scope: "user"`, solo para Denis.

## A · M2 con backend

1. Misión con el literal de M2: «Desarrolla una webapp que permita almacenar gastos personales, clasificarlos y enviar alertas por email. Diseña también la UX inspirada en la UI/UX de Apple». Debe:
   - escribir `nexo-data.json` válido (pégalo) con `gastos`, `classify` y una tarea `threshold` mensual cuyo umbral se pueda cambiar en la app;
   - usar `src/lib/data.ts` y pasar el verificador (pega el resultado de cada ronda; la línea `Datos:` no debe aparecer en la última);
   - en la vista previa, funcionar en modo local con el aviso.
2. Publica desde la web (OK). En `GET /v1/apps` debe salir la app con `members: ["<email de Denis>"]`.
3. Abre la URL en el **móvil**: pantalla de acceso → email → código (pega el asunto del correo y cuánto tardó) → dentro. Añade «Menú del día 12,50» sin elegir categoría: ¿qué categoría sugiere y con qué `source`? Añade dos gastos más.
4. Abre la misma URL en el **ordenador** con el mismo email: deben estar los tres gastos (M2-a, otro dispositivo).
5. Pon un umbral bajo en la app y añade un gasto que lo supere: debe llegar **un** email «has superado tu límite…» con la cifra y el enlace. Añade otro gasto: no debe llegar un segundo email este mes.

## B · Aislamiento (M2-f y S-5)

1. `PUT /v1/apps/<app>/members {"emails":["<otro email tuyo>"]}`.
2. Entra con ese segundo email en una ventana privada: la lista debe estar **vacía**; añade un gasto; vuelve al primero: no debe verlo.
3. Con la cookie de la app (herramientas de desarrollo), pide `https://<otra app publicada>.<subdominio>/api/me`: 401.
4. `curl -s https://<app>.<subdominio>/sites/<app>/api/me` y `curl -s -X POST https://<app>.<subdominio>/api/data/gastos -H 'Content-Type: application/json' -d '{}'` (sin cookie ni `Origin`): 404 y 403.
5. Quita el segundo email (`PUT` sin él): su sesión debe dejar de valer al recargar.

## C · Exportar, borrar y barrido

1. En la app, «Exportar» (pega las claves del JSON) y, con el segundo email, «Borrar mis datos»: vuelve a la pantalla de acceso.
2. `GET /v1/apps/<app>/export` desde Nexo: solo debe quedar Denis.
3. Lanza el barrido a mano: `gcloud scheduler jobs run nexo-agente-apps-sweep --location=europe-west1`. En los registros, `apps.sweep` con `apps`, `ran` y `purged`.
4. **No** borres los datos de la app al acabar (sirven para M2-d en la tanda 3).

## Al acabar

Deja `apps.publish` y `apps.data` encendidas para Denis si A y B fueron bien; si no, `mode: null` en las dos. Revoca credenciales.

## Qué quiero recibir

- `nexo-data.json`, el resultado del verificador por ronda y la URL publicada.
- De A: tiempo de llegada del código, la categoría sugerida y su `source`, si los datos estaban en el otro dispositivo y el email del umbral (asunto y cuerpo; uno solo).
- De B: lo que vio cada persona y los códigos HTTP de los pasos 3 y 4.
- De C: claves del JSON exportado y la línea `apps.sweep`.
- Registros `model.call` con `thread: "apps.classify"` (coste) y `apps.email_sent` / `apps.email_skipped`. Gasto total.
