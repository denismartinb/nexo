# Avisos de aprobación en Brisa

Nexo pide permiso al pulsar «Activar notificaciones» en una decisión o en Ajustes. La PWA no guarda credenciales ni datos para trabajar sin conexión. Si no se configura Web Push, los avisos funcionan mientras Nexo está abierto.

Para avisar con Nexo cerrado, configura **la misma** clave privada VAPID P-256 en formato JWK como secreto `NEXO_WEB_PUSH_JWK` y un contacto `NEXO_WEB_PUSH_CONTACT=mailto:…` tanto en **nexo-agente** como en **nexo-agente-callbacks**. La salida HTTPS de callbacks debe llegar a FCM, Mozilla y Apple según los navegadores admitidos. Si cambias la clave, vuelve a activar las suscripciones. No requiere migraciones ni índices nuevos: los endpoints se guardan en el documento de preferencias existente y el worker solo consulta decisiones activas con el índice del día.

El push no transporta texto de encargos, credenciales ni datos de decisión. Con la sesión IAP vigente, el worker consulta los avisos de la cuenta con la suscripción registrada. Si no puede verificarla, solo muestra «Abre Nexo». «Aprobar» se ofrece únicamente para preparación privada: el backend comprueba titular, versión, vigencia y tipo de acción. El resto se revisa en el chat con «Ver». Si el navegador no publica botones en sus avisos, tocar la notificación abre el chat.
