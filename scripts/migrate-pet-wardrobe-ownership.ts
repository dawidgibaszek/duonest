import { readFile } from 'node:fs/promises'
import { applicationDefault, cert, deleteApp, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { DUONEST_PROJECT_ID } from '../functions/src/firebaseProject'
import { documentId } from '../functions/src/partnershipAccess'
import { PET_WARDROBE_OWNED_FIELD } from '../functions/src/petWardrobe'
import { readLegacyPairWardrobe } from '../functions/src/petWardrobeMutations'

async function main() {
  const args = process.argv.slice(2)
  if (args.some(arg => arg !== '--apply')) throw new Error('Użycie: tsx scripts/migrate-pet-wardrobe-ownership.ts [--apply]')
  const apply = args.includes('--apply')
  const emulated = !!process.env.FIRESTORE_EMULATOR_HOST
  const projectId = emulated ? process.env.GCLOUD_PROJECT || 'demo-duonest-pet-wardrobe' : DUONEST_PROJECT_ID
  if (emulated && !projectId.startsWith('demo-')) throw new Error('Emulator wymaga projektu demo.')
  const path = process.env.FIREBASE_SERVICE_ACCOUNT_PATH
  const credential = path ? cert(JSON.parse(await readFile(path, 'utf8'))) : applicationDefault()
  const app = initializeApp({ projectId, credential })

  try {
    const db = getFirestore(app)
    const meta = db.doc('pet_wardrobe_meta/catalog')
    if ((await meta.get()).get('grantScope') === 'partnership') {
      console.log(`Projekt ${projectId}. Własność przedmiotów jest już przypisana do Gniazdek.`)
      return
    }

    const ids = new Set<string>()
    let accounts = 0
    for await (const grant of db.collection('pet_wardrobe_grants').select('ownedIds').stream()) {
      const stored = grant.get('ownedIds')
      if (!Array.isArray(stored) || !stored.length) continue
      accounts++
      const pid = (await db.collection('members').doc(grant.id).get()).get('partnership_id')
      if (typeof pid === 'string' && pid) ids.add(documentId(pid))
    }

    let migratedPairs = 0
    let assignments = 0
    for (const pid of ids) {
      const ref = db.collection('partnerships').doc(pid)
      const total = await db.runTransaction(async tx => {
        const current = (await tx.get(ref)).data()
        if (!current || Array.isArray(current[PET_WARDROBE_OWNED_FIELD])) return 0
        const owned = await readLegacyPairWardrobe(tx, db, pid, current)
        if (apply && owned.length) {
          tx.update(ref, { [PET_WARDROBE_OWNED_FIELD]: owned, pet_wardrobe_revision: FieldValue.increment(1) })
        }
        return owned.length
      })
      if (total) migratedPairs++
      assignments += total
    }
    if (apply) await meta.set({ grantScope: 'partnership', revision: FieldValue.increment(1) }, { merge: true })
    console.log(`Projekt ${projectId}. Tryb ${apply ? 'zapisu' : 'odczytu'}. Konta z dawnymi nadaniami: ${accounts}. Gniazdka do aktualizacji: ${migratedPairs}. Przypisania do Gniazdek: ${assignments}.`)
  } finally {
    await deleteApp(app)
  }
}

main().catch(error => {
  console.error('Migracja własności garderoby nie powiodła się.', error.code ?? error.message)
  process.exitCode = 1
})
