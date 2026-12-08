// P16 · email_self: el agente manda el resultado por email a la propia persona. No elige destinatario: lo fija el
// servidor. Sin OK (solo puede llegarle a ella). Una vez por ejecución; el servidor lo hace idempotente por llamada.
import { z } from 'zod'
import { define } from './types.ts'

export const emailSelf = define({
  subject: z.string().trim().min(1).max(150),
  body: z.string().trim().min(1).max(20_000),
}, 'Envía un email a la propia persona que te hizo el encargo (su dirección la fija Nexo; no puedes elegir ni escribir destinatario). ' +
  'Úsalo cuando te pida el resultado por email, o en una rutina que lo pide. Pon el contenido completo en body (Markdown sencillo: títulos, ' +
  'listas, negrita), con los datos y su fuente, no solo un enlace. Un solo email por ejecución. Para escribir a cualquier otra persona usa el ' +
  'conector de correo, que pide aprobación. Si falla, da el resultado en la conversación y no lo reintentes.',
  ({ subject }) => 'Enviándote un email: ' + subject.slice(0, 60),
  async ({ emailSelf }, input, id) => {
    if (!emailSelf) return { error: true, text: 'El email propio no está disponible en esta misión. Da el resultado en la conversación.' }
    const result = await emailSelf({ id, ...input })
    return { text: result.text, ...(result.sent || result.shadow ? {} : { error: true }) }
  })
