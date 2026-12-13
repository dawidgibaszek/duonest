import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { deleteApp, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getDatabase } from 'firebase-admin/database'
import { getFirestore } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'
import { pairWithCode, syncAccount } from '../functions/src/duoAccount'
import { PET_SPECIES } from '../functions/src/petSpecies'
import { savePetFood, validatePetFood } from '../functions/src/petFoodCatalog'
import { DUONEST_EMULATOR_PROJECT_ID } from '../utils/firebaseEmulatorProject'
import { importDevPetCatalogs } from './import-dev-pet-catalogs'
import { syncPetFurPalettes } from './sync-pet-fur-palettes'
import { syncPetCosmeticRuntime } from './sync-pet-cosmetic-runtime'

async function seedLocalFood(db: ReturnType<typeof getFirestore>, folder: URL) {
  const manifest = await readFile(new URL('catalog.json', folder), 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!manifest) return
  const rows = JSON.parse(manifest)
  assert.ok(Array.isArray(rows), 'Niepoprawny lokalny katalog jedzenia.')
  const items = await Promise.all(rows.map(async row => {
    assert.ok(typeof row.id === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(row.id), 'Niepoprawny identyfikator jedzenia.')
    const bytes = await readFile(new URL(row.id + '.webp', folder))
    return validatePetFood(row.id, { ...row, image: 'data:image/webp;base64,' + bytes.toString('base64') })
  }))
  for (const item of items) {
    if (!(await db.collection('pet_food').doc(item.id).get()).exists) await savePetFood(db, item.id, item)
  }
}

export async function seedDevFirebase() {
  const projectId = DUONEST_EMULATOR_PROJECT_ID
  const petAssets = new URL('../tools/pet-assets/', import.meta.url)
  assert.equal(process.env.GCLOUD_PROJECT, projectId)
  for (const [service, port] of Object.entries({
    FIREBASE_AUTH_EMULATOR_HOST: 9099,
    FIRESTORE_EMULATOR_HOST: 8080,
    FIREBASE_DATABASE_EMULATOR_HOST: 9000,
    FIREBASE_STORAGE_EMULATOR_HOST: 9199
  })) {
    assert.match(process.env[service] ?? '', new RegExp(`^(127\\.0\\.0\\.1|localhost):${port}$`), `Brak lokalnego emulatora ${service}.`)
  }

  const app = initializeApp({ projectId, databaseURL: `https://${projectId}.firebaseio.com`, storageBucket: `${projectId}.appspot.com` })
  const auth = getAuth(app)
  const db = getFirestore(app)
  const rtdb = getDatabase(app)
  const bucket = getStorage(app).bucket()

  try {
    // The CLI may only configure <project>-default-rtdb. Install the same rules
    // for <project> directly, as Admin SDK setRules requests Google credentials even locally.
    const host = process.env.FIREBASE_DATABASE_EMULATOR_HOST
    const response = await fetch(`http://${host}/.settings/rules.json?ns=${projectId}`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
      body: await readFile(new URL('../database.rules.json', import.meta.url), 'utf8'),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000)
    })
    if (!response.ok) throw new Error(`Emulator RTDB odrzucił reguły dla ${projectId} (HTTP ${response.status}).`)

    const [first, second] = await Promise.all(['test@test.pl', 'test2@test.pl'].map(async (email, index) => {
      const settings = { email, password: 'test123', emailVerified: true, displayName: `Test ${index + 1}` }
      const existing = await auth.getUserByEmail(email).catch((error: { code?: string }) => {
        if (error.code !== 'auth/user-not-found') throw error
      })
      const { uid, displayName, emailVerified } = existing ?? await auth.createUser(settings)
      const user = { uid, email, name: displayName, email_verified: emailVerified }
      const { profile_id } = await syncAccount(db, rtdb, user)
      assert.ok(profile_id, `Brak profilu ${email}.`)
      return { user, profileId: profile_id }
    }))

    const code = (await db.collection('profiles').doc(second.profileId).get()).get('pairing_code')
    const { partnership, error } = await pairWithCode(db, rtdb, first.user, code)
    assert.ok(partnership?.id, `Nie udało się sparować kont testowych (${error}).`)

    const catalogImport = process.env.DUONEST_DEV_SKIP_CATALOG_IMPORT === '1'
      ? Promise.resolve()
      : importDevPetCatalogs(bucket)
    await Promise.all([
      Promise.all([syncPetCosmeticRuntime(true), catalogImport]).then(async () => {
        await syncPetFurPalettes(true)
        await seedLocalFood(db, new URL('food/', petAssets))
        await seedLocalFood(db, new URL('../.local-pet-food/', import.meta.url))
      }),
      ...Object.values(PET_SPECIES).map(({ assetFile, rigPath }) => bucket.upload(fileURLToPath(new URL(`rigs/${assetFile}`, petAssets)), {
        destination: rigPath,
        metadata: { contentType: 'application/octet-stream' }
      }))
    ])
    console.log('Emulatory gotowe. Konta test@test.pl i test2@test.pl są sparowane.')
  } finally {
    await deleteApp(app)
  }
}
