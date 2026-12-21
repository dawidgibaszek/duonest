const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { initializeApp, deleteApp } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')
const { getStorage } = require('firebase-admin/storage')
const { initializeApp: initializeClient, deleteApp: deleteClient } = require('firebase/app')
const { connectFirestoreEmulator, doc, getDocFromServer, getFirestore: clientFirestore, setDoc, updateDoc } = require('firebase/firestore')
const { mutateDuoData } = require('../lib/duoMutations')
const { changeAllPetWardrobeGrants, changePetWardrobeGrant, deletePetWardrobeItem, listPetWardrobe, readPetWardrobeGrants, savePetWardrobeItem } = require('../lib/petWardrobeMutations')
const { listPetWardrobePairs } = require('../lib/petWardrobeAccounts')
const { legacyPetWardrobeRendering } = require('../lib/petWardrobeAssets')
const { fitsPetSpecies, isPetWardrobePurchasable, isPetWardrobeVisibleInShop, PET_WARDROBE_BUILT_INS } = require('../lib/petWardrobe')
const { inspectPetWardrobeGif } = require('../lib/petWardrobeGif')

const emulator = /^(127\.0\.0\.1|localhost):(\d+)$/.exec(process.env.FIRESTORE_EMULATOR_HOST || '')
const storageEmulator = /^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIREBASE_STORAGE_EMULATOR_HOST || '')
const projectId = 'demo-duonest-pet-wardrobe'

test('administrator creates, replaces and removes a Storage-backed fur palette', {
  skip: (!emulator || !storageEmulator) && 'Requires local Firestore and Storage emulators'
}, async () => {
  const id = 'palette_' + randomUUID().replaceAll('-', '')
  const projectId = 'demo-duonest-pet-palette'
  const app = initializeApp({ projectId }, id)
  const db = getFirestore(app)
  const bucket = getStorage(app).bucket(`${projectId}.appspot.com`)
  const item = { label: 'Sierść testowa', rarity: 'rare', slot: 'pet_fur', priceDiamonds: 30, active: true }
  const colors = ['#191919', '#343434', '#414141', '#a8a8a8']
  const save = body => savePetWardrobeItem(db, id, { ...item, ...body }, bucket).then(result => result.item)
  const catalog = db.collection('pet_wardrobe_catalog').doc(id)
  const removal = db.collection('pet_wardrobe_removals').doc(id)
  try {
    await assert.rejects(save({ furColors: ['#FFFFFF'] }), { status: 400 })
    await assert.rejects(save({ furColors: [...colors.slice(0, 3), 'red'] }), { status: 400 })
    await assert.rejects(save({ slot: 'clothes', furColors: colors }), { status: 400 })
    const saved = await save({ furColors: colors })
    assert.match(saved.furPalettePath, new RegExp(`^pet-wardrobe/items/${id}/[a-f0-9-]{36}/palette\\.json$`))
    assert.equal((await catalog.get()).get('furColors'), undefined)
    assert.ok(isPetWardrobePurchasable(saved))
    for (const species of ['rabbit', 'cat', 'dog']) assert.ok(fitsPetSpecies(saved, species))
    const first = bucket.file(saved.furPalettePath)
    assert.deepEqual(JSON.parse((await first.download())[0]), colors.map(color => color.toUpperCase()))
    assert.equal((await first.getMetadata())[0].contentType, 'application/json')
    assert.equal((await save({ priceDiamonds: 42 })).furPalettePath, saved.furPalettePath)

    await assert.rejects(save({ furColors: null }), { status: 400 })
    assert.ok((await first.exists())[0])
    const changed = await save({ furColors: [...colors.slice(0, 3), '#BBC6D7'] })
    assert.notEqual(changed.furPalettePath, saved.furPalettePath)
    assert.equal((await first.exists())[0], false)
    const latest = bucket.file(changed.furPalettePath)
    assert.ok((await latest.exists())[0])

    const failingBucket = { file: () => ({ delete: async () => { throw new Error('Storage unavailable') } }) }
    await assert.rejects(deletePetWardrobeItem(db, id, failingBucket), /Storage unavailable/)
    assert.equal((await catalog.get()).exists, false)
    assert.equal((await removal.get()).get('pending'), true)
    assert.ok((await latest.exists())[0])
    await deletePetWardrobeItem(db, id, bucket)
    assert.equal((await latest.exists())[0], false)
    assert.equal((await removal.get()).get('pending'), false)
    assert.equal((await removal.get()).get('furPalettePath'), undefined)
  } finally {
    await catalog.delete()
    await removal.delete()
    await deleteApp(app)
  }
})

