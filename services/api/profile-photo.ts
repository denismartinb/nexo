import { z } from 'zod'
import { imageSize } from 'image-size'
import { Problem } from './mission.ts'

const maxPhotoBytes = 64 * 1024
export const photoBodyLimit = '88kb'
export const photoInput = z.strictObject({ photo: z.base64().nullable() })

export function validatePhoto(photo: string) {
  const data = Buffer.from(photo, 'base64')
  if (data.length > maxPhotoBytes) throw new Problem(413, 'La foto supera los 64 KiB.')
  try {
    const { type, width, height } = imageSize(data)
    if (type === 'jpg' && width === 256 && height === 256 && data.readUInt16BE(data.length - 2) === 0xffd9)
      return data.toString('base64')
  } catch {}
  throw new Problem(422, 'La foto debe ser un JPEG de 256 × 256 píxeles.')
}

export function profileInitials(name?: string, email?: string) {
  const words = name?.trim().match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu)
    ?? email?.split('@')[0].match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? []
  return Array.from([words[0], words.length > 1 ? words.at(-1) : undefined]
    .flatMap(word => word ? [Array.from(word)[0]] : []).join('').toLocaleUpperCase('es')).slice(0, 2).join('') || 'N'
}
