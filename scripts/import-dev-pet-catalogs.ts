import assert from 'node:assert/strict'
import { exec } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { applicationDefault, cert } from 'firebase-admin/app'
import { DUONEST_PROJECT_ID } from '../functions/src/firebaseProject'
import { documentId } from '../functions/src/partnershipAccess'
import { PET_WARDROBE_CATALOG_COLLECTION } from '../functions/src/petWardrobe'
import type { PetWardrobeBucket } from '../functions/src/petWardrobeAssets'
import { DUONEST_EMULATOR_PROJECT_ID } from '../utils/firebaseEmulatorProject'

type Fields = Record<string, { stringValue?: string; mapValue?: { fields?: Fields } }>
type Document = { name: string; fields: Fields }
type Write = { update: Document; updateMask?: { fieldPaths: string[] } }
type CliTokens = { access_token?: string; expires_at?: number }

const wardrobe = PET_WARDROBE_CATALOG_COLLECTION
const food = 'pet_food'
const metadataPath = 'pet_wardrobe_meta/catalog'
const production = `https://firestore.googleapis.com/v1/projects/${DUONEST_PROJECT_ID}/databases/(default)/documents`
const productionBucket = `${DUONEST_PROJECT_ID}.firebasestorage.app`
const localDocuments = `projects/${DUONEST_EMULATOR_PROJECT_ID}/databases/(default)/documents`
const loopback = /^(127\.0\.0\.1|localhost):\d+$/
const cli = promisify(exec)

async function cliTokens(): Promise<CliTokens | undefined> {
  const { stdout } = await cli('firebase login:list --json', { timeout: 10_000, windowsHide: true })
  return JSON.parse(stdout).result?.[0]?.tokens
}

export async function productionToken() {
  const credentialsPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH
  if (credentialsPath || process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    try {
      const credential = credentialsPath
        ? cert(JSON.parse(await readFile(credentialsPath, 'utf8')))
        : applicationDefault()
      return (await credential.getAccessToken()).access_token
    } catch {
      throw new Error('Nie udało się uwierzytelnić dostępu do produkcji skonfigurowanymi poświadczeniami.')
    }
  }

  // Firebase CLI returns session credentials in JSON. Keep the output in memory.
  try {
    let tokens = await cliTokens()
    if (tokens?.access_token && (tokens.expires_at ?? 0) <= Date.now() + 60_000) {
      await cli('firebase projects:list --json', { timeout: 15_000, windowsHide: true })
      tokens = await cliTokens()
    }
    if (tokens?.access_token) return tokens.access_token
  } catch {
    // CLI errors may include captured command output.
  }
  throw new Error('Zaloguj się przez firebase login lub skonfiguruj GOOGLE_APPLICATION_CREDENTIALS.')
}

async function request(url: string, options: RequestInit) {
  return fetch(url, { signal: AbortSignal.timeout(15_000), redirect: 'error', ...options })
}

async function readCatalog(collection: string, headers: HeadersInit) {
  const documents: Document[] = []
  let pageToken = ''
  do {
    const query = new URLSearchParams({ pageSize: '300' })
    if (pageToken) query.set('pageToken', pageToken)
    const response = await request(`${production}/${collection}?${query}`, { headers })
    if (!response.ok) throw new Error(`Odczyt katalogu produkcyjnego zwrócił HTTP ${response.status}.`)
    const page = await response.json() as { documents?: Document[]; nextPageToken?: string }
    documents.push(...(page.documents ?? []))
    pageToken = page.nextPageToken ?? ''
  } while (pageToken)
  return documents
}

async function writeCatalog(writes: Write[]) {
  const host = process.env.FIRESTORE_EMULATOR_HOST ?? ''
  assert.match(host, loopback)
  if (writes.length > 500) throw new Error('Katalog przekracza limit zapisu Firestore.')
  if (!writes.length) return
  const response = await request(`http://${host}/v1/${localDocuments}:commit`, {
    method: 'POST',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes })
  })
  if (!response.ok) throw new Error(`Zapis katalogu w emulatorze zwrócił HTTP ${response.status}.`)
}

async function importFood(headers: HeadersInit) {
  const documents = await readCatalog(food, headers)
  await writeCatalog(documents.map(({ name, fields }) => ({
    update: { name: `${localDocuments}/${food}/${documentId(name.split('/').at(-1))}`, fields }
  })))
  return documents.length
}