test('wardrobe preserves animated artwork, tempo and the static fallback through a replacement', {
  skip: (!emulator || !storageEmulator) && 'Requires local Firestore and Storage emulators'
}, async () => {
  const id = 'gif_' + randomUUID().replaceAll('-', '')
  const app = initializeApp({ projectId: 'demo-duonest-pet-gif' }, id)
  const db = getFirestore(app)
  const bucket = getStorage(app).bucket('demo-duonest-pet-gif.appspot.com')
  const fixture = join(__dirname, '../../tools/pet-assets/wardrobe/rgb_wave_cap')
  const gif = readFileSync(fixture + '.gif')
  const image = readFileSync(fixture + '.png', 'base64')
  const art = { x: 0.321, y: 0.223, width: 0.36, image, gif: gif.toString('base64'), gifSpeed: 1.5, strokes: [] }
  const item = { label: 'Czapka RGB', rarity: 'divine', slot: 'pet_headwear', priceDiamonds: 1500, active: true }
  const save = value => savePetWardrobeItem(db, id, { ...item, art: value }, bucket)
  try {
    assert.deepEqual(inspectPetWardrobeGif(gif), { width: 176, height: 96, frames: 40 })
    assert.equal(inspectPetWardrobeGif(gif.subarray(0, -1)), undefined)
    const oversized = Buffer.from(gif)
    oversized.writeUInt16LE(257, 6)
    await assert.rejects(save({ ...art, gif: oversized.toString('base64') }), { status: 400 })
    await assert.rejects(save({ ...art, gifSpeed: 3 }), { status: 400 })
    const saved = (await save(art)).item.art
    assert.equal(saved.gifSpeed, 1.5)
    assert.equal(saved.gif, undefined)
    assert.deepEqual((await bucket.file(saved.gifPath).download())[0], gif)
    assert.equal((await bucket.file(saved.gifPath).getMetadata())[0].contentType, 'image/gif')
    assert.equal((await bucket.file(saved.imagePath).download())[0].toString('base64'), image)
    const edited = (await save({ ...art, flipX: true, gifSpeed: 0.75 })).item.art
    assert.equal(edited.flipX, true)
    assert.equal(edited.gifSpeed, 0.75)
    assert.equal((await bucket.file(saved.gifPath).exists())[0], false)
    await deletePetWardrobeItem(db, id, bucket)
    assert.equal((await bucket.file(edited.gifPath).exists())[0], false)
  } finally {
    await db.collection('pet_wardrobe_catalog').doc(id).delete()
    await db.collection('pet_wardrobe_removals').doc(id).delete()
    await deleteApp(app)
  }
})

test('shop checks the entire cart before charging the pair once', {
  skip: !emulator && 'Requires a local Firestore emulator'
}, async () => {
  const pair = randomUUID()
  const users = [randomUUID(), randomUUID()]
  const app = initializeApp({ projectId: 'demo-duonest-pet-cart' }, pair)
  const db = getFirestore(app)
  const pairRef = db.doc(`partnerships/${pair}`)
  const lines = [3, 5, 0].map((priceDiamonds, i) => ({ itemId: 'hat_' + pair.replaceAll('-', '') + i, priceDiamonds }))
  const catalog = lines.map(line => db.doc(`pet_wardrobe_catalog/${line.itemId}`))
  const members = users.flatMap(uid => ['profiles', 'members'].map(collection => db.doc(`${collection}/${uid}`)))
  const checkout = (items, uid = users[0]) => mutateDuoData(db, uid, { action: 'pet/buy-accessory', id: pair, items })
  try {
    await pairRef.set({ partner1_id: users[0], partner2_id: users[1], pet_wallet: { coins: 7, diamonds: 7 }, pet_wardrobe_owned_ids: [] })
    await Promise.all(users.flatMap(uid => [
      db.doc(`profiles/${uid}`).set({ auth_user_id: uid, partnership_id: pair }),
      db.doc(`members/${uid}`).set({ profile_id: uid, partnership_id: pair })
    ]))
    await Promise.all(catalog.map((doc, i) => doc.set({
      slot: 'pet_headwear', label: 'Test', active: true, rarity: 'rare', previewPath: 'test.png', priceDiamonds: lines[i].priceDiamonds
    })))
    await assert.rejects(checkout([], users[0]), { status: 400 })
    await assert.rejects(checkout([lines[0], lines[0]]), { status: 400 })
    await assert.rejects(checkout(lines, randomUUID()), { status: 403 })
    await assert.rejects(checkout(lines), { status: 409 })
    await pairRef.update({ 'pet_wallet.diamonds': 10 })
    await assert.rejects(checkout([lines[0], { ...lines[1], priceDiamonds: 1 }]), { status: 409 })
    await catalog[2].update({ shopPurchasable: false })
    await assert.rejects(checkout(lines), { status: 409 })
    const unchanged = await pairRef.get()
    assert.deepEqual(unchanged.get('pet_wardrobe_owned_ids'), [])
    assert.equal(unchanged.get('pet_wallet.diamonds'), 10)
    await catalog[2].update({ shopPurchasable: true })
    const orders = await Promise.all(users.map(uid => checkout(lines, uid)))
    for (const order of orders) assert.deepEqual(order.inventory, {
      pet_wallet: { coins: 7, diamonds: 2 }, pet_food_stock: {}, pet_inventory_revision: 1
    })
    const result = await pairRef.get()
    assert.deepEqual(result.get('pet_wallet'), { coins: 7, diamonds: 2 })
    assert.deepEqual(result.get('pet_wardrobe_owned_ids'), lines.map(line => line.itemId))
    assert.equal(result.get('pet_wardrobe_revision'), 1)
  } finally {
    await Promise.all([pairRef, ...members, ...catalog].map(doc => doc.delete()))
    await deleteApp(app)
  }
})

