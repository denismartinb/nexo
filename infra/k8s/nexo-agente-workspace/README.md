# Workspace aislado de Nexo Agente

- `workspace.yaml`: namespace `nexo-agente-workspace` en `nexo-autopilot`, cuenta de servicio del pod sin token, red denegada por defecto, cuota y admisión obligatoria de Jobs.
- `workspace-rbac.yaml`: Role y RoleBinding del mismo namespace. Los sujetos son los correos y los IDs numéricos de las dos cuentas de servicio de GCP de API y callbacks, no identificadores de usuarios finales. El Role permite crear, consultar y borrar Jobs, listar Pods y consultar sus logs; no concede lectura de Secrets.

En web y callbacks, `NEXO_WORKSPACE_NAMESPACE` debe ser `nexo-agente-workspace` y `NEXO_WORKSPACE_IMAGE` debe coincidir con la referencia completa por digest de la política de admisión en `workspace.yaml`. Si se cambia la imagen, hay que actualizar ambos juntos. El bucket de workspace sigue siendo `nexo-artifacts-mov-dev19`, independiente del bucket de resultados.

En una instalación nueva, un operador autorizado debe revisar y aplicar primero `workspace.yaml`, y después `workspace-rbac.yaml`, en el contexto de `nexo-autopilot`. Los manifiestos no contienen Secrets ni se aplican a los namespaces compartidos.
