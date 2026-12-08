export const MIN_TARGET: number
export const SYSTEM_FONTS: string[]
type Appearance = { background: string; color: string }
export function pageDesign(page: unknown, options: { mobile: boolean }): Promise<{ problems: string[]; appearance: Appearance }>
export function darkModeProblems(light: Appearance, dark: Appearance): string[]
export function brandProblemsIn(file: string, text: string | undefined): string[]
export function brandScan(root: string): Promise<string[]>
