/** Pictures smaller than this are enlarged, or the camera sees a blur. QR codes often come with 1 pixel per square. */
const SMALLEST = 1024
const LARGEST = 2048
/** White around the picture, as a part of its size. Scanners need some around a QR code. */
const MARGIN = 1 / 16

/** Any picture the browser can open, as a square PNG on white. The emulator shows transparent parts as black. */
export async function toCameraPicture(base64: string, path: string): Promise<string> {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([bytes], { type: /\.svg$/i.test(path) ? 'image/svg+xml' : '' }))
  const image = new Image()
  image.src = url
  try {
    await image.decode()
  } catch {
    throw new Error(`the browser cannot open ${path} as a picture. Use a PNG or JPEG`)
  } finally {
    URL.revokeObjectURL(url)
  }
  const width = image.naturalWidth || SMALLEST
  const height = image.naturalHeight || SMALLEST
  const longest = Math.max(width, height)
  const scale = longest < SMALLEST ? Math.ceil(SMALLEST / longest) : Math.min(1, LARGEST / longest)
  const margin = Math.round(longest * scale * MARGIN)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = Math.round(longest * scale) + 2 * margin
  const context = canvas.getContext('2d')!
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingEnabled = scale < 1
  context.drawImage(image, (canvas.width - width * scale) / 2, (canvas.height - height * scale) / 2, width * scale, height * scale)
  return canvas.toDataURL('image/png').split(',')[1]
}
