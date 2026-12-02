import { PET_WARDROBE_LIMITS as limits } from './petWardrobe'

export function inspectPetWardrobeGif(bytes: Uint8Array) {
  if (bytes.length < 14 || bytes.length > Math.floor(limits.maxGifBase64Length * 3 / 4)) return
  const header = String.fromCharCode(...bytes.subarray(0, 6))
  if (header !== 'GIF87a' && header !== 'GIF89a') return

  const uint16 = (offset: number) => bytes[offset] + bytes[offset + 1] * 256
  const width = uint16(6)
  const height = uint16(8)
  if (!width || !height || Math.max(width, height) > limits.maxGifSide) return
  const colorTableSize = (flags: number) => flags & 0x80 ? 3 * (2 << (flags & 7)) : 0
  const globalTable = colorTableSize(bytes[10])
  let offset = 13 + globalTable
  let frames = 0

  function skipSubBlocks() {
    while (offset < bytes.length) {
      const size = bytes[offset++]
      if (!size) return true
      offset += size
    }
    return false
  }

  while (offset < bytes.length) {
    const marker = bytes[offset++]
    if (marker === 0x3b) {
      return frames && offset === bytes.length ? { width, height, frames } : undefined
    }
    if (marker === 0x21) {
      const extension = bytes[offset++]
      if (![0xf9, 0xff, 0xfe].includes(extension)) return
      if (extension === 0xf9 && (bytes[offset] !== 4 || bytes[offset + 5] !== 0)) return
      if (!skipSubBlocks()) return
      continue
    }
    if (marker !== 0x2c || offset + 9 > bytes.length) return
    const frameWidth = uint16(offset + 4)
    const frameHeight = uint16(offset + 6)
    if (!frameWidth || !frameHeight || uint16(offset) + frameWidth > width || uint16(offset + 2) + frameHeight > height) return
    const localTable = colorTableSize(bytes[offset + 8])
    if (!localTable && !globalTable) return
    offset += 9 + localTable
    const codeSize = bytes[offset++]
    if (!(codeSize >= 2 && codeSize <= 8) || !bytes[offset] || !skipSubBlocks()) return
    if (++frames > limits.maxGifFrames || frames * width * height > limits.maxGifPixels) return
  }
}
