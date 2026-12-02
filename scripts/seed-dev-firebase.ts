import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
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
    const accounts = await Promise.all(['test@test.pl', 'test2@test.pl'].map(async (email, index) => {
      const settings = { email, password: 'test123', emailVerified: true, displayName: `Test ${index + 1}` }
      const existing = await auth.getUserByEmail(email).catch((error: { code?: string }) => {
        if (error.code !== 'auth/user-not-found') throw error
      })
      const { uid } = existing ? await auth.updateUser(existing.uid, settings) : await auth.createUser(settings)
      const user = { uid, email, name: settings.displayName, email_verified: true }
      const { profile_id } = await syncAccount(db, rtdb, user)
      assert.ok(profile_id, `Brak profilu ${email}.`)
      return { user, profile: db.collection('profiles').doc(profile_id) }
    }))

    const [first, second] = accounts
    const code = (await second.profile.get()).get('pairing_code')
    const { partnership, error } = await pairWithCode(db, rtdb, first.user, code)
    assert.ok(partnership?.id, `Nie udało się sparować kont testowych (${error}).`)

    await Promise.all([
      importDevPetCatalogs(bucket).then(async () => {
        await seedLocalFood(db, new URL('../assets/pet-food/', import.meta.url))
        await seedLocalFood(db, new URL('../.local-pet-food/', import.meta.url))
      }),
      auth.setCustomUserClaims(first.user.uid, { duoAdmin: true }),
      ...accounts.map(({ profile }) => profile.update({
        onboarding_stage: 'complete',
        onboarding_partnership_id: partnership.id
      })),
      ...Object.values(PET_SPECIES).map(({ assetFile, rigPath }) => bucket.upload(`assets/${assetFile}`, {
        destination: rigPath,
        metadata: { contentType: 'application/octet-stream' }
      }))
    ])
    console.log('Emulatory gotowe. Konta test@test.pl i test2@test.pl są sparowane.')
  } finally {
    await deleteApp(app)
  }
}
