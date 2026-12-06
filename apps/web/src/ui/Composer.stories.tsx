import { useEffect, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { Composer } from './Composer'

const meta = {
  title: 'Brisa/Composer', component: Composer,
  args: { value: '', onChange: fn(), onSubmit: fn(), busy: false, ready: true },
  render: function Playground(args) {
    const [value, setValue] = useState(args.value)
    useEffect(() => setValue(args.value), [args.value])
    return <Composer {...args} value={value} onChange={setValue} />
  },
} satisfies Meta<typeof Composer>
export default meta
type Story = StoryObj<typeof meta>
export const Empty: Story = {}
export const Draft: Story = { args: { value: 'Prepara una propuesta para mi estudio.' } }
export const Long: Story = { args: { chat: true, value: 'Incluye este detalle en la propuesta. '.repeat(50) } }
export const Sending: Story = { args: { busy: true, value: 'Prepara una propuesta para mi estudio.' } }
export const Mobile: Story = { globals: { viewport: { value: 'mobile', isRotated: false } } }
