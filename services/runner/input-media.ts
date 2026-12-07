const byExtension = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf',
} as const

export function inputMediaType(file: { name: string; data: string }) {
  const bytes = Buffer.from(file.data.slice(0, 16), 'base64')
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png'
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'image/jpeg'
  if (/^GIF8[79]a/.test(bytes.toString('ascii'))) return 'image/gif'
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (bytes.toString('ascii', 0, 5) === '%PDF-') return 'application/pdf'
  const ext = file.name.split('.').at(-1)?.toLowerCase()
  if (ext && Object.hasOwn(byExtension, ext)) return byExtension[ext as keyof typeof byExtension]
}

export function storeInput<T extends { name: string; data: string }>(file: T) {
  const mediaType = inputMediaType(file)
  return mediaType?.startsWith('image/') ? { ...file, mediaType } : file
}
