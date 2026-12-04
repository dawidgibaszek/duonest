import { parentPort, workerData } from 'node:worker_threads'
import sharp from 'sharp'
import { AVATAR_EDGE, MAX_AVATAR_PIXELS } from './avatarFormats'

type Pixels = { data: Uint8ClampedArray; width: number; height: number }
type HeifImage = {
  get_width(): number
  get_height(): number
  is_primary(): boolean
  display(target: Pixels, callback: (result: Pixels | null) => void): void
}

async function decode() {
  const { HeifDecoder } = require('libheif-js/wasm-bundle') as {
    HeifDecoder: new () => { decode(input: Uint8Array): HeifImage[] }
  }
  const images = new HeifDecoder().decode(workerData)
  const primary = images.find(image => image.is_primary()) ?? images[0]
  if (!primary) throw new Error('Empty HEIF image')
  const width = primary.get_width()
  const height = primary.get_height()
  if (width <= 0 || height <= 0 || !Number.isSafeInteger(width * height) || width * height > MAX_AVATAR_PIXELS) {
    throw new Error('HEIF dimensions exceed the avatar limit')
  }
  const data = new Uint8ClampedArray(width * height * 4)
  await new Promise<void>((resolve, reject) => {
    primary.display({ data, width, height }, result => result ? resolve() : reject(new Error('Cannot decode HEIF')))
  })
  return sharp(Buffer.from(data.buffer), { raw: { width, height, channels: 4 } })
    .resize(AVATAR_EDGE, AVATAR_EDGE, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 85 })
    .toBuffer()
}

// Each worker handles one image, then exits to release the decoder's WebAssembly memory.
void decode().then(image => parentPort.postMessage(image), () => parentPort.postMessage(null))
