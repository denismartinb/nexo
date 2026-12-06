import { z } from 'zod'
import { define, filePath, json } from './types.ts'

export const artifact = define({
  kind: z.enum(['document', 'table', 'chart', 'web', 'file']), title: z.string().trim().min(1).max(120), path: filePath,
}, 'Guarda un entregable: ruta al archivo o, para web, directorio relativo al workspace.',
({ title }) => 'Guardando: ' + title, async ({ workspace, store, missionId }, { kind, title, path }, toolUseId) => {
  const staging = '.nexo-deliverables/' + toolUseId
  if (kind !== 'web') {
    const name = path.split('/').at(-1) ?? ''
    const data = await workspace.readFile(path)
    await workspace.writeFile(staging + '/' + name, data)
  }
  const { uri, artifactId } = await workspace.uploadArtifact(kind === 'web' ? path : staging, { kind, title })
  const artifact = { id: artifactId, kind, title, version: 1, href: `/v1/missions/${encodeURIComponent(missionId)}/artifacts/${encodeURIComponent(artifactId)}` }
  await store.artifact({ ...artifact, gcsPath: uri })
  await store.emit({ type: 'artifact.created', artifact })
  return json({ artifact })
})
