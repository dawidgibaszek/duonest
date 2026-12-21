const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { initializeApp, deleteApp } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')
const { initializeApp: initializeClient, deleteApp: deleteClient } = require('firebase/app')
const {
  collection, connectFirestoreEmulator, doc, getDocsFromServer, getFirestore: clientFirestore, setDoc, writeBatch
} = require('firebase/firestore')

const emulator = /^(127\.0\.0\.1|localhost):(\d+)$/.exec(process.env.FIRESTORE_EMULATOR_HOST || '')
const projectId = process.env.GCLOUD_PROJECT?.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-duonest-shopping-categories'

test('both partners can remember a category atomically and access ends when the pair is dissolved', {
  skip: !emulator && 'Requires a local Firestore emulator with DuoNest rules'
}, async () => {
  const pid = randomUUID()
  const [first, second, outsider] = Array.from({ length: 3 }, () => randomUUID())
  const admin = initializeApp({ projectId }, pid)
  const clients = [first, second, outsider].map(uid => initializeClient({ projectId }, uid))
  const database = getFirestore(admin)
  const [ownerDb, partnerDb, otherDb] = clients.map((app, index) => {
    const firestore = clientFirestore(app)
    connectFirestoreEmulator(firestore, emulator[1], Number(emulator[2]), { mockUserToken: { sub: [first, second, outsider][index] } })
    return firestore
  })
  const pair = database.doc(`partnerships/${pid}`)
  const path = `${pair.path}/shopping_categories`
  const categoryId = 'p_bWxla28'
  const product = { id: randomUUID(), partnership_id: pid, added_by: first, title: 'mleko', category: 'Nabiał i jajka', is_completed: false, sort_position: -5.25 }
  const ref = firestore => doc(firestore, path, categoryId)
  const denied = { code: 'permission-denied' }
  try {
    await Promise.all([
      pair.set({ partner1_id: first, partner2_id: second }),
      ...[first, second].flatMap(uid => [
        database.doc(`community_terms/${uid}`).set({ version: 1 }),
        database.doc(`members/${uid}`).set({ profile_id: uid, partnership_id: pid }),
        database.doc(`profiles/${uid}`).set({ auth_user_id: uid, partnership_id: pid })
      ])
    ])
    const batch = writeBatch(ownerDb)
    batch.set(doc(ownerDb, 'shopping_items', product.id), product)
    batch.set(ref(ownerDb), { category: product.category })
    await batch.commit()
    await database.doc(`shopping_items/${product.id}`).delete()

    const readCategories = firestore => getDocsFromServer(collection(firestore, path))
    assert.deepEqual((await readCategories(partnerDb)).docs.map(row => row.data()), [{ category: product.category }])
    await setDoc(ref(partnerDb), { category: 'Bez kategorii' })
    assert.equal((await readCategories(ownerDb)).docs[0].get('category'), 'Bez kategorii')
    const categoryRef = firestore => doc(firestore, path, 'c_dGFyZw')
    await setDoc(categoryRef(partnerDb), { category: 'Targ' })
    await setDoc(categoryRef(ownerDb), { display_name: 'Warzywniak' }, { merge: true })
    await setDoc(categoryRef(partnerDb), { category: 'Targ' }, { merge: true })
    await setDoc(doc(ownerDb, path, 'layout'), { order: ['Targ', 'Bez kategorii'] })
    const records = (await readCategories(partnerDb)).docs
    assert.deepEqual(records.find(row => row.id === 'c_dGFyZw').data(), { category: 'Targ', display_name: 'Warzywniak' })
    assert.deepEqual(records.find(row => row.id === 'layout').data(), { order: ['Targ', 'Bez kategorii'] })
    await assert.rejects(readCategories(otherDb), denied)
    await assert.rejects(setDoc(ref(otherDb), { category: 'Inne' }), denied)
    await assert.rejects(setDoc(ref(ownerDb), { category: '', unexpected: 'invalid' }), denied)
    await assert.rejects(setDoc(doc(ownerDb, path, 'not-a-product-key'), { category: 'Inne' }), denied)
    await assert.rejects(setDoc(doc(ownerDb, path, 'layout'), { order: 'Targ' }), denied)
    await assert.rejects(setDoc(categoryRef(ownerDb), { category: 'Inne', display_name: 'Warzywniak' }), denied)
    await assert.rejects(setDoc(categoryRef(ownerDb), { display_name: 'x'.repeat(61) }, { merge: true }), denied)
    await assert.rejects(setDoc(ref(ownerDb), { display_name: 'Warzywniak' }, { merge: true }), denied)
    await assert.rejects(setDoc(categoryRef(otherDb), { display_name: 'Warzywniak' }, { merge: true }), denied)
    await assert.rejects(setDoc(categoryRef(otherDb), { deleted: true }, { merge: true }), denied)
    await assert.rejects(setDoc(categoryRef(ownerDb), { deleted: 'yes' }, { merge: true }), denied)
    await assert.rejects(setDoc(doc(ownerDb, path, 'c_default'), { category: 'Bez kategorii', deleted: true }), denied)
    await setDoc(doc(ownerDb, 'shopping_items', product.id), { ...product, category: 'Targ' })
    const remove = writeBatch(partnerDb)
    remove.set(categoryRef(partnerDb), { category: 'Targ', deleted: true }, { merge: true })
    remove.update(doc(partnerDb, 'shopping_items', product.id), { category: 'Bez kategorii', sort_position: null })
    await remove.commit()
    assert.equal((await database.doc(`shopping_items/${product.id}`).get()).get('category'), 'Bez kategorii')
    assert.equal((await readCategories(ownerDb)).docs.find(row => row.id === 'c_dGFyZw').get('deleted'), true)
    await setDoc(categoryRef(ownerDb), { deleted: false }, { merge: true })

    await pair.delete()
    await assert.rejects(readCategories(partnerDb), denied)
    await assert.rejects(setDoc(ref(ownerDb), { category: 'Inne' }), denied)
  } finally {
    await Promise.all([database.recursiveDelete(pair), database.doc(`shopping_items/${product.id}`).delete(), ...[first, second].flatMap(uid => [
      database.doc(`community_terms/${uid}`).delete(), database.doc(`members/${uid}`).delete(), database.doc(`profiles/${uid}`).delete()
    ])])
    await Promise.all([...clients.map(deleteClient), deleteApp(admin)])
  }
})