async function copyAssets(paths: string[], headers: HeadersInit, bucket: PetWardrobeBucket) {
  for (let offset = 0; offset < paths.length; offset += 8) {
    await Promise.all(paths.slice(offset, offset + 8).map(async path => {
      const url = `https://storage.googleapis.com/storage/v1/b/${productionBucket}/o/${encodeURIComponent(path)}?alt=media`
      const response = await request(url, { headers })
      if (!response.ok) throw new Error(`Odczyt pliku ${path} zwrócił HTTP ${response.status}.`)
      const contentType = response.headers.get('content-type') ?? undefined
      const cacheControl = response.headers.get('cache-control') ?? undefined
      await bucket.file(path).save(Buffer.from(await response.arrayBuffer()), {
        resumable: false, metadata: { contentType, cacheControl }
      })
    }))
  }
}

async function importWardrobe(bucket: PetWardrobeBucket, headers: HeadersInit) {
  assert.equal(bucket.name, `${DUONEST_EMULATOR_PROJECT_ID}.appspot.com`)
  assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST ?? '', loopback)
  const [documents, metadata] = await Promise.all([
    readCatalog(wardrobe, headers),
    request(`${production}/${metadataPath}`, { headers })
  ])
  if (!metadata.ok && metadata.status !== 404) {
    throw new Error(`Odczyt metadanych katalogu zwrócił HTTP ${metadata.status}.`)
  }
  const sourceMeta = metadata.ok ? (await metadata.json() as Document).fields : {}
  const catalogMeta = Object.fromEntries(Object.entries(sourceMeta).filter(([field]) =>
    ['renderScope', 'removedBuiltIns', 'revision'].includes(field)))

  const paths = new Set<string>()
  const writes: Write[] = documents.map(({ name, fields }) => {
    const id = name.split('/').at(-1) ?? ''
    assert.match(id, /^[a-z][a-z0-9_]{0,47}$/, 'Niepoprawny identyfikator akcesorium.')
    const artwork = [fields.art?.mapValue?.fields, ...Object.values(fields.furArt?.mapValue?.fields ?? {}).map(variant => variant.mapValue?.fields)]
    for (const path of [fields.previewPath?.stringValue, fields.furPalettePath?.stringValue, ...artwork.flatMap(art => [
      art?.imagePath?.stringValue, art?.drawingPath?.stringValue, art?.gifPath?.stringValue
    ])]) {
      if (!path) continue
      assert.match(path, /^pet-wardrobe\/(?:previews\/[a-z0-9_-]+\.png|items\/[a-z0-9_]+\/[a-f0-9-]+\/(?:drawing\.json|image\.png|animation\.gif|palette\.json))$/)
      paths.add(path)
    }
    return { update: { name: `${localDocuments}/${wardrobe}/${id}`, fields } }
  })
  if (Object.keys(catalogMeta).length) {
    writes.push({
      update: { name: `${localDocuments}/${metadataPath}`, fields: catalogMeta },
      updateMask: { fieldPaths: Object.keys(catalogMeta) }
    })
  }
  // Publish the catalog once all referenced files are available in Storage.
  await copyAssets([...paths], headers, bucket)
  await writeCatalog(writes)
  return { items: documents.length, files: paths.size }
}

export async function importDevPetCatalogs(bucket: PetWardrobeBucket) {
  const headers = productionToken().then(token => ({ Authorization: `Bearer ${token}` }))
  const [wardrobeResult, foodResult] = await Promise.allSettled([
    headers.then(auth => importWardrobe(bucket, auth)),
    headers.then(importFood)
  ])
  if (wardrobeResult.status === 'fulfilled') {
    const { items, files } = wardrobeResult.value
    console.log(`Garderoba z produkcji: ${items} akcesoriów i ${files} plików.`)
  } else {
    console.warn('Nie udało się zaimportować garderoby z produkcji.', wardrobeResult.reason?.message)
  }
  if (foodResult.status === 'fulfilled') {
    console.log(`Jedzenie z produkcji: ${foodResult.value} produktów.`)
  } else {
    console.warn('Nie udało się zaimportować katalogu jedzenia z produkcji.', foodResult.reason?.message)
  }
}
