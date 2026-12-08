export type AppStore = {
  get(key: string): Promise<any>
  list(key: string): Promise<any[]>
  removeTree(key: string): Promise<void>
  transaction<T>(work: (tx: { get(key: string): Promise<any>; set(key: string, value: unknown): void; delete(key: string): void }) => Promise<T>): Promise<T>
}
export type Manifest = { version: 1; collections: Record<string, { label: string }>; tasks: Record<string, unknown>[]; timeZone: string
  classify?: { collection: string; text: string; target: string; labels: string[]; rules: Record<string, string[]>; fallback: string } }
export type AppSummary = { slug: string; url: string; members: string[]; owner: string; collections: string[]; tasks: string[]; updatedAt: number }
export const APPS_ROOT: string
export const APP_LIMITS: Readonly<Record<string, number>>
export function parseManifest(source: unknown): Manifest
export function ruleLabel(classify: NonNullable<Manifest['classify']>, value: string): string
export function periodKey(at: number, period: 'day' | 'week' | 'month', timeZone: string): string
export function userKeyOf(slug: string, email: string): string
export function validEmail(value: unknown): boolean
export function firestoreAppStore(firestore: import('@google-cloud/firestore').Firestore, usersCollection: string): AppStore
export function memoryAppStore(records?: Map<string, unknown>): AppStore & { records: Map<string, unknown> }
export class AppData {
  constructor(options: { db: AppStore; secret: string; now?: () => number; deliver?: (slug: string, id: string) => Promise<unknown>
    classifier?: (slug: string, text: string) => Promise<{ label?: string }>; log?: (event: Record<string, unknown>) => void })
  provision(input: { slug: string; uid: string; project: string; url: string; ownerEmail: string; manifest: unknown }): Promise<unknown>
  appsOf(uid: string): Promise<AppSummary[]>
  setMembers(uid: string, slug: string, emails: unknown): Promise<string[]>
  exportApp(uid: string, slug: string): Promise<unknown>
  eraseApp(uid: string, slug: string): Promise<void>
  exportAccount(uid: string): Promise<unknown[]>
  eraseAccount(uid: string): Promise<void>
  sweep(): Promise<{ apps: number; ran: number }>
}
export function deliverOutbox(input: { db: AppStore; slug: string; id: string; now?: () => number; log?: (event: Record<string, unknown>) => void
  send(email: { to: string; subject: string; text: string; appUrl: string; kind: string }): Promise<{ id?: string } | void> }): Promise<{ sent: boolean; reason?: string }>
export function classifyWithCap(input: { db: AppStore; slug: string; text: string; now?: () => number; capMicroCents?: number
  call(input: { system: string; user: string; uid: string }): Promise<{ text: string; costMicroCents?: number }> }): Promise<{ label?: string; fallback?: string }>
