import { createHash } from 'node:crypto'
import { Problem } from './mission.ts'
import { GcsSiteObjects } from './site-release.ts'

export type OutputReference = { key: string; sha256: string; bytes: number }
export interface OutputStore {
  put(mission: string, step: string, text: string): Promise<OutputReference>
  read(reference: OutputReference): Promise<string>
}
type Objects = { put(name: string, data: string, type: string, generation: string): Promise<string>; read(name: string): Promise<string> }
const digest = (text: string) => createHash('sha256').update(text).digest('hex')

export class GcsOutputStore implements OutputStore {
  private objects: Objects
  constructor(bucket: string, objects: Objects = new GcsSiteObjects(bucket)) { this.objects = objects }
  async put(mission: string, step: string, text: string) {
    const sha256 = digest(text)
    const reference = { key: `outputs/${mission}/${step}/${sha256}.txt`, sha256, bytes: Buffer.byteLength(text) }
    try { await this.objects.put(reference.key, text, 'text/plain; charset=utf-8', '0') }
    catch (error) {
      if (!(error instanceof Problem && error.status === 409)) throw error
      // A retry may find this content-addressed object already written.
      await this.read(reference)
    }
    return reference
  }
  async read(reference: OutputReference) {
    const text = await this.objects.read(reference.key)
    if (digest(text) !== reference.sha256 || Buffer.byteLength(text) !== reference.bytes) throw new Problem(502, 'El resultado guardado no supera la verificación de integridad.')
    return text
  }
}

export class MemoryOutputStore implements OutputStore {
  private items = new Map<string, string>()
  async put(mission: string, step: string, text: string) {
    const sha256 = digest(text), key = `outputs/${mission}/${step}/${sha256}.txt`
    this.items.set(key, text)
    return { key, sha256, bytes: Buffer.byteLength(text) }
  }
  async read(reference: OutputReference) {
    const text = this.items.get(reference.key)
    if (text === undefined) throw new Problem(404, 'Resultado inexistente.')
    return text
  }
  exportMission(id: string) {
    return [...this.items.entries()].filter(([key]) => key.startsWith('outputs/' + id + '/')).map(([key, text]) => ({ key, text }))
  }
  eraseMission(id: string) {
    for (const key of this.items.keys()) if (key.startsWith('outputs/' + id + '/')) this.items.delete(key)
  }
}
