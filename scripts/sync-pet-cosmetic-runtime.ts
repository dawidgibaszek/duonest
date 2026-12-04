import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DUONEST_PROJECT_ID } from '../functions/src/firebaseProject'
import { PET_FUR_PALETTES } from '../functions/src/petFurLegacy'
import { PET_SPECIES } from '../functions/src/petSpecies'
import { DUONEST_EMULATOR_PROJECT_ID } from '../utils/firebaseEmulatorProject'
import { productionToken } from './import-dev-pet-catalogs'

export async function syncPetCosmeticRuntime(apply: boolean, production = false, version = 'v1') {
  assert.match(version, /^v[1-9]\d{0,7}$/)
  const project = production ? DUONEST_PROJECT_ID : DUONEST_EMULATOR_PROJECT_ID
  const storageHost = process.env.FIREBASE_STORAGE_EMULATOR_HOST ?? ''
  if (production) {
    assert.ok(!storageHost && !process.env.FIRESTORE_EMULATOR_HOST, 'Wyłącz zmienne emulatorów przed publikacją.')
  } else {
    assert.match(storageHost, /^(127\.0\.0\.1|localhost):\d+$/)
  }
  const origin = production ? 'https://storage.googleapis.com' : `http://${storageHost}`
  const bucket = `${project}.${production ? 'firebasestorage.app' : 'appspot.com'}`
  const prefix = 'pet-wardrobe/runtime'
  const runtime = new URL('../assets/pet-wardrobe-runtime/', import.meta.url)
  const species = Object.keys(PET_SPECIES)
  const legacyPalettes = JSON.parse(await readFile(new URL('legacy-palettes.json', runtime), 'utf8'))
  const shadeMap = JSON.parse(await readFile(new URL('shade-map.json', runtime), 'utf8'))
  const legacyStops = Object.fromEntries(Object.entries(PET_FUR_PALETTES)
    .filter(([, palette]) => palette.colors.length === 4)
    .map(([tone, { colors }]) => [tone, colors.map(color => `#${color}`)]))
  legacyStops.white = [15, 18, 14, 8].map(slot => legacyPalettes.white[slot])
  const tones = Object.keys(PET_FUR_PALETTES)
  assert.ok(['natural', ...tones].every(tone => Array.isArray(legacyPalettes[tone]) && legacyPalettes[tone].length === 31))
  assert.equal(shadeMap.length, 31)
  const assets = await Promise.all(species.flatMap(id => [
    { path: `${id}.riv`, source: new URL(`${id}.riv`, runtime), type: 'application/octet-stream' },
    ...[id, `${id}-head`].map(preview => ({
      path: `${preview}.webp`, source: new URL(`../assets/pet-previews/${preview}.webp`, import.meta.url), type: 'image/webp'
    })),
    ...tones.map(tone => ({
      path: `fur/${id}-${tone}.webp`, source: new URL(`previews/${id}-${tone}.webp`, runtime), type: 'image/webp'
    }))
  ]).map(async asset => ({ ...asset, bytes: await readFile(asset.source) })))
  if (!apply) return { project, version, assets: assets.length }

  const authorization = `Bearer ${production ? await productionToken() : 'owner'}`
  const request = (url: string, options?: RequestInit) => fetch(url, {
    signal: AbortSignal.timeout(20_000), redirect: 'error', ...options,
    headers: { Authorization: authorization, ...options?.headers }
  })
  const objectUrl = (path: string) => `${origin}/storage/v1/b/${bucket}/o/${encodeURIComponent(path)}`
  function upload(path: string, bytes: Buffer, type: string, generation: string) {
    const query = new URLSearchParams({ name: path, uploadType: 'media', ifGenerationMatch: generation })
    return request(`${origin}/upload/storage/v1/b/${bucket}/o?${query}`, {
      method: 'POST', headers: { 'Content-Type': type }, body: new Uint8Array(bytes)
    })
  }
  const manifestPath = `${prefix}/manifest.json`
  const bytes = Buffer.from(JSON.stringify({ version, legacyPalettes, legacyStops, shadeMap }))
  const current = await request(objectUrl(manifestPath))
  if (!current.ok && current.status !== 404) throw new Error(`Odczyt manifestu zwrócił HTTP ${current.status}.`)
  const generation = current.ok ? (await current.json() as { generation: string }).generation : '0'
  if (current.ok) {
    const previous = await request(`${objectUrl(manifestPath)}?alt=media&generation=${generation}`)
    assert.ok(previous.ok, `Odczyt wersji manifestu zwrócił HTTP ${previous.status}.`)
    const liveVersion = (await previous.json() as { version: string }).version
    assert.match(liveVersion, /^v[1-9]\d{0,7}$/)
    assert.ok(Number(version.slice(1)) >= Number(liveVersion.slice(1)), `Manifest odwołuje się już do nowszej wersji ${liveVersion}.`)
  }
  for (let offset = 0; offset < assets.length; offset += 8) {
    await Promise.all(assets.slice(offset, offset + 8).map(async ({ path, bytes, type }) => {
      const location = `${prefix}/${version}/${path}`
      const result = await upload(location, bytes, type, '0')
      if (result.status === 412) {
        const existing = await request(`${objectUrl(location)}?alt=media`)
        assert.ok(existing.ok && Buffer.from(await existing.arrayBuffer()).equals(bytes),
          `Zasób ${path} zmienił się. Użyj nowej wersji manifestu.`)
      } else if (!result.ok) {
        throw new Error(`Zapis ${path} zwrócił HTTP ${result.status}.`)
      }
    }))
  }

  const saved = await upload(manifestPath, bytes, 'application/json', generation)
  if (!saved.ok) throw new Error(`Zapis manifestu zwrócił HTTP ${saved.status}.`)
  return { project, version, assets: assets.length }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const version = process.argv.find(arg => arg.startsWith('--version='))?.split('=')[1]
  const result = await syncPetCosmeticRuntime(process.argv.includes('--apply'), process.argv.includes('--production'), version)
  console.log(`Projekt ${result.project}, pakiet ${result.version}, pliki: ${result.assets}.`)
}
