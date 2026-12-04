import { randomUUID } from 'node:crypto'
import { getStorage } from 'firebase-admin/storage'
import { isPetFurPalettePath, type PetFurColors, type PetWardrobeArt, type PetWardrobeItem, type PetWardrobeStroke } from './petWardrobe'

export function petWardrobeBucket() {
  const storage = getStorage()
  const project = storage.app.options.projectId || process.env.GCLOUD_PROJECT
  const suffix = process.env.FIREBASE_STORAGE_EMULATOR_HOST ? 'appspot.com' : 'firebasestorage.app'
  return storage.bucket(storage.app.options.storageBucket || (project ? `${project}.${suffix}` : undefined))
}

export type PetWardrobeBucket = ReturnType<typeof petWardrobeBucket>

export async function storePetFurPalette(bucket: PetWardrobeBucket, itemId: string, colors: PetFurColors) {
  const path = `pet-wardrobe/items/${itemId}/${randomUUID()}/palette.json`
  const file = bucket.file(path)
  try {
    await file.save(JSON.stringify(colors), {
      resumable: false, preconditionOpts: { ifGenerationMatch: 0 },
      metadata: { contentType: 'application/json', cacheControl: 'public, max-age=86400, immutable' }
    })
  } catch (error) {
    if ((error as { code?: number }).code !== 412) await file.delete({ ignoreNotFound: true }).catch(() => {})
    throw error
  }
  return path
}

export async function removePetFurPalette(bucket: PetWardrobeBucket, itemId: string, path: unknown) {
  if (isPetFurPalettePath(path, itemId)) await bucket.file(path).delete({ ignoreNotFound: true })
}

export async function storePetWardrobeArt(bucket: PetWardrobeBucket, itemId: string, art: PetWardrobeArt): Promise<PetWardrobeArt> {
  const { x, y, width, flipX, strokes, image, gif, gifSpeed } = art
  const prefix = `pet-wardrobe/items/${itemId}/${randomUUID()}`
  const stored: PetWardrobeArt = { x, y, width, strokes: [], ...(flipX ? { flipX } : {}) }
  try {
    if (strokes.length) {
      stored.drawingPath = `${prefix}/drawing.json`
      await bucket.file(stored.drawingPath).save(JSON.stringify(strokes), {
        resumable: false, preconditionOpts: { ifGenerationMatch: 0 },
        metadata: { contentType: 'application/json', cacheControl: 'public, max-age=86400, immutable' }
      })
    }
    if (image) {
      stored.imagePath = `${prefix}/image.png`
      await bucket.file(stored.imagePath).save(Buffer.from(image, 'base64'), {
        resumable: false, preconditionOpts: { ifGenerationMatch: 0 },
        metadata: { contentType: 'image/png', cacheControl: 'public, max-age=86400, immutable' }
      })
    }
    if (gif) {
      stored.gifPath = `${prefix}/animation.gif`
      stored.gifSpeed = gifSpeed ?? 1
      await bucket.file(stored.gifPath).save(Buffer.from(gif, 'base64'), {
        resumable: false, preconditionOpts: { ifGenerationMatch: 0 },
        metadata: { contentType: 'image/gif', cacheControl: 'public, max-age=86400, immutable' }
      })
    }
    return stored
  } catch (error) {
    await removePetWardrobeArt(bucket, itemId, stored).catch(() => {})
    throw error
  }
}

export async function removePetWardrobeArt(bucket: PetWardrobeBucket, itemId: string, art?: PetWardrobeArt) {
  const prefix = `pet-wardrobe/items/${itemId}/`
  const paths = [art?.drawingPath, art?.imagePath, art?.gifPath].filter((path): path is string =>
    typeof path === 'string' && path.startsWith(prefix) &&
    /^[a-f0-9-]{36}\/(drawing\.json|image\.png|animation\.gif)$/.test(path.slice(prefix.length)))
  await Promise.all(paths.map(path => bucket.file(path).delete({ ignoreNotFound: true })))
}

export async function legacyPetWardrobeItem(item: PetWardrobeItem) {
  const art = item.art
  if (!art?.drawingPath && !art?.imagePath) return item
  const bucket = petWardrobeBucket()
  const { drawingPath, imagePath, gifPath: _gifPath, gifSpeed: _gifSpeed, ...layout } = art
  const [drawing, image] = await Promise.all([
    drawingPath ? bucket.file(drawingPath).download() : null,
    imagePath ? bucket.file(imagePath).download() : null
  ])
  return { ...item, art: {
    ...layout,
    strokes: drawing ? JSON.parse(drawing[0].toString('utf8')) as PetWardrobeStroke[] : layout.strokes,
    ...(image ? { image: image[0].toString('base64') } : {})
  } }
}

export function legacyPetWardrobeRendering(item: PetWardrobeItem): PetWardrobeItem {
  if (!item.builtIn || item.slot === 'pet_fur') return item
  const { art: _art, ...legacy } = item
  return legacy
}

export function legacyPetWardrobeCatalog<T extends { items: PetWardrobeItem[] }>(result: T): T {
  return { ...result, items: result.items.map(legacyPetWardrobeRendering) }
}

export async function legacyPetWardrobeItems<T extends { items: PetWardrobeItem[] }>(result: T): Promise<T> {
  return { ...result, items: await Promise.all(result.items.map(legacyPetWardrobeItem)) }
}
