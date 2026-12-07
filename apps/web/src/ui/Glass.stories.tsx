import type { Meta, StoryObj } from '@storybook/react-vite'
import { Glass, Lens } from './Glass'
const meta = { title: 'v2.1/Liquid Glass', component: Glass, parameters: { layout: 'centered' } } satisfies Meta<typeof Glass>
export default meta
type Story = StoryObj<typeof meta>
export const Navigation: Story = { render: () => <Glass as="nav" aria-label="Ejemplo de navegación" style={{ display: 'flex', gap: 8, padding: 8, borderRadius: 999 }}><Lens active><button className="nx-sheet-action">Inicio</button></Lens><Lens active={false}><button className="nx-sheet-action">Misiones</button></Lens></Glass> }
export const Button: Story = { render: () => <Glass as="button" className="nx-icon-button" aria-label="Añadir">+</Glass> }
export const Skeleton: Story = { render: () => <div className="sk" role="status" aria-label="Preparando resultado" style={{ width: 280, height: 160 }} /> }
