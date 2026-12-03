import type { PetSpecies } from '~/functions/src/petSpecies'

// Coordinates on the 320 × 320 preview of the shared Rive artboard.
// The lower contour cuts behind the cheeks, above the paws and tail.
const jawlines = {
  rabbit: 'M0 0H320V157H242Q248 198 215 214Q160 232 105 213Q75 202 75 174H0Z',
  cat: 'M0 0H320V157H232L236 186Q235 204 209 215Q158 230 107 214Q81 207 80 185L84 161H0Z',
  dog: 'M0 0H320V159H241L225 178L220 194Q205 207 183 217Q161 228 137 217Q112 207 100 195L92 177L79 167H0Z'
} satisfies Record<PetSpecies, string>

export function capturePettingHead(source: HTMLCanvasElement | HTMLImageElement, species: PetSpecies) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 320
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Missing canvas context')
  ctx.drawImage(source, 0, 0, 320, 320)
  // An opaque Rive loading frame can arrive before the first transparent still.
  if (ctx.getImageData(0, 0, 1, 1).data[3]) throw new Error('Pet frame is not transparent')
  ctx.globalCompositeOperation = 'destination-in'
  ctx.fill(new Path2D(jawlines[species]))

  const pixels = ctx.getImageData(0, 0, 320, 320).data
  let left = 320, top = 320, right = -1, bottom = -1
  for (let y = 0; y < 320; y++) {
    for (let x = 0; x < 320; x++) {
      if (pixels[(y * 320 + x) * 4 + 3]! < 12) continue
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x)
      bottom = Math.max(bottom, y)
    }
  }
  if (right < left || bottom < top) throw new Error('Empty pet head')
  const head = ctx.getImageData(left, top, right - left + 1, bottom - top + 1)
  canvas.width = head.width
  canvas.height = head.height
  ctx.putImageData(head, 0, 0)
  return canvas.toDataURL('image/png')
}
