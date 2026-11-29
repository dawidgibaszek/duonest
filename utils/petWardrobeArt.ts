import { DUONEST_PROJECT_ID } from '~/functions/src/firebaseProject'
import { PET_WARDROBE_LIMITS, type PetWardrobeArt, type PetWardrobeStroke } from '~/functions/src/petWardrobe'

const drawings = new Map<string, Promise<PetWardrobeStroke[]>>()
const textures = new Map<string, Promise<Uint8Array>>()

export function usePetWardrobeAssetUrl() {
  const config = useRuntimeConfig().public
  const bucket = config.firebaseStorageBucket || `${DUONEST_PROJECT_ID}.firebasestorage.app`
  const origin = config.firebaseUseEmulators
    ? `http://${config.firebaseEmulatorHost || '127.0.0.1'}:9199`
    : 'https://firebasestorage.googleapis.com'
  return (path: string) => `${origin}/v0/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(path)}?alt=media`
}

async function fetchAsset(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Wardrobe asset unavailable')
  return response
}

export function readPetWardrobeDrawing(url: string) {
  const cached = drawings.get(url)
  if (cached) return cached
  const drawing = fetchAsset(url).then(response => response.json() as Promise<PetWardrobeStroke[]>).catch(error => {
    drawings.delete(url)
    throw error
  })
  if (drawings.size >= PET_WARDROBE_LIMITS.maxItems * 2) {
    const oldest = drawings.keys().next().value
    if (oldest) drawings.delete(oldest)
  }
  drawings.set(url, drawing)
  return drawing
}

async function readPetWardrobeImage(url: string) {
  const blob = await (await fetchAsset(url)).blob()
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

export async function editPetWardrobeArt(art: PetWardrobeArt, assetUrl: (path: string) => string): Promise<PetWardrobeArt> {
  const { drawingPath, imagePath, torsoPlacement, ...layout } = art
  const [strokes, image] = await Promise.all([
    drawingPath ? readPetWardrobeDrawing(assetUrl(drawingPath)) : layout.strokes,
    imagePath ? readPetWardrobeImage(assetUrl(imagePath)) : layout.image
  ])
  return { ...layout, ...torsoPlacement, strokes, image }
}

export function preparePetWardrobeTexture(key: string, art: PetWardrobeArt, assetUrl: (path: string) => string) {
  const cached = textures.get(key)
  if (cached) return cached

  if (textures.size >= 24) {
    const oldest = textures.keys().next().value
    if (oldest !== undefined) textures.delete(oldest)
  }
  let timeout: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => reject(new Error('Wardrobe asset timed out')), 15_000)
  })
  const texture = Promise.race([rasterizePetWardrobeArt(art, assetUrl), deadline])
    .catch(error => {
      if (textures.get(key) === texture) textures.delete(key)
      throw error
    })
    .finally(() => clearTimeout(timeout))
  textures.set(key, texture)
  return texture
}

async function rasterizePetWardrobeArt(art: PetWardrobeArt, assetUrl: (path: string) => string) {
  const { x, y, width } = art.torsoPlacement ?? art
  const { drawingPath, imagePath, image } = art
  const source = imagePath ? assetUrl(imagePath) : image ? `data:image/png;base64,${image}` : undefined
  const raster = source ? new Image() : null
  if (raster && source) {
    raster.crossOrigin = 'anonymous'
    raster.src = source
  }
  const [strokes] = await Promise.all([
    drawingPath ? readPetWardrobeDrawing(assetUrl(drawingPath)) : art.strokes,
    raster?.decode()
  ])

  // Each native slot receives a texture in the coordinates of the 512 × 512 reference pose.
  const sceneSize = 512
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = sceneSize
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Wardrobe canvas is unavailable')
  ctx.translate(x * sceneSize, y * sceneSize)
  ctx.scale(width * sceneSize, width * sceneSize)
  ctx.beginPath()
  ctx.rect(0, 0, 1, 1)
  ctx.clip()
  if (art.flipX) {
    ctx.translate(1, 0)
    ctx.scale(-1, 1)
  }
  if (raster) {
    const side = Math.max(raster.naturalWidth, raster.naturalHeight)
    const imageWidth = raster.naturalWidth / side
    const imageHeight = raster.naturalHeight / side
    ctx.drawImage(raster, (1 - imageWidth) / 2, (1 - imageHeight) / 2, imageWidth, imageHeight)
  }
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const stroke of strokes) {
    ctx.beginPath()
    ctx.moveTo(stroke.points[0], stroke.points[1])
    if (stroke.points.length === 2) {
      ctx.arc(stroke.points[0], stroke.points[1], stroke.width / 2, 0, Math.PI * 2)
      ctx.fillStyle = stroke.color
      ctx.fill()
    } else {
      for (let index = 2; index < stroke.points.length; index += 2) ctx.lineTo(stroke.points[index], stroke.points[index + 1])
      ctx.strokeStyle = stroke.color
      ctx.lineWidth = stroke.width
      ctx.stroke()
    }
  }
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(value => value ? resolve(value) : reject(new Error('Wardrobe image encoding failed')), 'image/png')
  })
  return new Uint8Array(await blob.arrayBuffer())
}
