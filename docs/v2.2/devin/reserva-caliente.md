# Reserva caliente del Runner en dev19 (8:00–23:00, hora de Madrid)

Prompt para la sesión local de Claude Code de Denis (con su `gcloud`). Decisión de Denis del 8-dic-2026: opción 3, «nodo caliente en horario».

## Contexto

En el diagnóstico de la tanda 1, 6 de 33 Jobs del Runner esperaron entre 58 y 90 s a que Autopilot creara un nodo; con nodo libre arrancaron en 0,4-4,7 s. La rama `claude/zealous-mayer-ptvxdx` añade `infra/terraform/cluster/runner-warm.tf`:

- espacio de nombres `nexo-agente-capacidad` (Pod Security restringido);
- `PriorityClass` `nexo-agente-reserva` (valor -10, sin expulsar a nadie);
- `Deployment` `nexo-agente-runner-reserva`: un pod de relleno con la misma imagen, gVisor y tamaño que un Job del Runner (2 vCPU, 4 GiB, 2 GiB de disco). Cualquier misión lo expulsa al llegar y ocupa su nodo;
- dos `CronJob` (`nexo-agente-reserva-subir` a las 8:00, `-bajar` a las 23:00, `Europe/Madrid`) que lo escalan a 1 y a 0 con una cuenta que solo puede escalar ese Deployment.

Se activa en `envs/dev/cluster/main.tf` con `nexo_runner_warm = {}`; en prod sigue apagada.

## Qué hacer

1. `git fetch origin claude/zealous-mayer-ptvxdx` y trabaja sobre esa rama. No toques ramas, PR ni despliegues `devin/*` ni `v21-r*`.
2. Comprueba si el clúster de dev19 se gestiona con `infra/terraform/envs/dev/cluster` (estado en GCS, prefijo `nexo-agente/dev/cluster`).
   - **Si se gestiona:** `terraform plan` limitado a lo nuevo, con `-target` para `module.cluster.kubernetes_namespace_v1.runner_warm`, `module.cluster.kubernetes_priority_class_v1.runner_warm`, `module.cluster.kubernetes_deployment_v1.runner_warm`, `module.cluster.kubernetes_service_account_v1.runner_warm`, `module.cluster.kubernetes_role_v1.runner_warm`, `module.cluster.kubernetes_role_binding_v1.runner_warm` y `module.cluster.kubernetes_manifest.runner_warm_schedule`. Si el plan quiere crear, cambiar o destruir **cualquier otra cosa**, para y avísame con el plan. Si solo crea esos recursos, aplícalo.
   - **Si no se gestiona así:** no lo inventes. Para y cuéntame cómo está desplegado el Runner (espacio de nombres, quién crea los Jobs, imagen) para adaptar el cambio.
3. Arranca la reserva sin esperar a las 8:00 (si es de día): `kubectl -n nexo-agente-capacidad create job --from=cronjob/nexo-agente-reserva-subir subir-manual`. Comprueba que el Job termina bien y que el pod `nexo-agente-runner-reserva-*` llega a `Running` (la primera vez tardará lo que tarde Autopilot en dar el nodo).
4. **Medida.** Con la reserva arriba, lanza 3 misiones cortas seguidas desde la web de dev19 (por ejemplo «¿Qué día de la semana cae el 1 de enero de 2027?»), dejando unos 3 minutos entre una y otra para que la reserva vuelva a tener nodo. Para cada Job del Runner apunta la diferencia entre `creationTimestamp` del pod y `startedAt` de su contenedor (`kubectl -n nexo-agente-runner get pod -o json`). Repite lo mismo con dos misiones lanzadas a la vez.
5. Comprueba el horario: `kubectl -n nexo-agente-capacidad get cronjob` (horario, zona y última ejecución) y, si estás despierto pasadas las 23:00, que la reserva ha bajado a 0.
6. Gasto: esta tanda no llama a modelos salvo las misiones de la medida (Haiku/Opus, céntimos). La reserva cuesta lo que un pod de 2 vCPU y 4 GiB en Autopilot durante 15 h al día; apunta el precio por hora que muestre la consola si lo ves.

## Qué quiero recibir

- El plan de Terraform (o por qué no se aplicó).
- Para cada misión: tiempo de pod creado → contenedor en marcha, y si arrancó en el nodo de la reserva.
- Lo mismo con dos misiones a la vez (la segunda puede esperar nodo: con una reserva solo hay un hueco).
- Estado de los CronJob y cualquier error de sus Jobs (`kubectl logs`).
- Si algo de Pod Security, gVisor o la cuota bloquea el pod de relleno, el mensaje exacto.
