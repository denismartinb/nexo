// El SDK conoce su límite inicial; la pasarela nunca recorta silenciosamente
// una respuesta de herramienta que podría contener un archivo completo.
export const sdkOutputTokens = 16_384
// P06: la pasarela admite hasta 64K (Opus, Sonnet, Haiku 5.5 y Fable 5.2 dan 128K); el SDK pide lo de turnLimits.
export const maxModelOutputTokens = 65_536
export const modelRequestTimeoutMs = 600_000
/** Salida del revisor de entregas (`/internal/runner/revise`): la de siempre, independiente del tope de la pasarela. */
export const reviseOutputTokens = 32_768

export type TurnLimits = { maxTurns: number; outputTokens: number }
/**
 * P06 · Límites revisados, solo con `broker.multi` encendida: 32K de salida (16K cortaba archivos largos escritos
 * con una herramienta) y 40 turnos. Apagada, los de siempre. Las cifras se recalibran con la línea base de P01.
 */
export function turnLimits(mode: 'off' | 'shadow' | 'on'): TurnLimits {
  return mode === 'on' ? { maxTurns: 40, outputTokens: 32_768 } : { maxTurns: 30, outputTokens: sdkOutputTokens }
}
