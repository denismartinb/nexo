export type FlowStep = { fill: string; value: string } | { select: string; value: string } | { check: string } | { click: string } |
  { reload: true } | { expect: string } | { expectNot: string }
export function parseFlow(value: unknown): { steps: FlowStep[]; problems?: undefined } | { problems: string[]; steps?: undefined }
export function runFlow(page: unknown, steps: FlowStep[], options?: { timeout?: number }): Promise<string[]>
