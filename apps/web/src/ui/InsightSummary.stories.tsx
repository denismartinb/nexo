import type { Meta, StoryObj } from '@storybook/react-vite'
import { InsightSummary } from './InsightSummary'
import { insightSeries } from './insight-series'

const meta = { component: InsightSummary, args: {
  series: insightSeries('| Fecha | Ventas |\n| --- | --- |\n| 2026-10-01 | 80 € |\n| 2026-10-03 | 100 € |\n\nFuente: Facturas')!,
} } satisfies Meta<typeof InsightSummary>
export default meta
type Story = StoryObj<typeof meta>
export const Daily: Story = {}
export const Mobile: Story = { globals: { viewport: { value: 'mobile', isRotated: false } } }
