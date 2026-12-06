# Herramientas de construcción F3

Construir la etapa de plantillas con:

```sh
docker build --target project-tools -t nexo-project-tools services/runner/templates
```

Para producción, el build recibe `--build-arg NPM_REGISTRY=<URL del repositorio remoto npm de Artifact Registry>` y, si lo necesita el registro, `--secret id=npmrc,src=<ruta>`. No se incluye ningún token en la imagen. npm usa `ignore-scripts=true` tanto para la plantilla como para el verificador; por defecto ningún script de instalación está permitido.

## Integración en F1/F2

- El runner de misiones usa la etapa `project-tools` como base, que contiene las plantillas y sus dependencias en `/opt/nexo/templates`, el verificador de navegador en `/opt/nexo/project-verification` y Chromium empaquetado. Copia la plantilla elegida a un directorio de trabajo nuevo y escribible dentro de `/work`; mantén `/opt/nexo` de solo lectura. Da a Chromium un directorio temporal escribible y un sandbox funcional; no uses el worker compartido.
- El pod de proyecto debe aplicar `projectSandboxLimits` (4 GiB y hasta 600 s para construir) y negar la salida salvo el endpoint del proxy de npm y las conexiones del broker que F1 configure fuera del shell. No concedas acceso directo al proxy público ni al servidor de metadatos. El registro remoto y esta política se configuran en la infraestructura del runner; npm no impone la política de red.
- Ante una misión web/de diseño, carga `designPrompt()`. Tras editar la plantilla, llama a `verifyProject(RunnerWorkspace, …)`. En `review`, lee las capturas con `RunnerWorkspace.readFile` y pásalas junto con la lista de verificación al agente. En `revise`, el agente lee el diagnóstico y edita los archivos; el verificador no aplica parches ni aprueba una ronda por su cuenta.
- Solo después de pasar las comprobaciones se llama a `RunnerWorkspace.uploadArtifact` con el directorio `dist`. La persistencia/versionado, vista previa privada y publicación corresponden a F3-04/05/06; la verificación no publica ni presenta una vista previa al usuario.