test('shop sells accessories to the pair once at the confirmed diamond price', {
  skip: !emulator && 'Requires a local Firestore emulator'
}, async () => {
  const pair = randomUUID()
  const users = [randomUUID(), randomUUID()]
  const app = initializeApp({ projectId: 'demo-duonest-pet-shop' }, pair)
  const db = getFirestore(app)
  const pairRef = db.doc(`partnerships/${pair}`)
  const catalog = db.collection('pet_wardrobe_catalog')
  const legacy = 'legacy_' + pair.replaceAll('-', '')
  const paid = `${legacy}_paid`
  const free = `${legacy}_free`
  const inactive = `${legacy}_off`
  const beta = `${legacy}_beta`
  const fur = { label: 'Srebrna sierść', slot: 'pet_fur', rarity: 'rare', active: true, furTone: 'silver' }
  const refs = [pairRef, ...users.flatMap(uid => ['profiles', 'members', 'pet_wardrobe_grants'].map(collection =>
    db.doc(`${collection}/${uid}`))), ...[legacy, paid, free, inactive, beta].map(id => catalog.doc(id))]
  const purchase = (uid, itemId, priceDiamonds) =>
    mutateDuoData(db, uid, { action: 'pet/buy-accessory', id: pair, itemId, priceDiamonds })
  const read = uid => mutateDuoData(db, uid, { action: 'pet/wardrobe', id: pair })
  try {
    await Promise.all([
      pairRef.set({ partner1_id: users[0], partner2_id: users[1], pet_wallet: { coins: 14, diamonds: 3 } }),
      ...users.flatMap(uid => [
        db.doc(`profiles/${uid}`).set({ auth_user_id: uid, partnership_id: pair }),
        db.doc(`members/${uid}`).set({ profile_id: uid, partnership_id: pair })
      ]),
      db.doc(`pet_wardrobe_grants/${users[0]}`).set({ ownedIds: [legacy] }),
      catalog.doc(legacy).set(fur),
      catalog.doc(inactive).set({ ...fur, active: false })
    ])
    await assert.rejects(savePetWardrobeItem(db, paid, { ...fur, priceDiamonds: -1 }), { status: 400 })
    await assert.rejects(savePetWardrobeItem(db, paid, { ...fur, shopVisible: 'true' }), { status: 400 })
    await assert.rejects(savePetWardrobeItem(db, paid, { ...fur, shopPurchasable: 1 }), { status: 400 })
    const saved = await savePetWardrobeItem(db, paid, { ...fur, priceDiamonds: 3 })
    assert.equal(saved.item.priceDiamonds, 3)
    assert.equal((await savePetWardrobeItem(db, paid, fur)).item.priceDiamonds, 3)
    assert.equal((await read(users[0])).items.find(item => item.id === legacy).priceDiamonds, 1)
    await assert.rejects(purchase(users[0], paid, 1), { status: 409 })
    await assert.rejects(purchase(users[0], inactive, 1), { status: 409 })
    await assert.rejects(purchase(randomUUID(), paid, 3), { status: 403 })
    assert.deepEqual((await purchase(users[1], legacy, 1)).ownedIds, [legacy])

    const results = await Promise.all(users.map(uid => purchase(uid, paid, 3)))
    assert.deepEqual(results.map(result => result.ownedIds), [[legacy, paid], [legacy, paid]])
    const purchased = await pairRef.get()
    assert.deepEqual(purchased.get('pet_wallet'), { coins: 14, diamonds: 0 })
    assert.equal(purchased.get('pet_wardrobe_revision'), 1)
    assert.equal((await read(users[1])).outfit.pet_fur, null)
    assert.equal((await mutateDuoData(db, users[1], { action: 'pet/equip', id: pair, slot: 'pet_fur', itemId: paid })).outfit.pet_fur, paid)
    await savePetWardrobeItem(db, free, { ...fur, priceDiamonds: 2 })
    await assert.rejects(purchase(users[0], free, 2), { status: 409, message: 'Za mało diamentów na ten dodatek.' })
    await savePetWardrobeItem(db, free, { ...fur, priceDiamonds: 0 })
    assert.deepEqual((await purchase(users[0], free, 0)).ownedIds, [legacy, paid, free])
    assert.deepEqual((await pairRef.get()).get('pet_wallet'), { coins: 14, diamonds: 0 })

    const betaInput = { ...fur, rarity: 'beta', priceDiamonds: 0 }
    const defaultBeta = (await savePetWardrobeItem(db, beta, betaInput)).item
    assert.equal(isPetWardrobeVisibleInShop(defaultBeta), false)
    assert.equal(isPetWardrobePurchasable(defaultBeta), false)
    await assert.rejects(purchase(users[0], beta, 0), { status: 409 })

    const previewOnly = (await savePetWardrobeItem(db, beta, { ...betaInput, shopVisible: true })).item
    assert.equal(isPetWardrobeVisibleInShop(previewOnly), true)
    assert.equal(isPetWardrobePurchasable(previewOnly), false)
    await assert.rejects(purchase(users[0], beta, 0), { status: 409 })
    await savePetWardrobeItem(db, beta, { ...betaInput, shopVisible: false, shopPurchasable: true })
    await assert.rejects(purchase(users[0], beta, 0), { status: 409 })
    await savePetWardrobeItem(db, beta, { ...betaInput, shopVisible: true })
    assert.deepEqual((await purchase(users[0], beta, 0)).ownedIds, [legacy, paid, free, beta])
  } finally {
    await Promise.all(refs.map(ref => ref.delete()))
    await deleteApp(app)
  }
})

