import type { Meta, StoryObj } from '@storybook/react-vite'
import { ParticleOrb } from './ParticleZ'

const meta = { title: 'Brisa/ParticleOrb', component: ParticleOrb, args: { size: 88, state: 'idle' } } satisfies Meta<typeof ParticleOrb>
export default meta
type Story = StoryObj<typeof meta>
export const Idle: Story = {}
export const Working: Story = { args: { state: 'work' } }
export const Waiting: Story = { args: { state: 'wait' } }
export const Listening: Story = { args: { state: 'listen' } }
