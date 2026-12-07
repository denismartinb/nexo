import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { Hero } from './Hero'

const meta = {
  title: 'Brisa/Hero', component: Hero,
  args: {
    state: 'idle', status: 'Todo al día', clock: '16:30',
    working: 0, pending: 0, typingSignal: 0, burstSignal: 0,
    onChat: fn(), onHome: fn(), onSettings: fn(),
  },
} satisfies Meta<typeof Hero>
export default meta
type Story = StoryObj<typeof meta>
export const Idle: Story = {}
export const Working: Story = { args: { state: 'work', working: 2, status: 'Tu equipo está trabajando' } }
export const Waiting: Story = { args: { state: 'wait', pending: 1, status: 'Necesito tu OK para seguir' } }
export const Loading: Story = { args: { loading: true, status: 'Preparando tu día…' } }
export const Mobile: Story = { globals: { viewport: { value: 'mobile', isRotated: false } } }
