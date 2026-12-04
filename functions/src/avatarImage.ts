import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import sharp from 'sharp'
import { AVATAR_EDGE, MAX_AVATAR_BYTES, MAX_AVATAR_PIXELS, type AvatarMimeType } from './avatarFormats'
import { DuoDataError } from './partnershipAccess'

const avifBrands = ['avif', 'avis']
const heifBrands = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1']
const signatures = {
  'image/jpeg': Buffer.from([0xff, 0xd8, 0xff]),
  'image/png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  'image/tiff': Buffer.from([0x49, 0x49, 0x2a, 0x00])
}

function containerBrands(bytes: Buffer): string[] {
  if (bytes.length < 16 || bytes.toString('latin1', 4, 8) !== 'ftyp') return []
  const end = bytes.readUInt32BE(0)
  if (end < 16 || end > Math.min(bytes.length, 4096) || end % 4 !== 0) return []
  const brands = [bytes.toString('latin1', 8, 12)]
  for (let offset = 16; offset < end; offset += 4) brands.push(bytes.toString('latin1', offset, offset + 4))
  return brands
}

function matchesSignature(bytes: Buffer, type: AvatarMimeType) {
  switch (type) {
    case 'image/jpeg':
    case 'image/png':
      return bytes.subarray(0, signatures[type].length).equals(signatures[type])
    case 'image/tiff':
      return bytes.subarray(0, 4).equals(signatures[type]) || bytes.readUInt32BE(0) === 0x4d4d002a
    case 'image/webp':
      return bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP'
    case 'image/gif':
      return ['GIF87a', 'GIF89a'].includes(bytes.toString('latin1', 0, 6))
    case 'image/avif':
      return containerBrands(bytes).some(brand => avifBrands.includes(brand))
    case 'image/heic':
    case 'image/heif': {
      const brands = containerBrands(bytes)
      return !brands.some(brand => avifBrands.includes(brand)) && brands.some(brand => heifBrands.includes(brand))
    }
  }
}

async function decodeHeif(bytes: Buffer): Promise<Buffer> {
  const worker = new Worker(join(__dirname, 'avatarHeifWorker.js'), { workerData: bytes })
  let timeout: ReturnType<typeof setTimeout>
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('HEIF decoding timed out')), 15_000)
      worker.once('message', data => data instanceof Uint8Array
        ? resolve(Buffer.from(data)) : reject(new Error('Invalid HEIF image')))
      worker.on('error', reject)
      worker.once('exit', () => reject(new Error('HEIF decoder stopped')))
    })
  } finally {
    clearTimeout(timeout)
    await worker.terminate()
  }
}

let normalizingAvatar = false

export async function normalizeProfileAvatar(bytes: Buffer, type: AvatarMimeType) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 4 || bytes.length > MAX_AVATAR_BYTES || !matchesSignature(bytes, type)) {
    throw new DuoDataError(400, 'Plik nie jest prawidłowym zdjęciem w wybranym formacie.')
  }
  if (normalizingAvatar) throw new DuoDataError(429, 'Trwa zapisywanie zdjęcia. Spróbuj za chwilę.')
  normalizingAvatar = true
  try {
    if (type === 'image/heic' || type === 'image/heif') return await decodeHeif(bytes)
    return await sharp(bytes, { limitInputPixels: MAX_AVATAR_PIXELS, pages: 1, failOn: 'warning' })
      .autoOrient()
      .resize(AVATAR_EDGE, AVATAR_EDGE, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 85 })
      .toBuffer()
  } catch {
    throw new DuoDataError(400, 'Nie udało się odczytać zdjęcia. Plik może być uszkodzony lub mieć za dużą rozdzielczość.')
  } finally {
    normalizingAvatar = false
  }
}
