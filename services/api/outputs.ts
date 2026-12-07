import { createHash } from 'node:crypto'
import { Problem } from './mission.ts'
import { GcsSiteObjects } from './site-release.ts'

export type OutputReference = { key: string; sha256: string; bytes: number }
export type BinaryOutputReference = { key: string; sha256: string; bytes: number; mimeType: string }
export interface OutputStore {
  put(mission: string, step: string, text: string): Promise<OutputReference>
  read(reference: OutputReference): Promise<string>
  putBinary?(mission: string, name: string, data: Buffer, mimeType: string): Promise<BinaryOutputReference>
  readBinary?(reference: BinaryOutputReference): Promise<Buffer>
}
type Objects = {
  put(name: string, data: string, type: string, generation: string): Promise<string>
  putBuffer?(name: string, data: Buffer, type: string, generation: string): Promise<string>
  read(name: string): Promise<string>
  readBuffer?(name: string): Promise<Buffer>
}
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const mimeExtension = (mimeType: string) => mimeType === 'application/pdf' ? 'pdf' :
  mimeType === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ? 'pptx' :
    mimeType === 'video/mp4' ? 'mp4' : mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : 'png'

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
  async putBinary(mission: string, name: string, data: Buffer, mimeType: string) {
    if (!this.objects.putBuffer) throw new Problem(502, 'Almacenamiento binario no disponible.')
    const sha256 = digest(data)
    const reference: BinaryOutputReference = { key: `outputs/${mission}/${name}/${sha256}.${mimeExtension(mimeType)}`, sha256, bytes: data.length, mimeType }
    try { await this.objects.putBuffer(reference.key, data, mimeType, '0') }
    catch (error) {
      if (!(error instanceof Problem && error.status === 409)) throw error
      await this.readBinary(reference)
    }
    return reference
  }
  async readBinary(reference: BinaryOutputReference) {
    if (!this.objects.readBuffer) throw new Problem(502, 'Almacenamiento binario no disponible.')
    const data = await this.objects.readBuffer(reference.key)
    if (digest(data) !== reference.sha256 || data.length !== reference.bytes) throw new Problem(502, 'La imagen guardada no supera la verificación de integridad.')
    return data
  }
}

export class MemoryOutputStore implements OutputStore {
  private items = new Map<string, string>()
  private binaries = new Map<string, Buffer>()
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
  async putBinary(mission: string, name: string, data: Buffer, mimeType: string) {
    const sha256 = digest(data), key = `outputs/${mission}/${name}/${sha256}.${mimeExtension(mimeType)}`
    this.binaries.set(key, Buffer.from(data))
    return { key, sha256, bytes: data.length, mimeType }
  }
  async readBinary(reference: BinaryOutputReference) {
    const data = this.binaries.get(reference.key)
    if (!data) throw new Problem(404, 'Imagen inexistente.')
    return Buffer.from(data)
  }
  exportMission(id: string) {
    return [...this.items.entries()].filter(([key]) => key.startsWith('outputs/' + id + '/')).map(([key, text]) => ({ key, text }))
  }
  eraseMission(id: string) {
    for (const key of this.items.keys()) if (key.startsWith('outputs/' + id + '/')) this.items.delete(key)
    for (const key of this.binaries.keys()) if (key.startsWith('outputs/' + id + '/')) this.binaries.delete(key)
  }
}
