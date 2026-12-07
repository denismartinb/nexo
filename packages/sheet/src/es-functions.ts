export const ES_FUNCTIONS: Record<string, string> = {
  SUMA: 'SUM', PROMEDIO: 'AVERAGE', SI: 'IF', BUSCARV: 'VLOOKUP', BUSCARH: 'HLOOKUP',
  CONTAR: 'COUNT', CONTARA: 'COUNTA', CONTARSI: 'COUNTIF', 'CONTAR.SI': 'COUNTIF', 'SUMAR.SI': 'SUMIF',
  'SUMAR.SI.CONJUNTO': 'SUMIFS', MAX: 'MAX', MIN: 'MIN', REDONDEAR: 'ROUND',
  'REDONDEAR.MAS': 'ROUNDUP', 'REDONDEAR.MENOS': 'ROUNDDOWN', ENTERO: 'INT', ABS: 'ABS',
  Y: 'AND', O: 'OR', NO: 'NOT', 'SI.ERROR': 'IFERROR', CONCATENAR: 'CONCATENATE',
  IZQUIERDA: 'LEFT', DERECHA: 'RIGHT', EXTRAE: 'MID', LARGO: 'LEN', MAYUSC: 'UPPER', MINUSC: 'LOWER',
  ESPACIOS: 'TRIM', RAIZ: 'SQRT', POTENCIA: 'POWER', RESIDUO: 'MOD', PRODUCTO: 'PRODUCT',
  MEDIANA: 'MEDIAN', FECHA: 'DATE', AÑO: 'YEAR', MES: 'MONTH', DIA: 'DAY', HOY: 'TODAY',
}
// Quoted literals must not be translated (including escaped double quotes).
export function englishFormula(formula: string) {
  return formula.replace(/"(?:[^"]|"")*"|[A-ZÁÉÍÓÚÑ.]+(?=\s*\()|VERDADERO|FALSO|;/gi, token => {
    if (token.startsWith('"')) return token
    if (token === ';') return ','
    const upper = token.toUpperCase()
    return upper === 'VERDADERO' ? 'TRUE' : upper === 'FALSO' ? 'FALSE' : ES_FUNCTIONS[upper] ?? token
  }).replace(/^=/, '')
}
