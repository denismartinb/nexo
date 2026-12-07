// El SDK conoce su límite inicial; la pasarela nunca recorta silenciosamente
// una respuesta de herramienta que podría contener un archivo completo.
export const sdkOutputTokens = 16_384
export const maxModelOutputTokens = 32_768
export const modelRequestTimeoutMs = 600_000
