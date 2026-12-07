import type { Meta, StoryObj } from '@storybook/react-vite'
import { OutputCard } from '../outputs/OutputCard'
import { outputs } from './output-fixtures'

const meta = { title: 'Resultados/Galería', component: OutputCard, parameters: { layout: 'padded' } } satisfies Meta<typeof OutputCard>
export default meta
type Story = StoryObj<typeof meta>
export const Comparativa: Story = { args: { output: outputs[0] } }
export const Productos: Story = { args: { output: outputs[1] } }
export const Linea: Story = { args: { output: outputs[2] } }
export const Donut: Story = { args: { output: outputs[3] } }
export const Itinerario: Story = { args: { output: outputs[4] } }
export const Mapa: Story = { args: { output: outputs[5] } }
export const Imagenes: Story = { args: { output: outputs[6] } }
export const Lienzo: Story = { args: { output: outputs[7] } }
export const Presentacion: Story = { args: { output: outputs[8] } }
export const Web: Story = { args: { output: outputs[9] } }
export const EnVivo: Story = { args: { output: outputs[10] } }
export const Correo: Story = { args: { output: outputs[11] } }
export const Pasos: Story = { args: { output: outputs[12] } }
export const Fuentes: Story = { args: { output: outputs[13] } }
export const Cita: Story = { args: { output: outputs[14] } }
export const Quiz: Story = { args: { output: outputs[15] } }
export const AntesDespues: Story = { args: { output: outputs[16] } }
export const Audio: Story = { args: { output: outputs[17] } }
export const MiniApp: Story = { args: { output: outputs[18] } }
export const Logro: Story = { args: { output: outputs[19] } }
export const Galeria: Story = { args: { output: outputs[0] }, render: () => <div style={{ display: 'grid', gap: 24, maxWidth: 720, margin: 'auto' }}>{outputs.map(output => <OutputCard key={output.component} output={output} />)}</div> }
