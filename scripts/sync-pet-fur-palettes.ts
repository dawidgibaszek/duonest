import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DUONEST_PROJECT_ID } from '../functions/src/firebaseProject'
import { PET_SPECIES } from '../functions/src/petSpecies'
import { PET_FUR_PALETTES, isLegacyPetFurTone } from '../functions/src/petFurLegacy'
import {
  furPreviewPath, PET_WARDROBE_CATALOG_COLLECTION, PET_WARDROBE_LIMITS
} from '../functions/src/petWardrobe'
import { DUONEST_EMULATOR_PROJECT_ID } from '../utils/firebaseEmulatorProject'
import { productionToken } from './import-dev-pet-catalogs'

const requireFunctions = createRequire(new URL('../functions/package.json', import.meta.url))
const sharp = requireFunctions('sharp') as typeof import('sharp')
const loopback = /^(127\.0\.0\.1|localhost):\d+$/
const metaPath = 'pet_wardrobe_meta/catalog'
const coatPrice = '30'

type Field = { stringValue?: string; booleanValue?: boolean; integerValue?: string }
type CatalogDocument = { name: string; fields?: Record<string, Field>; updateTime: string }

export async function syncPetFurPalettes(apply: boolean, production = false, setPrice = false) {
  const project = production ? DUONEST_PROJECT_ID : DUONEST_EMULATOR_PROJECT_ID
  const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST ?? ''
  const storageHost = process.env.FIREBASE_STORAGE_EMULATOR_HOST ?? ''
  if (production) {
    assert.ok(!firestoreHost && !storageHost, 'Wyłącz zmienne emulatorów przed aktualizacją produkcji.')
  } else {
    assert.match(firestoreHost, loopback)
    assert.match(storageHost, loopback)
  }

  const database = `projects/${project}/databases/(default)/documents`
  const firestore = `${production ? 'https://firestore.googleapis.com' : `http://${firestoreHost}`}/v1/${database}`
  const storage = production ? 'https://storage.googleapis.com' : `http://${storageHost}`
  const bucket = `${project}.${production ? 'firebasestorage.app' : 'appspot.com'}`
  const authorization = `Bearer ${production ? await productionToken() : 'owner'}`
  const request = (url: string, options?: RequestInit) => fetch(url, {
    signal: AbortSignal.timeout(20_000), redirect: 'error', ...options,
    headers: { Authorization: authorization, ...options?.headers }
  })
  async function getDocument(path: string) {
    const response = await request(`${firestore}/${path}`)
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`Odczyt katalogu zwrócił HTTP ${response.status}.`)
    return await response.json() as CatalogDocument
  }

  const tones = Object.keys(PET_FUR_PALETTES).filter(isLegacyPetFurTone)
  const definitions = tones.map(tone => ({
    id: tone === 'white' ? tone : `fur_${tone}`,
    tone,
    previewPath: furPreviewPath(tone),
    label: `${PET_FUR_PALETTES[tone].label} sierść`
  }))
  const meta = await getDocument(metaPath)
  const page = await request(`${firestore}/${PET_WARDROBE_CATALOG_COLLECTION}?pageSize=300&mask.fieldPaths=slot&mask.fieldPaths=furTone&mask.fieldPaths=active&mask.fieldPaths=priceDiamonds`)
  if (!page.ok) throw new Error(`Odczyt katalogu zwrócił HTTP ${page.status}.`)
  const { documents = [], nextPageToken } = await page.json() as { documents?: CatalogDocument[]; nextPageToken?: string }
  assert.ok(!nextPageToken, 'Katalog przekracza spodziewany rozmiar.')
  const byId = new Map(documents.map(doc => [doc.name.split('/').at(-1), doc]))
  const missing = definitions.filter(({ id, tone }) => {
    const stored = byId.get(id)?.fields
    const activeDuplicates = documents.filter(doc => doc.fields?.active?.booleanValue &&
      doc.fields?.slot?.stringValue === 'pet_fur' && doc.fields?.furTone?.stringValue === tone &&
      doc.name.split('/').at(-1) !== id)
    assert.equal(activeDuplicates.length, 0, `Powtórzony odcień ${tone}.`)
    if (!byId.has(id)) return true
    assert.ok(stored?.active?.booleanValue && stored.slot?.stringValue === 'pet_fur' &&
      stored.furTone?.stringValue === tone, `Istniejąca pozycja ${id} różni się od palety.`)
    return false
  })
  assert.ok(documents.length + missing.length <= PET_WARDROBE_LIMITS.maxItems, 'Brak miejsca w katalogu na nowe odcienie.')
  const retired = await Promise.all(missing.map(({ id }) => getDocument(`pet_wardrobe_removals/${id}`)))
  assert.ok(retired.every(item => !item), 'Co najmniej jeden planowany wpis został wcześniej wycofany.')
  const priceChanges = setPrice ? definitions.flatMap(({ id }) => {
    const doc = byId.get(id)
    return doc && doc.fields?.priceDiamonds?.integerValue !== coatPrice ? [doc] : []
  }) : []

  const art = new Map(await Promise.all(missing.map(async ({ id, tone, previewPath }) => {
    const original = tone === 'white' ? 'built-in/pet-fur-white.png' : `${id}.png`
    const bytes = PET_FUR_PALETTES[tone].index <= 6
      ? await readFile(new URL(`../tools/pet-assets/wardrobe/${original}`, import.meta.url))
      : await sharp(await readFile(new URL(`../tools/pet-assets/runtime/previews/rabbit-${tone}.webp`, import.meta.url))).png().toBuffer()
    return [previewPath, bytes] as const
  })))
  if (!apply || (!missing.length && !priceChanges.length)) {
    return { project, total: definitions.length, added: 0, missing: missing.length, repriced: 0, pendingPrices: priceChanges.length }
  }

  if (missing.length) {
    const origin = production ? 'https://firebasestorage.googleapis.com' : storage
    const publicAsset = (path: string) => fetch(`${origin}/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media`, {
      method: 'HEAD', signal: AbortSignal.timeout(10_000), redirect: 'error'
    })
    const manifest = await fetch(`${origin}/v0/b/${bucket}/o/pet-wardrobe%2Fruntime%2Fmanifest.json?alt=media`, {
      signal: AbortSignal.timeout(10_000), redirect: 'error'
    })
    assert.ok(manifest.ok, `Najpierw opublikuj dostępny manifest, HTTP ${manifest.status}.`)
    const { version, legacyPalettes } = await manifest.json() as { version: string; legacyPalettes: Record<string, unknown> }
    assert.match(version, /^v[1-9]\d{0,7}$/)
    assert.ok(missing.every(({ tone }) => Object.hasOwn(legacyPalettes, tone)), 'Manifest nie zawiera brakujących odcieni.')
    await Promise.all(Object.keys(PET_SPECIES).map(async species => {
      const rig = await publicAsset(`pet-wardrobe/runtime/${version}/${species}.riv`)
      assert.ok(rig.ok, `Nie udało się pobrać modelu ${species}, HTTP ${rig.status}.`)
    }))
  }

  for (const [path, bytes] of art) {
    const query = new URLSearchParams({ name: path, uploadType: 'media', ifGenerationMatch: '0' })
    const uploaded = await request(`${storage}/upload/storage/v1/b/${bucket}/o?${query}`, {
      method: 'POST', headers: { 'Content-Type': 'image/png' }, body: new Uint8Array(bytes)
    })
    if (uploaded.status === 412) {
      const current = await request(`${storage}/storage/v1/b/${bucket}/o/${encodeURIComponent(path)}?alt=media`)
      assert.ok(current.ok && Buffer.from(await current.arrayBuffer()).equals(bytes), `Podgląd ${path} już istnieje i ma inną zawartość.`)
    } else if (!uploaded.ok) {
      throw new Error(`Zapis podglądu ${path} zwrócił HTTP ${uploaded.status}.`)
    }
  }

  const writes: unknown[] = missing.map(({ id, label, tone, previewPath }) => ({
    update: {
      name: `${database}/${PET_WARDROBE_CATALOG_COLLECTION}/${id}`,
      fields: {
        label: { stringValue: label },
        slot: { stringValue: 'pet_fur' },
        active: { booleanValue: true },
        builtIn: { booleanValue: tone === 'white' },
        rarity: { stringValue: tone === 'white' ? 'beta' : 'ordinary' },
        furTone: { stringValue: tone },
        previewPath: { stringValue: previewPath },
        priceDiamonds: { integerValue: coatPrice }
      }
    },
    currentDocument: { exists: false }
  }))
  for (const { name, updateTime } of priceChanges) {
    writes.push({
      update: { name, fields: { priceDiamonds: { integerValue: coatPrice } } },
      updateMask: { fieldPaths: ['priceDiamonds'] },
      currentDocument: { updateTime }
    })
  }
  const metadata = `${database}/${metaPath}`
  writes.push(meta ? {
    transform: { document: metadata, fieldTransforms: [{ fieldPath: 'revision', increment: { integerValue: '1' } }] },
    currentDocument: { updateTime: meta.updateTime }
  } : {
    update: { name: metadata, fields: { revision: { integerValue: '1' } } },
    currentDocument: { exists: false }
  })
  const committed = await request(`${firestore}:commit`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ writes })
  })
  if (!committed.ok) throw new Error(`Zapis katalogu zwrócił HTTP ${committed.status}. Ponów po sprawdzeniu katalogu.`)
  return { project, total: definitions.length, added: missing.length, missing: 0, repriced: priceChanges.length, pendingPrices: 0 }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const apply = process.argv.includes('--apply')
  const production = process.argv.includes('--production')
  const setPrice = process.argv.includes('--set-price')
  const result = await syncPetFurPalettes(apply, production, setPrice)
  console.log(`Projekt ${result.project}. Paleta: ${result.total} odcieni. Dodano: ${result.added}. Do dodania: ${result.missing}.`)
  if (setPrice) console.log(`Cena: ${coatPrice} diamentów. Zaktualizowano: ${result.repriced}. Do aktualizacji: ${result.pendingPrices}.`)
}
