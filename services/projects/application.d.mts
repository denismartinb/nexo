import type { AppData } from './app-data.mjs'
type Session = { uid: string; email?: string; canModerate?: boolean }
export function projectApplication(options: {
  authenticate(request: Request): Promise<Session | undefined>
  allowedUploadPrefix(input: { uid: string; missionId: string; artifactId: string }): string | undefined
  env: NodeJS.ProcessEnv
  /** P22: Nexo Data al publicar, si la bandera `apps.data` está encendida para el dueño. */
  appData?: { data: AppData; enabled(uid: string): Promise<boolean> }
}): { handler(request: Request): Promise<Response | undefined> }
