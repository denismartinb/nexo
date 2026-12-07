import type { Firestore } from '@google-cloud/firestore'
import type { Artifact } from '../../packages/contracts/src/events.ts'

export function isProjectError(error: unknown): error is Error & { status: number }

export function projectStorage(env: NodeJS.ProcessEnv, firestore: Firestore): {
  write(name: string, bytes: Buffer): Promise<void>
  read(name: string): Promise<Buffer | undefined>
  checkout(uid: string, id: string, version: number | undefined, write: (path: string, bytes: Buffer) => Promise<void>): Promise<number | undefined>
  ingest(input: { uid: string; projectId: string; missionId: string; launchSeq: number; artifactId: string; uri: string; title: string; manifestDigest: string }): Promise<Artifact>
}
