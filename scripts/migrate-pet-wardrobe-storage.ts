import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { DUONEST_PROJECT_ID } from '../functions/src/firebaseProject'
import { furPreviewPath, isPetFurTone, PET_RARITIES, PET_WARDROBE_BASE_FUR_ID, PET_WARDROBE_BUILT_INS, PET_WARDROBE_LIMITS, PET_WARDROBE_RIG_PATH, type PetWardrobeArt, type PetWardrobeItem } from '../functions/src/petWardrobe'
import { PET_FUR_PALETTES } from '../functions/src/petFurLegacy'
import { removePetWardrobeArt, storePetWardrobeArt, type PetWardrobeBucket } from '../functions/src/petWardrobeAssets'
import { deletePetWardrobeItem } from '../functions/src/petWardrobeMutations'
import { PET_SPECIES } from '../functions/src/petSpecies'

// Firestore transforms must come from the same SDK instance used by deletePetWardrobeItem.
const functionsRequire = createRequire(new URL('../functions/package.json', import.meta.url))
const { applicationDefault, cert, deleteApp, initializeApp } = functionsRequire('firebase-admin/app') as typeof import('firebase-admin/app')
const { FieldValue, getFirestore } = functionsRequire('firebase-admin/firestore') as typeof import('firebase-admin/firestore')
const { getStorage } = functionsRequire('firebase-admin/storage') as typeof import('firebase-admin/storage')

const petAssets = new URL('../tools/pet-assets/', import.meta.url)
const previews = {
  white: 'wardrobe/built-in/pet-fur-white.png',
  beret: 'wardrobe/built-in/pet-beret.png',
  plum_snapback: 'wardrobe/built-in/pet-snapback.png',
  smoke_shades: 'wardrobe/built-in/pet-sunglasses.png',
  gold_chain: 'wardrobe/built-in/pet-chain.png'
} as const

// This migration covers the old PNG catalog. sync-pet-fur-palettes publishes the expanded catalog.
const coats = ['cinnamon', 'cocoa', 'silver', 'peach', 'lilac'].map(furTone => ({
  id: `fur_${furTone}`, label: `${PET_FUR_PALETTES[furTone].label} sierść`, slot: 'pet_fur',
  active: true, builtIn: false, rarity: 'ordinary', furTone, previewPath: furPreviewPath(furTone)
}))

// The PNGs are centered in a square. Match their visible bounds to the worn assets in the neutral Rive pose.
const accessoryPlacement = {
  beret: { x: 0.31529, y: 0.23649, width: 0.28396 },
  plum_snapback: { x: 0.36149, y: 0.22541, width: 0.28829 },
  smoke_shades: { x: 0.28438, y: 0.34159, width: 0.43319 },
  gold_chain: { x: 0.40517, y: 0.64877, width: 0.18966 }
} as const

async function uploadAsset(
  bucket: PetWardrobeBucket,
  file: string | Buffer,
  path: string,
  contentType: string
) {
  const bytes = typeof file === 'string' ? await readFile(new URL(file, petAssets)) : file
  const object = bucket.file(path)
  try {
    await object.save(bytes, {
      resumable: false, preconditionOpts: { ifGenerationMatch: 0 },
      metadata: { contentType, cacheControl: 'public, max-age=86400, immutable' }
    })
  } catch (error) {
    if ((error as { code?: number }).code !== 412 || !(await object.download())[0].equals(bytes)) throw error
  }
}

