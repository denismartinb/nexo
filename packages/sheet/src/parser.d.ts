declare module 'fast-formula-parser' {
  class Parser {
    constructor(options?: Record<string, unknown>)
    parse(formula: string, position?: { row: number; col: number; sheet: string }): unknown
  }
  export default Parser
}
