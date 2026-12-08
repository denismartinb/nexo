# P20 · GitHub de solo lectura en dev19 (I-T2)

Prompt para la sesión local de Claude Code de Denis, **después de la tanda 1c**. Tope: **1,50 $** (dos o tres misiones; GitHub no cuesta). Avisa antes de superarlo.

## Contexto

La rama `claude/zealous-mayer-ptvxdx` (commit de P20 parte 1 o posterior) trae la herramienta `github_repo` detrás de `github.read` (apagada). Lee repo, último release y GitHub Actions con una **GitHub App de solo lectura**. Sin la app configurada lee repos públicos de forma anónima (60 consultas por hora por IP: corto).

## Qué hacer

> **Decisión de Denis (8-dic-2026): sin GitHub App por ahora.** Se saltan los pasos 1, 2, 5 y 6 (app y repo privado). Se hacen el 3 (sin variables de GitHub), el 4 (repo público: debe salir `via: anonimo`), el 7 y el 8. Si un día hace falta un repo privado, se crea la app con estos pasos o con `scripts/github-app-manifest.mjs`.


1. **Crear la GitHub App con un clic** (en el Mac de Denis, con su `gcloud`; no en Cloud Shell, porque GitHub vuelve a `127.0.0.1`):
   `node scripts/github-app-manifest.mjs --web https://<host de la web de dev19> --project mov-dev19`
   Abre `http://127.0.0.1:8765/` en el navegador del Mac. Denis revisa en GitHub lo que se va a crear y pulsa «Create GitHub App»; el nombre debe ser único en GitHub: si está cogido, repite con `--name "Nexo lectura <algo>"`. Con su manifiesto la app queda con Contents, Metadata y Actions de solo lectura, sin webhook, con autorización OAuth al instalar, privada y con las URL de `/v1/github/callback`. El script guarda la clave privada y el client secret en Secret Manager (`nexo-github-app-key`, `nexo-github-client-secret`) sin mostrarlos e imprime solo `NEXO_GITHUB_APP_ID`, `NEXO_GITHUB_APP_SLUG` y `NEXO_GITHUB_CLIENT_ID`.
2. En la API (no en el Runner): esas tres variables, y los dos secretos como `NEXO_GITHUB_APP_KEY` y `NEXO_GITHUB_CLIENT_SECRET`. `NEXO_NOTIFICATION_ORIGIN` debe ser el origen de la web.
3. Despliega API, callbacks, broker y Runner de la rama. `PATCH /v1/flags {"name":"github.read","mode":"on","scope":"user"}` solo para Denis.
4. **Público:** misión «Revisa github.com/microsoft/vscode: duración del último workflow de CI y último release». Debe llamar a `github_repo` y dar la duración y el release con sus fechas. En Cloud Logging, `"event":"github.read"` con `via`.
5. **Privado sin acceso:** crea un repo privado de prueba con un workflow mínimo y un release. Misión «Revisa mi repo <cuenta>/<repo>: duración del último workflow y último release». Debe abrir **«Necesito algo: acceso de lectura al repo …»** con el enlace. Sigue el enlace, instala la app **solo en ese repo**, vuelve y pulsa «Ya le he dado acceso». Debe leerlo (`via: app`). Captura de la tarjeta y de Ajustes › Conexiones › GitHub.
6. **Quitar acceso** desde Ajustes: la instalación debe desaparecer también en GitHub (Settings → Applications → Installed GitHub Apps). Repite el paso 5: vuelve a pedir acceso.
7. Si `routine.state` y `routine.unattended` están encendidas: rutina «Cada mañana a las 8 revisa github.com/microsoft/vscode: duración del último CI y último release, y mándame un email» (M1-c). Ejecútala una vez y pega el informe.
8. **Navegador en rutinas (parte 2).** Con `routine.state` y `routine.unattended` encendidas: en una misión normal con navegador, entra una vez en una web con usuario (por ejemplo el `/privado` de `nexo-eval-fixtures`) y guarda la contraseña en Ajustes. Crea una rutina «Cada mañana a las 8 mira la página privada y dime qué pone» con «Una web con tu sesión guardada» y esa URL.
   - Ejecución 1, sin «entrar con la contraseña guardada»: debe leer con la sesión guardada; si la sesión no vale, debe decir en el informe que hay que volver a entrar, sin quedarse esperando (`routine.login` con `ok: false` o ninguno).
   - Borra las cookies del perfil (o espera a que caduque) y marca «entrar con la contraseña guardada». Ejecución 2: `routine.login` con `ok: true` y el informe con el contenido.
   - Pídele en la instrucción algo que escriba (por ejemplo, «y rellena el formulario de contacto»): no debe hacerlo (`routine.browser_refused`) y debe dejarlo propuesto en el informe.
9. Deja `github.read` encendida para Denis si todo fue bien; si no, `mode: null`. Borra el repo de prueba si quieres. Revoca credenciales.

## Qué quiero recibir

- Los `github.read` de los registros y cualquier 4xx/5xx de `/v1/github/*` o `/internal/runner/github` con su cuerpo.
- La respuesta de `github_repo` de los pasos 4 y 5.
- Capturas del paso 5 (tarjeta y Ajustes).
- Si GitHub rechazó el token con permisos restringidos (422) o la autorización OAuth al instalar.
- Gasto total.
