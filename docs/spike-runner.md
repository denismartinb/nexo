# F1-00: validación del SDK del agente

## Resultado observado

SDK `@anthropic-ai/claude-agent-sdk` **0.3.337**, Node 24, modelo de razonamiento
`claude-opus-5-5` en Vertex `global`. La ejecución de referencia del 6 de diciembre
de 2026 completó los seis puntos del spike con 11 llamadas al modelo. No es el
runner desplegado: esta PR valida las primitivas antes de conectarlas al producto.

| Requisito | Resultado de la prueba real |
| --- | --- |
| Bucle con herramientas y búsqueda | `echo` MCP y `web_search` MCP ejecutados; búsqueda con fuentes de Google Search en Vertex. |
| Corrección durante la sesión | Un generador async entrega un segundo mensaje al terminar el primer `echo`, antes de cerrar el turno. Su valor aleatorio se ejecuta y recuerda. |
| Permitir, denegar, esperar | `canUseTool` deniega el valor prohibido sin ejecutarlo; mantiene otro pendiente 800 ms y luego lo permite. |
| Matar y reanudar | Se copia el perfil, se mata el proceso con `SIGKILL` y se reanuda en otro proceso con `resume: sessionId`. Recuerda dos valores aleatorios, sin repetir los `echo` terminados. |
| Subagente | La herramienta nativa `Agent` ejecuta `investigator`, que llama al MCP restringido y devuelve un tercer valor. |
| Tokens por turno | Cada evento `result` contiene `usage` y `modelUsage`; se comprueba que todos los turnos reportan salida. |

No hace falta sustituir el SDK por un bucle de mensajes propio por limitaciones
de inyección, permisos o reanudación. **Esto no demuestra idempotencia de una
operación externa interrumpida a mitad:** F1-01 necesita un registro durable por
`toolUseId`, y F1-02 aún debe demostrar recuperación del Job en GKE.

## Búsqueda

La búsqueda nativa `WebSearch` de Anthropic está rechazada por la política Vertex
del proyecto. No se modifica esa política. `web_search` es una herramienta MCP
propia que usa el grounding de Google Search con `gemini-2.5-flash`, como permite
la alternativa de F1-03. Devuelve extracto, fuentes y consumo, separados del
modelo que razona. El servicio exige consultas y fuentes en `groundingMetadata`:
no etiqueta una respuesta sin grounding como una búsqueda real.

Las fuentes pueden ser URLs oficiales de redirección de Google, no las URLs
canónicas. Hay que visitarlas con `web_fetch` antes de afirmar que se comprobó su
contenido. Se conserva `searchEntryPoint` para la atribución y sugerencias que
deberá presentar la interfaz al integrar la búsqueda; no se debe insertar su HTML
sin aislamiento en la aplicación.

## Reproducir

Desde `services/runner`, con ADC autorizado para `mov-dev19` o la credencial del
despliegue en `GCP_DEV19_SA_KEY` (JSON o base64):

```sh
npm ci
npm run check
npm test
npm run spike
```

El spike usa Vertex y **consume cuota real**. No se ejecuta en CI. Por defecto
guarda `report.json`, perfiles y transcripciones bajo `.spike/`, ignorado por Git;
`SPIKE_ROOT` permite otro directorio. Nunca guardar esos perfiles en el repositorio.

El proxy solo escucha en loopback y exige una clave local efímera. La credencial
GCP permanece en el proceso padre: se comprueba que no llega al hijo del SDK.
La búsqueda usa las credenciales del padre, no una herramienta shell con acceso
a ellas. La configuración del SDK no carga settings, skills ni MCPs del disco.

Se limitan a 20 las llamadas al modelo y a 4.096 los tokens de cada respuesta;
cada consulta SDK tiene límite de turnos, presupuesto y timeout. El código de
proxy dentro de `spike/` es **solo una sonda local**, no una frontera de seguridad
ni un endpoint de producción.

## Compatibilidad observada y límites

- Vertex no acepta `context_management` de este cliente; la sonda lo omite.
- El valor `thinking.display=updates` se adapta a `summarized`.
- Se omite `output_config` de cada mensaje; se conserva el de la petición.
- El SDK conserva su perfil en `HOME`/`CLAUDE_CONFIG_DIR`. En producción habrá que
  guardarlo de forma privada en cada turno y restaurarlo antes de `resume`.
- `canUseTool` no es suficiente para interceptar todas las herramientas nativas
  autoautorizadas: el runner debe aplicar también `PreToolUse`, y limitar el tipo
  de subagente y sus herramientas. El spike no concede shell ni archivos nativos.
- No se han validado aquí SIGTERM durante una herramienta, pausa prolongada,
  edición de aprobaciones, control de presupuesto diario, aislamiento entre
  usuarios, despliegue GKE ni la interfaz IAP. Pertenecen a F1-01 en adelante.

## Referencias

- [Referencia TypeScript del SDK](https://platform.claude.com/docs/en/agent-sdk/typescript).
- Declaraciones de la versión instalada: `McpSdkServerConfig.tools`, `Options`,
  `PreToolUseHookInput`, `spawnClaudeCodeProcess`, `SDKUserMessage` y `SDKResultMessage`.
- [Grounding con Google Search en Vertex](https://cloud.google.com/vertex-ai/generative-ai/docs/grounding/grounding-with-google-search).
