import { wardrobeArtForSpecies, type PetWardrobeItem, type PetWardrobeOutfit } from '~/functions/src/petWardrobe'
import type { PetSpecies } from '~/functions/src/petSpecies'

const fps = 24

export function iosPetWidgetPoseKey(
  cycle: string, species: PetSpecies, revision: number, outfit: Partial<PetWardrobeOutfit>,
  items: readonly PetWardrobeItem[], mood: number, hygiene: number
) {
  const equipped = Object.entries(outfit).sort(([a], [b]) => a.localeCompare(b))
  const artwork = equipped.map(([slot, id]) => {
    const item = items.find(item => item.slot === slot && item.id === id)
    const art = item && wardrobeArtForSpecies(item, species)
    return [item?.furTone, item?.furPalettePath, art?.drawingPath, art?.imagePath]
  })
  return JSON.stringify(['rive-ios-v6', cycle, species, revision, equipped, mood, Math.round((100 - hygiene) / 5) / 20, artwork])
}

export async function capturePetWidgetMotion(
  source: HTMLCanvasElement,
  motion: { seconds: number; draw: (elapsed: number) => boolean } | undefined,
  stains: () => SVGSVGElement | null | undefined,
  current: () => boolean,
  portraitOnly = false
) {
  const frameSize = portraitOnly ? 384 : 216
  const mimeType = portraitOnly ? 'image/png' : 'image/webp'
  const prefix = `data:${mimeType};base64,`
  const bounds = document.createElement('canvas')
  bounds.width = bounds.height = 128
  const probe = bounds.getContext('2d', { willReadFrequently: true })
  const output = document.createElement('canvas')
  output.width = output.height = frameSize
  const context = output.getContext('2d')
  const length = portraitOnly ? 1 : Math.round((motion?.seconds ?? 0) * fps)
  if (!probe || !context || !length || !current() || (!portraitOnly && !motion?.draw(0))) return []
  probe.drawImage(source, 0, 0, 128, 128)
  const pixels = probe.getImageData(0, 0, 128, 128).data
  let left = 128, right = 0, top = 128, bottom = 0
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      if (pixels[(y * 128 + x) * 4 + 3]! <= 20) continue
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  }
  if (right <= left || bottom <= top) return []
  const units = Math.max(right - left, bottom - top) + 18
  const scale = source.width / 128
  const x = (left + right - units) * scale / 2
  const y = (top + bottom - units) * scale / 2
  const size = units * scale
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const frames: string[] = []
  for (let frame = 0; frame < (reduced ? 1 : length); frame++) {
    if (frame && frame % 4 === 0) await new Promise(requestAnimationFrame)
    if (!current() || (frame > 0 && !motion?.draw(1 / fps))) return []
    context.clearRect(0, 0, frameSize, frameSize)
    context.drawImage(source, x, y, size, size, 0, 0, frameSize, frameSize)
    const layer = stains()
    if (layer) {
      context.save()
      const artboardScale = source.width / 512
      context.scale(frameSize * artboardScale / size, frameSize * artboardScale / size)
      context.translate(-x / artboardScale, -y / artboardScale)
      drawStains(context, layer)
      context.restore()
    }
    const encode = output.toDataURL(mimeType, .86)
    if (!encode.startsWith(prefix)) return []
    frames.push(encode.slice(prefix.length))
  }
  return frames
}

function drawStains(context: CanvasRenderingContext2D, layer: SVGSVGElement) {
  for (const mark of layer.querySelectorAll<SVGGElement>(':scope > g[transform]')) {
    const style = mark.firstElementChild as SVGGElement | null
    if (!style) continue
    const transform = mark.transform.baseVal
    if (!transform.numberOfItems) continue
    const translation = transform.getItem(0).matrix
    const rotation = style.transform.baseVal
    context.save()
    context.translate(translation.e, translation.f)
    if (rotation.numberOfItems) context.rotate(rotation.getItem(0).angle * Math.PI / 180)
    context.fillStyle = style.getAttribute('fill') || '#76563e'
    const opacity = Number(mark.getAttribute('opacity') ?? 1)
    for (const shape of style.querySelectorAll('ellipse, circle')) {
      const x = Number(shape.getAttribute('cx') ?? 0)
      const y = Number(shape.getAttribute('cy') ?? 0)
      const rx = Number(shape.getAttribute('rx') ?? shape.getAttribute('r'))
      const ry = Number(shape.getAttribute('ry') ?? shape.getAttribute('r'))
      context.globalAlpha = opacity * Number(shape.getAttribute('opacity') ?? 1)
      context.beginPath()
      context.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI)
      context.fill()
    }
    context.restore()
  }
}