test('wardrobe migrates legacy grants to the pair, locks writes, and clears revoked outfits', {
  skip: (!emulator || !storageEmulator) && 'Requires local Firestore and Storage emulators with DuoNest rules'
}, async () => {
  const uid = randomUUID()
  const partnerUid = randomUUID()
  const unpairedUid = randomUUID()
  const first = randomUUID()
  const second = randomUUID()
  const pair = randomUUID()
  const itemId = 'item_' + randomUUID().replaceAll('-', '')
  const newSlots = ['pet_face', 'pet_left_shoe', 'pet_right_shoe', 'pet_left_held_item', 'pet_right_held_item', 'pet_expression']
  const newItems = newSlots.map((slot, index) => ({ slot, id: `${itemId}_${index}` }))
  const app = initializeApp({ projectId }, uid)
  const client = initializeClient({ projectId }, uid)
  const db = getFirestore(app)
  const bucket = getStorage(app).bucket(`${projectId}.appspot.com`)
  const clientDb = clientFirestore(client)
  connectFirestoreEmulator(clientDb, emulator[1], Number(emulator[2]), { mockUserToken: { sub: uid } })
  const pairRef = db.doc(`partnerships/${pair}`)
  const meta = db.doc('pet_wardrobe_meta/catalog')
  const extraPairs = Array.from({ length: 150 }, (_, index) =>
    db.doc(`partnerships/zz-${pair}-${String(index).padStart(3, '0')}`))
  const extraUid = randomUUID()
  const extraProfile = randomUUID()
  const excludedUid = randomUUID()
  const excludedProfile = randomUUID()
  const directoryProfiles = extraPairs.slice(2, 23).map(extra => db.doc(`profiles/directory-${extra.id}`))
  const clientPair = doc(clientDb, 'partnerships', pair)
  const read = authId => mutateDuoData(db, authId, { action: 'pet/wardrobe', id: pair })
  const equip = (authId, slot, id) => mutateDuoData(db, authId, { action: 'pet/equip', id: pair, slot, itemId: id })
  const grant = (authId, id, action = 'grant') => changePetWardrobeGrant(db, authId, id, action, pair)
  const save = (id, body) => savePetWardrobeItem(db, id, body, bucket)
  const remove = id => deletePetWardrobeItem(db, id, bucket)
  const account = (uid, disabled = false) => ({ uid, disabled, emailVerified: true, displayName: 'Łukasz' })
  const auth = { async getUsers(ids) {
    return { users: ids.map(({ uid: id }) => ({ ...account(id, id === excludedUid),
      email: id === partnerUid ? 'anna@example.test' : undefined
    })) }
  } }
  const bulk = (action, id, cursor, filters) => changeAllPetWardrobeGrants(db, auth, { action, itemId: id, cursor, filters })
  const setup = [
    [db.doc(`community_terms/${uid}`), { version: 1 }],
    [pairRef, { partner1_id: first, partner2_id: second, pet_fur: 'cream', pet_headwear: 'beret' }],
    [db.doc(`members/${uid}`), { profile_id: first, partnership_id: pair }],
    [db.doc(`profiles/${first}`), { auth_user_id: uid, partnership_id: pair, name: 'Łukasz' }],
    [db.doc(`members/${partnerUid}`), { profile_id: second, partnership_id: pair }],
    [db.doc(`profiles/${second}`), { auth_user_id: partnerUid, partnership_id: pair, name: 'Anna' }],
    [db.doc(`members/${extraUid}`), { profile_id: extraProfile, partnership_id: extraPairs[50].id }],
    [db.doc(`profiles/${extraProfile}`), { auth_user_id: extraUid, partnership_id: extraPairs[50].id }],
    [db.doc(`members/${excludedUid}`), { profile_id: excludedProfile, partnership_id: extraPairs[1].id }],
    [db.doc(`profiles/${excludedProfile}`), { auth_user_id: excludedUid, partnership_id: extraPairs[1].id }],
    ...PET_WARDROBE_BUILT_INS.map(item => [db.doc(`pet_wardrobe_catalog/${item.id}`), item]),
    [db.doc('pet_wardrobe_catalog/cream'), { label: 'Kremowa sierść', slot: 'pet_fur', rarity: 'beta', active: true, builtIn: true }]
  ]
  const art = { x: 0.25, y: 0.55, width: 0.4, strokes: [{ color: '#ffccaa', width: 0.04, points: [0, 0.5, 1, 1] }] }
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xnq0AAAAASUVORK5CYII='
  const item = { label: 'Wstążka', slot: 'clothes', rarity: 'divine', active: true, art }
  const denied = { code: 'permission-denied' }

  try {
    await Promise.all(setup.map(([ref, data]) => ref.set(data)))
    const initial = await read(uid)
    assert.equal(initial.items.length, 5)
    assert.equal(initial.items.some(row => row.id === 'cream'), false)
    assert.ok(initial.items.every(row => row.builtIn && row.rarity === 'beta'))
    assert.deepEqual(initial.ownedIds, [])
    assert.equal(initial.outfit.pet_fur, null)
    assert.equal(initial.outfit.pet_headwear, null)
    await assert.rejects(equip(uid, 'pet_headwear', 'beret'), { status: 403 })
    await assert.rejects(equip(uid, 'pet_fur', 'cream'), { status: 403 })
    await assert.rejects(read(randomUUID()), { status: 403 })
    await assert.rejects(updateDoc(clientPair, { pet_headwear: 'plum_snapback' }), denied)
    await assert.rejects(updateDoc(clientPair, { pet_clothes: itemId }), denied)
    await assert.rejects(setDoc(doc(clientDb, 'pet_wardrobe_grants', uid), { ownedIds: ['beret'] }), denied)
    await assert.rejects(setDoc(doc(clientDb, 'pet_wardrobe_catalog', itemId), item), denied)
    await assert.rejects(updateDoc(clientPair, { pet_wardrobe_revision: 100 }), denied)
    await assert.rejects(updateDoc(clientPair, { pet_wardrobe_owned_ids: ['beret'] }), denied)
    await updateDoc(clientPair, { pet_name: 'Puszek' })

    await db.doc(`pet_wardrobe_grants/${uid}`).set({ ownedIds: ['beret', 'cream'] })
    await db.doc(`pet_wardrobe_grants/${partnerUid}`).set({ ownedIds: ['beret', 'white'] })
    await db.doc(`pet_wardrobe_grants/${unpairedUid}`).set({ ownedIds: ['gold_chain'] })
    const legacy = await readPetWardrobeGrants(db, uid)
    assert.deepEqual(legacy.ownedIds, ['beret', 'white'])
    assert.deepEqual(await readPetWardrobeGrants(db, partnerUid), legacy)
    assert.deepEqual(await readPetWardrobeGrants(db, { pairId: pair }), legacy)
    assert.deepEqual(await readPetWardrobeGrants(db, unpairedUid), { ownedIds: [], partnership: null })
    await assert.rejects(grant(unpairedUid, 'white'), { status: 409 })
    await assert.rejects(changePetWardrobeGrant(db, uid, 'white', 'grant', randomUUID()), { status: 409 })
    await assert.rejects(grant(uid, 'cream'), { status: 404 })
    await assert.rejects(bulk('grant', 'white'), { status: 503 })
    await pairRef.update({ pet_wardrobe_owned_ids: [...legacy.ownedIds, 'cream'] })
    await meta.set({ grantScope: 'partnership' }, { merge: true })
    await remove('cream')
    assert.equal((await pairRef.get()).get('pet_fur'), null)
    assert.deepEqual((await pairRef.get()).get('pet_wardrobe_owned_ids'), legacy.ownedIds)
    assert.deepEqual((await db.doc(`pet_wardrobe_grants/${uid}`).get()).get('ownedIds'), ['beret'])
    await assert.rejects(save('cream', { label: 'Kremowa sierść', slot: 'pet_fur', rarity: 'ordinary', active: true, furTone: 'cream' }),
      { status: 409 })
    await grant(uid, 'beret', 'revoke')
    await grant(partnerUid, 'white', 'revoke')
    assert.equal((await read(uid)).outfit.pet_headwear, null)
    assert.deepEqual((await read(partnerUid)).ownedIds, [])

    await assert.rejects(save('beret', {
      label: 'Beret', slot: 'pet_headwear', rarity: 'ordinary', active: true
    }), { status: 400 })
    await assert.rejects(save(itemId, { ...item, art: { ...art, y: 2 } }), { status: 400 })
    await assert.rejects(save(itemId, { ...item, art: {
      ...art, strokes: [{ ...art.strokes[0], points: [0, '0', 1, 1] }]
    } }), { status: 400 })
    const result = await save(itemId, item)
    assert.deepEqual(result.item.art.strokes, [])
    assert.ok(result.item.art.drawingPath.startsWith(`pet-wardrobe/items/${itemId}/`))
    assert.deepEqual(JSON.parse((await bucket.file(result.item.art.drawingPath).download())[0]), art.strokes)
    const signal = await getDocFromServer(doc(clientDb, 'pet_wardrobe_meta', 'catalog'))
    assert.equal(typeof signal.get('revision'), 'number')
    await assert.rejects(updateDoc(doc(clientDb, 'pet_wardrobe_meta', 'catalog'), { revision: 0 }), denied)

    const beforeGrant = (await pairRef.get()).get('pet_wardrobe_revision')
    await Promise.all([grant(uid, itemId), grant(partnerUid, itemId)])
    assert.deepEqual((await read(partnerUid)).ownedIds, [itemId])
    assert.deepEqual((await pairRef.get()).get('pet_wardrobe_owned_ids'), [itemId])
    await assert.rejects(equip(uid, 'pet_eyewear', itemId), { status: 403 })
    assert.equal((await equip(partnerUid, 'clothes', itemId)).outfit.clothes, itemId)
    assert.deepEqual((await read(uid)).outfit, (await read(partnerUid)).outfit)
    assert.equal((await pairRef.get()).get('pet_clothes'), itemId)
    assert.equal((await pairRef.get()).get('pet_wardrobe_revision'), beforeGrant + 2)

    await grant(uid, itemId, 'revoke')
    assert.equal((await read(uid)).outfit.clothes, null)
    assert.deepEqual((await read(partnerUid)).ownedIds, [])
    await save(itemId, { ...item, active: false })
    assert.equal((await bucket.file(result.item.art.drawingPath).exists())[0], false)
    assert.equal((await read(uid)).outfit.clothes, null)
    await assert.rejects(equip(partnerUid, 'clothes', itemId), { status: 403 })
    await assert.rejects(grant(uid, itemId), { status: 404 })
    await grant(partnerUid, itemId, 'revoke')
    assert.equal((await pairRef.get()).get('pet_clothes'), null)
    assert.deepEqual((await read(partnerUid)).ownedIds, [])
    assert.equal((await pairRef.get()).get('pet_name'), 'Puszek')

    const imageArt = { ...art, strokes: [], image: png }
    await assert.rejects(save(itemId, { ...item, art: { ...imageArt, image: 'PHN2Zy8+' } }), { status: 400 })
    const oversizedPng = Buffer.from(png, 'base64')
    oversizedPng.writeUInt32BE(385, 16)
    oversizedPng.writeUInt32BE(385, 20)
    await assert.rejects(save(itemId, { ...item, art: {
      ...imageArt, image: oversizedPng.toString('base64')
    } }), { status: 400 })
    const imageItem = await save(itemId, { ...item, art: imageArt })
    assert.equal(imageItem.item.art.image, undefined)
    assert.equal((await bucket.file(imageItem.item.art.imagePath).download())[0].toString('base64'), png)
    const beta = await save('beret', { label: 'Beret', slot: 'pet_headwear', rarity: 'beta', active: true, art: imageArt })
    assert.ok(beta.item.art.imagePath)
    assert.equal(legacyPetWardrobeRendering(beta.item).art, undefined)
    const fur = await save('catalog_fur', { label: 'Jasne futro', slot: 'pet_fur', rarity: 'rare', active: true, furTone: 'white' })
    assert.equal(fur.item.furTone, 'white')
    assert.equal(fur.item.art, undefined)
    for (const furTone of ['cinnamon', 'cocoa', 'silver', 'peach', 'lilac']) {
      const changed = await save('catalog_fur', { ...fur.item, furTone })
      assert.equal(changed.item.furTone, furTone)
      assert.equal(changed.item.previewPath, `pet-wardrobe/previews/${furTone}-v1.png`)
      assert.equal(changed.item.art, undefined)
    }
    await assert.rejects(save('catalog_fur', { ...fur.item, furTone: 'unknown' }), { status: 400 })
    const variants = await save('catalog_fur', { ...fur.item, furArt: { cat: art, dog: imageArt } })
    const catPath = variants.item.furArt.cat.drawingPath
    const dogPath = variants.item.furArt.dog.imagePath
    assert.ok(catPath && dogPath)
    const updated = await save('catalog_fur', { ...fur.item, furTone: 'lilac', furArt: { cat: null } })
    assert.equal(updated.item.art, undefined)
    assert.equal(updated.item.furArt.cat, undefined)
    assert.equal(updated.item.furArt.dog.imagePath, dogPath)
    assert.equal((await bucket.file(catPath).exists())[0], false)
    await assert.rejects(save('catalog_fur', { ...fur.item, furArt: { fox: art } }), { status: 400 })
    await save('catalog_fur', { ...fur.item, furArt: { dog: null } })
    assert.equal((await bucket.file(dogPath).exists())[0], false)
    const drawing = { ...imageArt, strokes: Array.from({ length: 100 }, () => ({
      ...art.strokes[0], points: Array.from({ length: 40 }, (_, index) => index / 40)
    })) }
    const combined = await save(itemId, { ...item, art: drawing })
    const fromCatalog = (await read(uid)).items.find(row => row.id === itemId).art
    assert.deepEqual(fromCatalog, combined.item.art)
    assert.equal(JSON.parse((await bucket.file(fromCatalog.drawingPath).download())[0]).length, 100)
    await grant(uid, 'gold_chain')
    await grant(uid, itemId)
    const batch = db.batch()
    for (const extra of extraPairs) batch.set(extra, { pet_wardrobe_owned_ids: [] })
    batch.update(extraPairs[50], { partner1_id: extraProfile, partner2_id: 'missing-profile' })
    batch.update(extraPairs[1], { partner1_id: excludedProfile, partner2_id: 'missing-profile' })
    for (const [index, profile] of directoryProfiles.entries()) {
      const target = extraPairs[index + 2]
      batch.set(profile, { name: 'Profil dodatkowy', partnership_id: target.id })
      batch.update(target, { partner1_id: profile.id, partner2_id: 'missing-profile' })
    }
    await batch.commit()
    const byEmail = await listPetWardrobePairs(db, auth, { q: 'anna@example.test' })
    assert.deepEqual(byEmail.pairs, [{ id: pair, name: null,
      members: [{ name: 'Łukasz', email: null }, { name: 'Anna', email: 'anna@example.test' }] }])
    assert.equal((await listPetWardrobePairs(db, auth, { q: 'anna' })).pairs[0].id, pair)
    const directoryFirst = await listPetWardrobePairs(db, auth, {})
    const directorySecond = await listPetWardrobePairs(db, auth, { cursor: directoryFirst.nextCursor })
    assert.equal(directoryFirst.pairs.length, 20)
    assert.equal(directorySecond.pairs.length, 4)
    assert.equal(new Set([...directoryFirst.pairs, ...directorySecond.pairs].map(row => row.id)).size, 24)
    const filters = { q: 'lukasz', status: 'active' }
    const firstPage = await bulk('grant', itemId, null, filters)
    assert.deepEqual(firstPage, { changed: 0, alreadyOwned: 1, nextCursor: extraPairs[38].id, done: false })
    assert.deepEqual(await bulk('grant', itemId, firstPage.nextCursor, filters),
      { changed: 1, alreadyOwned: 0, nextCursor: extraPairs[78].id, done: false })
    assert.equal((await bulk('grant', itemId, null, filters)).changed, 0)
    assert.deepEqual((await extraPairs[50].get()).get('pet_wardrobe_owned_ids'), [itemId])
    assert.deepEqual((await extraPairs[1].get()).get('pet_wardrobe_owned_ids'), [])
    await equip(uid, 'clothes', itemId)
    await extraPairs[1].update({ pet_wardrobe_owned_ids: [itemId], pet_clothes: itemId })
    const firstRevoke = await bulk('revoke', itemId, null, filters)
    assert.deepEqual(firstRevoke, { changed: 1, alreadyOwned: 0, nextCursor: firstPage.nextCursor, done: false })
    assert.equal((await bulk('revoke', itemId, firstRevoke.nextCursor, filters)).changed, 1)
    assert.equal((await bulk('revoke', itemId, null, filters)).changed, 0)
    assert.equal((await pairRef.get()).get('pet_clothes'), null)
    assert.deepEqual((await extraPairs[50].get()).get('pet_wardrobe_owned_ids'), [])
    const excluded = await extraPairs[1].get()
    assert.deepEqual(excluded.get('pet_wardrobe_owned_ids'), [itemId])
    assert.equal(excluded.get('pet_clothes'), itemId)
    await grant(uid, itemId)
    const extraGrants = db.batch()
    for (const extra of extraPairs) extraGrants.update(extra, { pet_wardrobe_owned_ids: [itemId] })
    await extraGrants.commit()
    await equip(uid, 'clothes', itemId)
    assert.deepEqual(await bulk('revoke', itemId), { changed: 150, alreadyOwned: 0, nextCursor: null, done: false })
    assert.deepEqual(await bulk('revoke', itemId), { changed: 1, alreadyOwned: 0, nextCursor: null, done: true })
    assert.deepEqual(await readPetWardrobeGrants(db, unpairedUid), { ownedIds: [], partnership: null })
    assert.equal((await pairRef.get()).get('pet_clothes'), null)
    assert.deepEqual((await read(uid)).ownedIds, ['gold_chain'])
    await grant(uid, 'gold_chain', 'revoke')
    await Promise.all([grant(uid, itemId), grant(partnerUid, itemId)])
    await equip(uid, 'clothes', itemId)
    await remove(itemId)
    await remove(itemId)
    assert.equal((await bucket.file(fromCatalog.drawingPath).exists())[0], false)
    assert.equal((await bucket.file(fromCatalog.imagePath).exists())[0], false)
    assert.equal((await db.doc(`pet_wardrobe_catalog/${itemId}`).get()).exists, false)
    assert.deepEqual((await pairRef.get()).get('pet_wardrobe_owned_ids'), [])
    assert.equal((await pairRef.get()).get('pet_clothes'), null)
    assert.equal((await read(uid)).items.some(row => row.id === itemId), false)
    await assert.rejects(grant(uid, itemId), { status: 404 })
    await assert.rejects(save(itemId, item), { status: 409 })

    const emptyOutfit = (await read(uid)).outfit
    for (const { id, slot } of newItems) {
      assert.equal(emptyOutfit[slot], null)
      const flipped = slot === 'pet_right_held_item'
      const { item: saved } = await save(id, { ...item, label: slot, slot, art: { ...imageArt, ...(flipped ? { flipX: true } : {}) } })
      assert.equal((await bucket.file(saved.art.imagePath).exists())[0], true)
      assert.equal(saved.art.flipX, flipped ? true : undefined)
      await assert.rejects(equip(uid, slot, id), { status: 403 })
      await grant(uid, id)
      assert.equal((await equip(partnerUid, slot, id)).outfit[slot], id)
    }
    const equipped = (await read(uid)).outfit
    for (const { id, slot } of newItems) assert.equal(equipped[slot], id)
    assert.equal((await read(uid)).items.find(item => item.id === newItems[4].id).art.flipX, true)
    await assert.rejects(equip(uid, newSlots[0], newItems[1].id), { status: 403 })
    await grant(uid, newItems[1].id, 'revoke')
    assert.equal((await read(partnerUid)).outfit.pet_left_shoe, null)
    assert.equal((await read(partnerUid)).outfit.pet_right_shoe, newItems[2].id)
    await grant(uid, newItems[5].id, 'revoke')
    const withoutExpression = (await read(partnerUid)).outfit
    assert.equal(withoutExpression.pet_expression, null)
    assert.equal(withoutExpression.pet_face, newItems[0].id)
    for (const { id } of newItems) await remove(id)

    await pairRef.update({ partner2_id: null })
    await changePetWardrobeGrant(db, { pairId: pair }, 'beret', 'grant')
    assert.deepEqual((await read(uid)).ownedIds, ['beret'])
    assert.equal((await equip(uid, 'pet_headwear', 'beret')).outfit.pet_headwear, 'beret')
    await save('white', {
      label: 'Biała sierść', slot: 'pet_fur', rarity: 'beta', active: true, art: imageArt
    })
    await remove('beret')
    assert.equal((await listPetWardrobe(db)).items.some(row => row.id === 'beret'), false)
    assert.equal((await pairRef.get()).get('pet_headwear'), null)
    assert.deepEqual((await pairRef.get()).get('pet_wardrobe_owned_ids'), [])
    assert.deepEqual((await db.doc(`pet_wardrobe_grants/${uid}`).get()).get('ownedIds'), [])
    await assert.rejects(grant(uid, 'beret'), { status: 404 })
  } finally {
    await deleteClient(client)
    const cleanup = db.batch()
    for (const extra of extraPairs) cleanup.delete(extra)
    for (const profile of directoryProfiles) cleanup.delete(profile)
    await cleanup.commit()
    await Promise.all([
      ...setup.map(([ref]) => ref.delete()), db.doc(`pet_wardrobe_catalog/${itemId}`).delete(),
      ...newItems.flatMap(({ id }) => ['pet_wardrobe_catalog', 'pet_wardrobe_removals']
        .map(collection => db.doc(`${collection}/${id}`).delete())),
      db.doc('pet_wardrobe_catalog/catalog_fur').delete(), db.doc('pet_wardrobe_meta/catalog').delete(),
      db.doc(`pet_wardrobe_removals/${itemId}`).delete(), db.doc('pet_wardrobe_removals/beret').delete(),
      db.doc('pet_wardrobe_removals/cream').delete(),
      db.doc(`pet_wardrobe_grants/${uid}`).delete(), db.doc(`pet_wardrobe_grants/${partnerUid}`).delete(),
      db.doc(`pet_wardrobe_grants/${unpairedUid}`).delete()
    ])
    await deleteApp(app)
  }
})
