import type { Output } from '../../../../packages/contracts/src/outputs'
export type { Output }
export type OutputAction = { action: string; payload?: unknown; requiresApproval?: boolean }
export type OutputProps = { output: Output; onAction?: (action: OutputAction) => void | Promise<void> }
export const money = (value: number) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }).format(value)
