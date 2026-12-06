import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { maxArtifactArchive, maxArtifactContent } from '../runner/transfer.ts'
import { Problem } from './mission.ts'

const unzip = promisify(gunzip)
const invalid = () => new Problem(400, 'El archivo del entregable no es válido.')

export async function readArtifactArchive(input: Buffer) {
  if (input.length > maxArtifactArchive) throw new Problem(413, 'El archivo del entregable supera el límite.')
  const tar = await unzip(input, { maxOutputLength: maxArtifactArchive }).catch(() => { throw invalid() })
  const files = new Map<string, Buffer>()
  const names = new Set<string>()
  let offset = 0, total = 0
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    if (header.every(value => value === 0)) {
      if (tar.length - offset < 1024 || !tar.subarray(offset).every(value => value === 0) || !files.size) throw invalid()
      return files
    }
    const field = (start: number, end: number) => header.subarray(start, end).toString('utf8').split('\0')[0]
    const checksum = field(148, 156).trim()
    const size = field(124, 136).trim()
    if (field(257, 263) !== 'ustar' || !/^[0-7]+$/.test(size) || !/^[0-7]+$/.test(checksum) ||
      parseInt(checksum, 8) !== header.reduce((sum, value, index) => sum + (index >= 148 && index < 156 ? 32 : value), 0)) throw invalid()
    const bytes = parseInt(size, 8)
    const type = header[156]
    const name = [field(345, 500), field(0, 100)].filter(Boolean).join('/').replace(/^\.\//, '').replace(/\/$/, '')
    const start = offset + 512
    offset = start + Math.ceil(bytes / 512) * 512
    if (offset > tar.length || names.size >= 2000) throw invalid()
    if (type === 53 && bytes === 0 && !name) continue
    if (!name || names.has(name) || !name.split('/').every(part => /^[\w@.-]+$/.test(part) && part !== '.' && part !== '..')) throw invalid()
    names.add(name)
    if (type === 53 && bytes === 0) continue
    if (type !== 48 && type !== 0) throw invalid()
    if (name !== 'nexo-attestation.json' && (total += bytes) > maxArtifactContent)
      throw new Problem(413, 'El archivo del entregable supera el límite.')
    files.set(name, tar.subarray(start, start + bytes))
  }
  throw invalid()
}
