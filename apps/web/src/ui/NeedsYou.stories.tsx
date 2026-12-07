import type { Meta, StoryObj } from '@storybook/react-vite'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { InboxCard } from '@nexo/contracts/v21'
import { InboxItem } from './NeedsYou'
const client = new QueryClient()
const approval: InboxCard = { missionTitle: 'Respuesta a Laura', icon: 'mail', attention: {
  id: 'example', missionId: 'mission', kind: 'approval', title: '¿Envío este correo a Laura?', state: 'open', createdAt: 1,
  action: { verb: 'Enviar correo', target: 'Laura', summary: 'Confirmar la reunión del viernes a las 10:00.', risks: ['send'] },
  preview: { type: 'text', content: 'Hola, Laura. Perfecto, nos vemos el viernes a las diez. Un saludo.', editable: true },
  options: [{ id: 'approve', label: 'Revisar y enviar', style: 'primary' }] },
  actions: [{ id: 'approve', label: 'Revisar y enviar', primary: true, effect: 'open' }] }
const meta = { title: 'v2.1/Necesita tu OK', component: InboxItem, args: { card: approval, open: () => {} },
  decorators: [Story => <QueryClientProvider client={client}><div style={{ maxWidth: 350, padding: 24 }}><Story /></div></QueryClientProvider>] } satisfies Meta<typeof InboxItem>
export default meta
type Story = StoryObj<typeof meta>
export const Approval: Story = {}
export const Decision: Story = { args: { card: { ...approval, attention: { ...approval.attention, kind: 'decision', action: undefined, preview: undefined, title: '¿Qué opción prefieres para el viaje?' },
  actions: [{ id: 'choose', label: 'Elegir opción', primary: true, effect: 'open' }] } } }
export const Blocker: Story = { args: { card: { ...approval, attention: { ...approval.attention, kind: 'blocker', action: undefined, preview: undefined, title: 'Necesito el contrato para revisarlo' },
  actions: [{ id: 'upload', label: 'Subir archivo', primary: true, effect: 'upload' }] } } }
export const Unverifiable: Story = { args: { card: { ...approval, attention: { ...approval.attention, action: undefined },
  actions: [{ id: 'approve', label: 'Aprobar', primary: true, effect: 'resolve' }] } } }
