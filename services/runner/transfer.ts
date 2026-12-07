import { createHash } from 'node:crypto'

export const maxArtifactArchive = 52 * 1024 * 1024
export const maxArtifactContent = 50 * 1024 * 1024
export const maxRunnerObject = 24 * 1024 * 1024
export const artifactChunkSize = 16 * 1024 * 1024
export const maxModelRequest = 12 * 1024 * 1024
export const artifactDigest = (files: Map<string, Buffer>) => {
  const hash = createHash('sha256')
  for (const name of [...files.keys()].sort()) {
    hash.update(name + '\0')
    hash.update(createHash('sha256').update(files.get(name)!).digest())
  }
  return hash.digest('hex')
}
