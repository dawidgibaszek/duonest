import { inspectPetWardrobeGif } from '~/functions/src/petWardrobeGif'
import type { PetWardrobeArt } from '~/functions/src/petWardrobe'

interface WardrobeGifFrame {
  pixels: ImageData
  endsAt: number
}

export interface WardrobeGif {
  frames: WardrobeGifFrame[]
  duration: number
}

const gifs = new Map<string, Promise<WardrobeGif>>()

export function petWardrobeGifSource(art: PetWardrobeArt, assetUrl: (path: string) => string) {
  if (art.gifPath) return assetUrl(art.gifPath)
  return art.gif ? `data:image/gif;base64,${art.gif}` : undefined
}

export async function decodePetWardrobeGif(buffer: ArrayBuffer): Promise<WardrobeGif> {
  const size = inspectPetWardrobeGif(new Uint8Array(buffer))
  if (!size) throw new Error('Unsupported wardrobe GIF')
  const { parseGIF, decompressFrame } = await import('gifuct-js')
  const parsed = parseGIF(buffer)
  const images = parsed.frames.filter(frame => 'image' in frame)
  if (images.length !== size.frames) throw new Error('Incomplete wardrobe GIF')

  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const patch = document.createElement('canvas')
  const patchContext = patch.getContext('2d')
  if (!context || !patchContext) throw new Error('Wardrobe GIF canvas is unavailable')

  const background = images.some(frame => frame.gce?.extras.transparentColorGiven)
    ? undefined : parsed.gct?.[parsed.lsd.backgroundColorIndex]
  if (background) {
    context.fillStyle = `rgb(${background.join(',')})`
    context.fillRect(0, 0, size.width, size.height)
  }

  let duration = 0
  const frames = images.map(image => {
    const frame = decompressFrame(image, parsed.gct, true)
    const { left, top, width, height } = frame.dims
    const restore = frame.disposalType === 3 ? context.getImageData(left, top, width, height) : undefined
    patch.width = width
    patch.height = height
    const pixels = patchContext.createImageData(width, height)
    pixels.data.set(frame.patch)
    patchContext.putImageData(pixels, 0, 0)
    context.drawImage(patch, left, top)
    duration += Math.max(50, frame.delay || 100)
    const composed = context.getImageData(0, 0, size.width, size.height)
    if (frame.disposalType === 2) {
      if (background) context.fillRect(left, top, width, height)
      else context.clearRect(left, top, width, height)
    }
    if (restore) context.putImageData(restore, left, top)
    return { pixels: composed, endsAt: duration }
  })
  return { frames, duration }
}

export function loadPetWardrobeGif(source: string) {
  const existing = gifs.get(source)
  if (existing) return existing
  const pending = fetch(source).then(response => {
    if (!response.ok) throw new Error('Wardrobe GIF unavailable')
    return response.arrayBuffer()
  }).then(decodePetWardrobeGif).catch(error => {
    if (gifs.get(source) === pending) gifs.delete(source)
    throw error
  })
  if (gifs.size >= 3) {
    const oldest = gifs.keys().next().value
    if (oldest) gifs.delete(oldest)
  }
  gifs.set(source, pending)
  return pending
}

export function petWardrobeGifFrame(gif: WardrobeGif, elapsed: number, speed: number) {
  const time = elapsed * speed % gif.duration
  return gif.frames.findIndex(frame => time < frame.endsAt)
}
