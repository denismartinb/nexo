# Fase 5 · Producto

**Objetivo:** que cualquier persona pueda entrar, usarlo sin ayuda y que la operación sea sostenible.

---

## F5-01 · Acceso
- Inicio de sesión con Google mediante Identity Platform. Lista de espera con códigos de invitación mientras sea beta.
- IAP deja de ser el control de acceso de la web pública; se mantiene solo en entornos internos.
- Primer uso en tres pantallas como máximo: nombre y zona horaria (detectada), conectar Google (opcional, se puede saltar) y primer objetivo con tres ejemplos. Sin códigos de Claude ni elección de modelo.

## F5-02 · Varios usuarios de verdad
- Reglas de aislamiento probadas: suite que intenta leer y escribir datos de otro usuario por cada ruta.
- Cuotas por usuario: misiones simultáneas (3), presupuesto diario, rutinas, almacenamiento.
- Exportar mis datos y borrar mi cuenta (borra Firestore, Cloud Storage, secretos, perfil de navegador y sitios publicados).

## F5-03 · Planes y uso
- Pantalla Uso: coste del mes, por misión y por rutina.
- Estructura para planes (gratuito con tope, de pago) aunque el cobro no se active todavía. Integración de pagos solo cuando el titular lo decida.

## F5-04 · Entornos e infraestructura
- Terraform con módulos (`modules/{api,runner,browser,sites,data}`) y entornos (`envs/dev`, `envs/prod`) por variables: proyecto, región, dominio, correos. Nada de `mov-dev19` como literal.
- Imágenes base fijadas por digest. Despliegue por GitHub Actions con Workload Identity Federation, sin claves.
- Firestore con recuperación a un punto en el tiempo; ciclo de vida en buckets (capturas de navegador 30 días, versiones no activas 90 días).
- PodDisruptionBudget y sondas de vida donde queden servicios fijos.

## F5-05 · Operación
- Panel y alertas de arquitectura 13.
- Página de estado interna y runbook por alerta en `docs/runbooks/`.
- Evaluaciones automáticas: conjunto de 30 misiones de referencia con criterios comprobables, ejecutado cada noche contra dev; informe de tasa de éxito, coste y duración. Ninguna versión sube a producción si la tasa cae más de 5 puntos.

## F5-06 · Seguridad y cumplimiento
- Prueba de penetración enfocada en: inyección de instrucciones desde web y correo, escape del sandbox, robo de sesión del navegador, abuso de sitios publicados.
- Política de uso aceptable y filtros para sitios publicados (phishing, suplantación).
- Registro de auditoría consultable por el usuario: qué hizo Nexo en mi nombre y quién lo aprobó.
- Revisión legal de términos de los proveedores de modelo y de los conectores antes de abrir a terceros.

## F5-07 · Canales adicionales (opcional)
- Telegram y WhatsApp como canal de entrada y de aprobación: mismo hilo, mismas tarjetas con botones.
- Correo entrante: reenviar un correo a una dirección propia del usuario crea una misión.

## F5-08 · Limpieza final
- Borrar alias de rutas antiguas, `prototype/demo`, motor antiguo, `claude-worker`, variables `NEXO_ENABLE_CLAUDE_CODES`, catálogo de 24 modelos.
- README, diagrama y `ANALISIS.md` / `PLAN.md` antiguos sustituidos por la documentación vigente.
