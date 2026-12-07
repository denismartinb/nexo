const imageTypes = ['image/jpeg', 'image/png', 'image/webp']

export function photoCrop(width: number, height: number) {
  const size = Math.min(width, height)
  return { x: (width - size) / 2, y: (height - size) / 2, size }
}

export async function prepareAvatar(file: File) {
  if (!imageTypes.includes(file.type) || file.size > 5 * 1024 * 1024)
    throw new Error('Selecciona un JPEG, PNG o WebP de hasta 5 MiB.')
  const image = await createImageBitmap(file).catch(() => { throw new Error('No se pudo leer la imagen.') })
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw new Error('No se pudo preparar la foto.')
    const { x, y, size } = photoCrop(image.width, image.height)
    context.fillStyle = 'white'
    context.fillRect(0, 0, 256, 256)
    context.drawImage(image, x, y, size, size, 0, 0, 256, 256)
    for (const quality of [.88, .72, .55]) {
      const url = canvas.toDataURL('image/jpeg', quality)
      const [type, photo] = url.split(',')
      if (type === 'data:image/jpeg;base64' && atob(photo).length <= 64 * 1024) return photo
    }
    throw new Error('No se pudo reducir la foto a 64 KiB.')
  } finally { image.close() }
}
