# Herramientas de construcción F3

Construir la etapa de plantillas con:

```sh
docker build --target project-tools --build-arg NPM_REGISTRY="$BUILD_NPM_REGISTRY" \
  -t nexo-project-tools:local services/runner/templates
docker build -f services/runner/Dockerfile --build-arg RUNNER_BASE=nexo-project-tools:local \
  --build-arg NPM_REGISTRY="$BUILD_NPM_REGISTRY" -t nexo-runner:local .
```

Para desarrollo local, `BUILD_NPM_REGISTRY=https://registry.npmjs.org/`. Para producción, usa la URL del repositorio remoto npm de Artifact Registry en ambos builds y, si requiere autenticación, añade `--secret id=npmrc,src=<ruta>` a ambos. Fija el digest del manifiesto de `project-tools` en `RUNNER_BASE` si consumes la base desde un registro. En el Job, `NPM_REGISTRY` identifica el proxy interno de ejecución, no el registro usado durante el build. No incluyas tokens en la URL. npm usa `ignore-scripts=true` en los comandos del workspace y al instalar la plantilla y el verificador.

## Integración en F1/F2

- El runner de misiones usa la etapa `project-tools` como base, que contiene las plantillas y sus dependencias en `/opt/nexo/templates`, el verificador de navegador en `/opt/nexo/project-verification` y Chromium empaquetado. Copia la plantilla elegida a un directorio de trabajo nuevo y escribible dentro de `/work`; mantén `/opt/nexo` de solo lectura. Da a Chromium un directorio temporal escribible y un sandbox funcional; no uses el worker compartido.
- El pod de proyecto debe aplicar `projectSandboxLimits` (4 GiB y hasta 600 s para construir) y negar la salida salvo el endpoint del proxy de npm y las conexiones del broker que F1 configure fuera del shell. No concedas acceso directo al proxy público ni al servidor de metadatos. El registro remoto y esta política se configuran en la infraestructura del runner; npm no impone la política de red.
- Ante una misión web/de diseño, carga `designPrompt()` (lee `/opt/nexo/services/runner/prompts/design.md` en la imagen final). Tras editar la plantilla, añade pruebas funcionales al proyecto: `verifyProject(RunnerWorkspace, …)` no acepta una suite web vacía. En `review`, lee las capturas con `RunnerWorkspace.readFile` y pásalas junto con la lista de verificación al agente. En `revise`, el agente lee el diagnóstico y edita los archivos; el verificador no aplica parches ni aprueba una ronda por su cuenta.
- Solo después de pasar las comprobaciones se llama a `RunnerWorkspace.uploadArtifact` con el directorio `dist`. La persistencia/versionado, vista previa privada y publicación corresponden a F3-04/05/06; la verificación no publica ni presenta una vista previa al usuario.
