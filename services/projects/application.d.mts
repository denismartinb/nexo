type Session = { uid: string; canModerate?: boolean }
export function projectApplication(options: {
  authenticate(request: Request): Promise<Session | undefined>
  allowedUploadPrefix(input: { uid: string; missionId: string; artifactId: string }): string | undefined
  verifiedBuild?(input: { uid: string; id: string; missionId: string; artifactId: string; uri: string }): Promise<boolean>
  env: NodeJS.ProcessEnv
}): { handler(request: Request): Promise<Response | undefined> }
