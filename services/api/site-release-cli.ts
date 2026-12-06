import { Audit } from './audit.ts'
import { Canvases } from './canvas.ts'
import { event, Problem } from './mission.ts'
import { GcsSiteObjects, releaseInput, releaseSite } from './site-release.ts'
import { FirestoreStore } from './store.ts'

try {
  const [mission, version, bucket, sha256, previousGeneration, extra] = process.argv.slice(2)
  if (extra !== undefined || !previousGeneration) throw new Error()
  const input = releaseInput.parse({ mission, version, bucket, sha256, previousGeneration })
  const project = process.env.GOOGLE_CLOUD_PROJECT ?? 'mov-dev19'
  if (project !== 'mov-dev19' || bucket !== 'nexo-sites-mov-dev19') throw new Problem(403, 'Destino no autorizado.')
  const store = new FirestoreStore(project)
  const owner = (await store.read(mission))?.userId
  if (!owner) throw new Problem(404, 'Misión inexistente.')
  const { approvedBy, ...result } = await releaseSite(process.env.NEXO_ENABLE_SITE_RELEASE === 'true', input,
    new Canvases(store), target => new GcsSiteObjects(target))
  await store.change(mission, current => {
    if (current) event(current, 'site.release', String(input.version), approvedBy)
    return { value: undefined, mission: current }
  })
  await new Audit({ project, memoryMode: false }).write('site.release', mission, String(input.version), owner, 'nexo', approvedBy)
  console.log(JSON.stringify(result))
} catch (error) {
  console.error(error instanceof Problem ? error.message : 'No se pudo confirmar la publicación. Usa misión, versión, bucket, SHA-256 HTML y generación anterior.')
  process.exitCode = 1
}
