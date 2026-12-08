import { z } from 'zod'
import { define, filePath, json } from './types.ts'

export const artifact = define({
  kind: z.enum(['document', 'table', 'chart', 'web', 'file']), title: z.string().trim().min(1).max(120), path: filePath,
  template: z.enum(['web', 'static']).optional(),
}, 'Guarda un entregable: ruta al archivo o, para web, directorio del proyecto y plantilla web o static.',
({ title }) => 'Guardando: ' + title, async ({ workspace, store, missionId, project, signal, apps, appsData, design }, { kind, title, path, template }, toolUseId) => {
  let upload
  if (kind === 'web') {
    if (!project || !template) return { error: true, text: 'La entrega web requiere una plantilla y una verificación habilitada.' }
    const result = await project.verify({ cwd: path, title, template, ...(apps === 'on' && template === 'web' ? { app: true, ...(appsData === 'on' ? { data: true } : {}) } : {}),
      ...(template === 'web' && design && design !== 'off' ? { design } : {}) }, signal)
    if (!result.ok) return { error: true, text: JSON.stringify({
      message: result.reason === 'revision_incomplete'
        ? 'La corrección automática no se completó y no se ha cambiado ningún archivo. Corrige tú estos problemas editando los archivos de ' + path + '/ y después vuelve a llamar a artifact_save; no lo repitas sin cambios.'
        : 'El proyecto no ha superado la verificación. Se agotaron las tres rondas; no repitas artifact_save en este proceso.',
      problems: result.problems,
    }) }
    if (result.committed) return json({ artifact: result.committed })
    upload = result.artifact
  } else {
    const staging = '.nexo-deliverables/' + toolUseId
    const name = path.split('/').at(-1) ?? ''
    const data = await workspace.readFile(path)
    await workspace.writeFile(staging + '/' + name, data)
    upload = await workspace.uploadArtifact(staging, { kind, title })
  }
  const { uri, artifactId } = upload
  const artifact = { id: artifactId, kind, title, version: 1, href: `/v1/missions/${encodeURIComponent(missionId)}/artifacts/${encodeURIComponent(artifactId)}` }
  await store.artifact({ ...artifact, gcsPath: uri })
  await store.emit({ type: 'artifact.created', artifact })
  return json({ artifact })
})
