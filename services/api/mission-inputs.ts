import { z } from 'zod'

const fileName = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}\.(?:pdf|png|jpe?g|gif|webp|xlsx?|ods|csv|tsv|txt|md)$/i
export const missionInputs = z.array(z.object({
  name: z.string().regex(fileName),
  data: z.string().min(4).max(95_576).refine(value => Buffer.from(value, 'base64').toString('base64') === value),
}).strict()).min(1).max(5).refine(files =>
  new Set(files.map(file => file.name.toLowerCase())).size === files.length &&
  files.reduce((sum, file) => sum + Buffer.from(file.data, 'base64').length, 0) <= 70 * 1024)
export type MissionInputs = z.infer<typeof missionInputs>
