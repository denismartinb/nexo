import { useState } from 'react'
import { LiveClaude } from './live-claude'
import type { ClaudeStatus } from './live-claude'

export function LiveSetup({ claude, setClaude, browser, post, start }: { claude: ClaudeStatus; setClaude(status: ClaudeStatus): void;
  browser: boolean; post<T>(path: string, data: unknown): Promise<T>; start(): void }) {
  const [step, setStep] = useState(0)
  return <section className="surface stack" aria-label="Instalación guiada">
    <h2>Configurar Nexo</h2>
    <p role="status">Paso {step + 1} de 4</p>
    {step === 0 && <LiveClaude status={claude} setStatus={setClaude} post={post} />}
    {step === 1 && <>
      <h3>Qué puede hacer</h3><p>Gemini prepara planes y ejecuta tareas de texto. {browser ? 'El navegador se puede usar en los sitios autorizados.' : 'El navegador aún no está habilitado para esta sesión.'}</p>
      <p>Los envíos externos necesitan aprobación y los entregables web son privados.</p>
    </>}
    {step === 2 && <>
      <h3>Correo de avisos</h3><p>Un administrador conecta el buzón de Google mediante Secret Manager. Mientras no haya credenciales se usa simulación. Los correos a terceros siempre requieren tu aprobación.</p>
      <p>Para revocar el acceso, revoca la autorización de Nexo en Google y desactiva la versión de la credencial en el proyecto.</p>
    </>}
    {step === 3 && <>
      <h3>Primer objetivo</h3><p>Describe qué quieres conseguir. Puedes empezar con un informe, una propuesta de página o un plan.</p>
      <button className="button primary" onClick={start}>Ir a nueva misión</button>
    </>}
    <div className="card-top">
      {step > 0 && <button className="button secondary" onClick={() => setStep(step - 1)}>Atrás</button>}
      {step < 3 && <button className="button secondary" onClick={() => setStep(step + 1)}>Continuar</button>}
    </div>
  </section>
}