async function loadExpressions() {
  type Entry = Pick<PetWardrobeItem, 'id' | 'label' | 'slot' | 'rarity'> & Pick<PetWardrobeArt, 'x' | 'y' | 'width'>
  const rows = JSON.parse(await readFile(new URL('wardrobe/catalog.json', petAssets), 'utf8')) as Entry[]
  const expressions = rows.filter(row => row.slot === 'pet_expression')
  if (!expressions.length || new Set(expressions.map(row => row.id)).size !== expressions.length) {
    throw new Error('Katalog minek jest pusty lub zawiera powtarzające się identyfikatory.')
  }
  return Promise.all(expressions.map(async ({ id, label, slot, rarity, x, y, width }) => {
    if (!/^expression_[a-z_]{1,37}$/.test(id) || !label.trim() || label.length > PET_WARDROBE_LIMITS.maxLabelLength ||
      !Object.hasOwn(PET_RARITIES, rarity) || ![x, y, width].every(Number.isFinite) ||
      x < 0 || y < 0 || x + width > 1 || y + width > 1 || width < PET_WARDROBE_LIMITS.minArtWidth) {
      throw new Error(`Nieprawidłowy wpis katalogu: ${id}.`)
    }
    const bytes = await readFile(new URL(`wardrobe/${id}.png`, petAssets))
    if (bytes.length < 45 || bytes.toString('base64').length > PET_WARDROBE_LIMITS.maxImageBase64Length ||
      bytes.subarray(0, 16).toString('hex') !== '89504e470d0a1a0a0000000d49484452' ||
      ![bytes.readUInt32BE(16), bytes.readUInt32BE(20)].every(size => size > 0 && size <= PET_WARDROBE_LIMITS.maxImageSide)) {
      throw new Error(`Nieprawidłowy plik PNG: ${id}.`)
    }
    // The same image uses the same Storage path across retries.
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 32)
    const revision = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20)}`
    const imagePath = `pet-wardrobe/items/${id}/${revision}/image.png`
    const item = { id, label, slot, rarity, active: true, builtIn: false, art: { x, y, width, strokes: [], imagePath } }
    return { item, bytes, imagePath }
  }))
}

async function importExpressions(db: ReturnType<typeof getFirestore>, bucket: PetWardrobeBucket, entries: Awaited<ReturnType<typeof loadExpressions>>) {
  const catalog = db.collection('pet_wardrobe_catalog')
  const removals = db.collection('pet_wardrobe_removals')
  const meta = db.doc('pet_wardrobe_meta/catalog')
  const selectNew = (snapshot: FirebaseFirestore.QuerySnapshot, removed: FirebaseFirestore.DocumentSnapshot[]) =>
    entries.filter(({ item }, index) => !removed[index].exists && !snapshot.docs.some(doc => doc.id === item.id))
  const removalRefs = entries.map(({ item }) => removals.doc(item.id))
  const [snapshot, removed] = await Promise.all([catalog.get(), db.getAll(...removalRefs)])
  const pending = selectNew(snapshot, removed)
  if (!pending.length) return 0
  if (snapshot.size + pending.length > PET_WARDROBE_LIMITS.maxItems) throw new Error('Brak miejsca w katalogu na nowe minki.')
  await Promise.all(pending.map(({ bytes, imagePath }) => uploadAsset(bucket, bytes, imagePath, 'image/png')))
  const staged = new Set(pending.map(({ item }) => item.id))

  return db.runTransaction(async tx => {
    const [snapshot, removed] = await Promise.all([tx.get(catalog), tx.getAll(...removalRefs)])
    const additions = selectNew(snapshot, removed).filter(({ item }) => staged.has(item.id))
    if (snapshot.size + additions.length > PET_WARDROBE_LIMITS.maxItems) throw new Error('Brak miejsca w katalogu na nowe minki.')
    for (const { item } of additions) tx.create(catalog.doc(item.id), item)
    if (additions.length) tx.set(meta, { revision: FieldValue.increment(1) }, { merge: true })
    return additions.length
  })
}

async function main() {
  const args = process.argv.slice(2)
  const rigOnly = args.includes('--rig-only')
  const expressionsOnly = args.includes('--expressions-only')
  if (args.some(arg => !['--apply', '--rig-only', '--expressions-only'].includes(arg)) || (rigOnly && expressionsOnly)) {
    throw new Error('Użycie: tsx scripts/migrate-pet-wardrobe-storage.ts [--apply] [--rig-only | --expressions-only]')
  }
  const apply = args.includes('--apply')
  const expressions = expressionsOnly ? await loadExpressions() : undefined
  if (expressions && !apply) {
    console.log(`Sprawdzono ${expressions.length} minek i plików PNG.`)
    return
  }
  const rigs = Object.values(PET_SPECIES).map(({ assetFile, rigPath }) => ({
    file: `rigs/${assetFile}`, path: rigPath, contentType: 'application/octet-stream'
  }))
  const emulated = !!process.env.FIRESTORE_EMULATOR_HOST || !!process.env.FIREBASE_STORAGE_EMULATOR_HOST
  if (emulated && (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_STORAGE_EMULATOR_HOST)) {
    throw new Error('Migracja lokalna wymaga emulatorów Firestore i Storage.')
  }
  const projectId = emulated ? process.env.GCLOUD_PROJECT || 'demo-duonest-pet-wardrobe' : DUONEST_PROJECT_ID
  if (emulated && !projectId.startsWith('demo-')) throw new Error('Emulatory wymagają projektu demo.')
  const credentialPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH
  const credential = credentialPath ? cert(JSON.parse(await readFile(credentialPath, 'utf8'))) : applicationDefault()
  const app = initializeApp({
    projectId,
    storageBucket: `${projectId}.${emulated ? 'appspot.com' : 'firebasestorage.app'}`,
    credential
  })

  try {
    const db = getFirestore(app)
    const bucket = getStorage(app).bucket()
    if (expressions) {
      const added = await importExpressions(db, bucket, expressions)
      console.log(`Projekt ${projectId}. Dodane minki: ${added}. Pominięte istniejące lub usunięte wpisy: ${expressions.length - added}.`)
      return
    }
    if (rigOnly) {
      console.log(`Projekt ${projectId}. Modele ${rigs.map(rig => rig.path).join(', ')}.`)
      if (apply) await Promise.all(rigs.map(rig => uploadAsset(bucket, rig.file, rig.path, rig.contentType)))
      return
    }
    const catalog = db.collection('pet_wardrobe_catalog')
    const removals = db.collection('pet_wardrobe_removals')
    const meta = db.doc('pet_wardrobe_meta/catalog')
    const [snapshot, metaSnapshot] = await Promise.all([catalog.get(), meta.get()])
    const baseFur = snapshot.docs.find(doc => doc.id === PET_WARDROBE_BASE_FUR_ID)
    const baseRemoval = await removals.doc(PET_WARDROBE_BASE_FUR_ID).get()
    if (baseFur?.get('art')) throw new Error('Domyślna sierść zawiera zapisaną grafikę. Zweryfikuj ją przed migracją.')
    const convertOriginals = metaSnapshot.get('renderScope') !== 'catalog'
    const legacy = snapshot.docs.filter(doc => {
      const art = doc.get('art') as PetWardrobeArt | undefined
      return doc.id !== PET_WARDROBE_BASE_FUR_ID && art && !art.drawingPath && !art.imagePath && (art.strokes.length > 0 || !!art.image)
    })
    console.log(`Projekt ${projectId}. Palety sierści: ${coats.length}. Grafiki do przeniesienia: ${legacy.length}.`)
    if (convertOriginals) console.log('Oryginalne akcesoria zostaną zapisane jako edytowalne grafiki katalogu.')
    if (baseFur || baseRemoval.get('pending')) console.log('Kremowa sierść zostanie usunięta z katalogu i ze strojów.')
    if (!apply) return

    const sources = [
      { file: 'rigs/bunny.riv', path: 'pet-wardrobe/rig/bunny-v1.riv', contentType: 'application/octet-stream' },
      { file: 'rigs/bunny-v2.riv', path: 'pet-wardrobe/rig/bunny-v2.riv', contentType: 'application/octet-stream' },
      { file: 'rigs/bunny-v3.riv', path: 'pet-wardrobe/rig/bunny-v3.riv', contentType: 'application/octet-stream' },
      { file: 'rigs/bunny-v4.riv', path: 'pet-wardrobe/rig/bunny-v4.riv', contentType: 'application/octet-stream' },
      { file: 'rigs/bunny-v5.riv', path: 'pet-wardrobe/rig/bunny-v5.riv', contentType: 'application/octet-stream' },
      { file: 'rigs/bunny-v6.riv', path: 'pet-wardrobe/rig/bunny-v6.riv', contentType: 'application/octet-stream' },
      { file: 'rigs/bunny-v7.riv', path: 'pet-wardrobe/rig/bunny-v7.riv', contentType: 'application/octet-stream' },
      { file: 'rigs/bunny-v12.riv', path: 'pet-wardrobe/rig/bunny-v12.riv', contentType: 'application/octet-stream' },
      ...rigs,
      ...coats.map(item => ({ file: `wardrobe/${item.id}.png`, path: item.previewPath, contentType: 'image/png' })),
      ...PET_WARDROBE_BUILT_INS.map(item => ({
        file: previews[item.id as keyof typeof previews], path: item.previewPath!, contentType: 'image/png'
      }))
    ]
    for (const { file, path, contentType } of sources) {
      await uploadAsset(bucket, file, path, contentType)
    }

    const staged = new Map<string, PetWardrobeArt>()
    if (convertOriginals) {
      for (const [id, placement] of Object.entries(accessoryPlacement)) {
        if (snapshot.docs.some(doc => doc.id === id && doc.get('art')) || (await removals.doc(id).get()).exists) continue
        const png = await readFile(new URL(previews[id as keyof typeof previews], petAssets))
        staged.set(id, await storePetWardrobeArt(bucket, id, { ...placement, strokes: [], image: png.toString('base64') }))
      }
    }

    const used = await db.runTransaction(async tx => {
      const existing = await tx.get(catalog)
      const removedCoats = await tx.getAll(...coats.map(item => removals.doc(item.id)))
      const additions = coats.filter((item, i) => !removedCoats[i].exists && !existing.docs.some(doc => doc.id === item.id))
      const originals = await tx.getAll(
        meta,
        ...PET_WARDROBE_BUILT_INS.map(item => catalog.doc(item.id)),
        ...PET_WARDROBE_BUILT_INS.map(item => removals.doc(item.id))
      )
      const firstConversion = originals[0].get('renderScope') !== 'catalog'
      const saved: string[] = []
      const missingOriginals = PET_WARDROBE_BUILT_INS.filter((_, i) =>
        !originals[i + 1].exists && !originals[i + 1 + PET_WARDROBE_BUILT_INS.length].exists)
      if (existing.size + additions.length + missingOriginals.length > PET_WARDROBE_LIMITS.maxItems) {
        throw new Error('Brak miejsca w katalogu na nowe umaszczenia.')
      }
      for (const item of additions) tx.create(catalog.doc(item.id), item)
      for (const [index, item] of PET_WARDROBE_BUILT_INS.entries()) {
        if (originals[index + 1 + PET_WARDROBE_BUILT_INS.length].exists) continue
        const current = originals[index + 1]
        const art = firstConversion && !current.get('art') ? staged.get(item.id) : undefined
        const patch = {
          previewPath: isPetFurTone(current.get('furTone')) ? furPreviewPath(current.get('furTone')) : item.previewPath,
          ...(art ? { art } : {}),
          ...(firstConversion && item.furTone && !current.get('furTone') ? { furTone: item.furTone } : {})
        }
        if (current.exists) tx.update(current.ref, patch)
        else tx.create(current.ref, { ...item, ...patch })
        if (art) saved.push(item.id)
      }
      tx.set(meta, { rigPath: PET_WARDROBE_RIG_PATH, renderScope: 'catalog', revision: FieldValue.increment(1) }, { merge: true })
      return saved
    })
    for (const [id, art] of staged) {
      if (!used.includes(id)) await removePetWardrobeArt(bucket, id, art)
    }
    if (baseFur || baseRemoval.get('pending')) await deletePetWardrobeItem(db, PET_WARDROBE_BASE_FUR_ID, bucket)

    let migrated = 0
    for (const doc of legacy) {
      const art = await storePetWardrobeArt(bucket, doc.id, doc.get('art') as PetWardrobeArt)
      const changed = await db.runTransaction(async tx => {
        const current = await tx.get(doc.ref)
        if (!current.updateTime?.isEqual(doc.updateTime)) return false
        tx.update(doc.ref, { art })
        tx.set(meta, { revision: FieldValue.increment(1) }, { merge: true })
        return true
      })
      if (changed) migrated++
      else await removePetWardrobeArt(bucket, doc.id, art)
    }
    console.log(`Pliki katalogu są w Storage. Oryginalne akcesoria w edytorze: ${used.length}. Przeniesione dawne grafiki: ${migrated}. Zmienione równolegle wpisy: ${legacy.length - migrated}.`)
  } finally {
    await deleteApp(app)
  }
}

main().catch(error => {
  console.error('Migracja garderoby nie powiodła się.', error.code ?? error.message)
  process.exitCode = 1
})
