# Referencias de diseño del MVP

Nexo se inspira en las recetas YAML y el catálogo de extensiones de [Goose](https://goose-docs.ai/) de Block, distribuido bajo [Apache License 2.0](https://github.com/block/goose/blob/main/LICENSE). El MVP no copia ni distribuye código de Goose, OpenBot u OpenClaw. El motor de misiones, las recetas y la política de herramientas se implementan en Nexo.

El worker sigue el diseño público de [OpenBot para el inicio de sesión de Claude](https://github.com/nightly-labs/openbot/blob/f767c0e509fd1388fa2d94556b0db5d121de69c4/src/backend/agent/cli-code-login.ts), sin copiar su código. Usa las distribuciones oficiales sin modificar de Claude Code y [Claude Agent SDK](https://platform.claude.com/docs/en/agent-sdk/overview), sujetas a los términos de Anthropic.
