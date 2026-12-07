declare module 'fast-formula-parser' {
  class Parser {
    static FormulaError: new (error: string) => Error
    constructor(options?: Record<string, unknown>)
    parse(formula: string, position?: { row: number; col: number; sheet: string }): unknown
  }
  export default Parser
}
