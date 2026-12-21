const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { initializeApp, deleteApp } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')
const { calculatePetCare, createPetCareState } = require('../lib/petCare')
const { petDirtiness, petDirtSpots, visibleDirtCount } = require('../lib/petDirt')
const { mutateDuoData } = require('../lib/duoMutations')
const { savePetFood, deletePetFood } = require('../lib/petFoodCatalog')

const host = process.env.FIRESTORE_EMULATOR_HOST
const projectId = process.env.DUONEST_PET_TEST_PROJECT || 'demo-duonest-pet-care'
const safeEmulator = /^(127\.0\.0\.1|localhost):\d+$/.test(host || '') && projectId.startsWith('demo-')

test('Firestore pet care authorizes both partners and serializes and deduplicates mutations', {
  skip: !safeEmulator && 'Requires a local Firestore emulator and demo project'
}, async () => {
  const unique = randomUUID()
  const app = initializeApp({ projectId }, unique)
  const db = getFirestore(app)
  const pair = `pair-${unique}`
  const first = `first-${unique}`
  const second = `second-${unique}`
  const foodId = `food-${unique}`
  const pairRef = db.collection('partnerships').doc(pair)
  const newRequest = () => `pet_${randomUUID().replaceAll('-', '')}`
  const read = uid => mutateDuoData(db, uid, { action: 'pet/read', id: pair })
  const act = (uid, kind, requestId, id = pair) => mutateDuoData(db, uid, { action: 'pet/care', id, kind, requestId })
  const members = [first, second].flatMap(uid => [
    [db.collection('members').doc(uid), { profile_id: uid, partnership_id: pair }],
    [db.collection('profiles').doc(uid), { auth_user_id: uid, partnership_id: pair }]
  ])

  try {
    await Promise.all([...members, [pairRef, { partner1_id: first, partner2_id: second, pet_name: 'Puszek' }]]
      .map(([ref, data]) => ref.set(data)))
    const [initial, peer] = await Promise.all([read(first), read(second)])
    assert.equal(initial.state.stats.health, 100)
    assert.equal(peer.state.revision, 0)
    const initialized = (await pairRef.get()).data().pet_care
    assert.equal(initialized.stats.hunger, 100)
    assert.equal(initialized.lastInteractionAt, null)
    assert.deepEqual((await pairRef.get()).get('pet_wallet'), { coins: 0, diamonds: 0 })
    await read(first)
    assert.deepEqual((await pairRef.get()).data().pet_care, initialized)

    // Seed an existing pet and verify the read and write paths keep its progress.
    const stored = createPetCareState(Date.now() - 3_600_000)
    stored.stats = { hunger: 40, hydration: 40, hygiene: 70, happiness: 70, energy: 70, health: 45 }
    const wallet = { coins: 125, diamonds: 8 }
    await pairRef.update({ pet_care: stored, pet_wallet: wallet })
    assert.equal((await read(first)).state.stats.health, 45)
    const feedId = newRequest()
    const [fed, watered, replay] = await Promise.all([
      act(first, 'feed', feedId), act(second, 'hydrate', newRequest()), act(first, 'feed', feedId)
    ])
    assert.ok(fed.gained > 64 && fed.gained < 65)
    assert.ok(watered.gained > 64 && watered.gained < 65)
    assert.equal(replay.gained, fed.gained)
    const updated = (await pairRef.get()).data()
    assert.equal(updated.pet_name, 'Puszek')
    assert.deepEqual(updated.pet_wallet, wallet)
    assert.equal(updated.pet_care.revision, 2)
    assert.ok(updated.pet_care.stats.hunger > 99 && updated.pet_care.stats.hydration > 99)
    assert.equal(updated.pet_care.stats.health, 45)
    assert.ok([first, second].includes(updated.pet_care.lastInteractionBy))
    assert.ok(['feed', 'hydrate'].includes(updated.pet_care.lastInteractionType))
    assert.ok(updated.pet_care.lastInteractionAt >= stored.lastCalculatedAt)

    const secondRead = await read(second)
    assert.equal(secondRead.state.revision, 2)
    assert.equal(secondRead.state.lastInteractionBy, updated.pet_care.lastInteractionBy)
    const anotherFeed = await act(first, 'feed', newRequest())
    assert.equal(anotherFeed.gained, 100 - calculatePetCare(updated.pet_care, anotherFeed.state.lastCalculatedAt).stats.hunger)
    assert.equal(anotherFeed.state.stats.hunger, 100)
    assert.equal(anotherFeed.state.revision, 3)
    await assert.rejects(act(first, 'clean', feedId), error => error.status === 409)
    await assert.rejects(act(first, 'heal', newRequest()), error => error.status === 400)
    await assert.rejects(act(second, 'feed', newRequest(), 'another-pair'), error => error.status === 403)
    await assert.rejects(read(`outsider-${unique}`), error => error.status === 403)
    await assert.rejects(act(`outsider-${unique}`, 'feed', newRequest()), error => error.status === 403)
    assert.equal((await pairRef.get()).data().pet_care.revision, 3)

    const sleepId = newRequest()
    const [asleep, alsoAsleep] = await Promise.all([
      act(first, 'rest', sleepId), act(second, 'rest', newRequest())
    ])
    assert.equal(asleep.state.sleeping, true)
    assert.equal(alsoAsleep.state.sleeping, true)
    assert.equal(asleep.state.revision, 4)
    assert.equal(alsoAsleep.state.revision, 4)
    assert.equal((await read(second)).state.sleeping, true)
    assert.equal((await pairRef.get()).data().pet_care.sleeping, true)

    const awake = await act(second, 'wake', newRequest())
    assert.equal(awake.state.revision, 5)
    assert.equal(awake.state.sleeping, false)
    const retrySleep = await act(first, 'rest', sleepId)
    assert.equal(retrySleep.state.revision, 5)
    assert.equal(retrySleep.state.sleeping, false)
    assert.equal((await read(first)).state.sleeping, false)

    const effects = { rabbit: { health: -10, happiness: -5, hunger: -8 } }
    const food = { label: 'Produkt testowy', image: null, priceCoins: 4, effects }
    await assert.rejects(savePetFood(db, foodId, { ...food, effects: { ...effects, fox: { hunger: 12 } } }),
      error => error.status === 400)
    await assert.rejects(savePetFood(db, foodId, { ...food, priceCoins: -1 }), { status: 400 })
    await assert.rejects(savePetFood(db, foodId, { ...food, priceCoins: 1.5 }), { status: 400 })
    const foodRef = db.collection('pet_food').doc(foodId)
    await foodRef.set({ ...food, id: foodId, effects: { fox: { hunger: 12 } } })
    await savePetFood(db, foodId, food)
    assert.equal((await savePetFood(db, foodId, { ...food, priceCoins: undefined })).priceCoins, 4)
    assert.deepEqual((await foodRef.get()).get('effects.fox'), { hunger: 12 })
    // Leave room for all four servings and the later dog meal above the health floor.
    await pairRef.update({ 'pet_care.species': 'fox', 'pet_care.stats.health': 80 })
    const fridge = uid => mutateDuoData(db, uid, { action: 'pet/fridge', id: pair })
    const serve = (uid, requestId) => mutateDuoData(db, uid, { action: 'pet/care', id: pair, kind: 'food', requestId, foodId })
    const take = (uid, requestId = newRequest(), priceCoins = null) =>
      mutateDuoData(db, uid, { action: 'pet/take-food', id: pair, requestId, foodId, priceCoins })
    const buy = (uid, priceCoins, requestId = newRequest(), quantity) =>
      mutateDuoData(db, uid, {
        action: 'pet/buy-food', id: pair, requestId, foodId, priceCoins,
        ...(quantity === undefined ? {} : { quantity })
      })
    const catalog = await fridge(first)
    assert.equal(catalog.species, 'rabbit')
    assert.deepEqual(catalog.items.find(item => item.id === foodId).effects, effects.rabbit)
    assert.equal(catalog.items.find(item => item.id === foodId).priceCoins, 4)
    assert.equal((await read(second)).state.revision, 5)
    await assert.rejects(serve(first, newRequest()), { status: 409 })
    await assert.rejects(take(first), { status: 409 })
    await assert.rejects(take(first, newRequest(), 4), { status: 409 })
    await assert.rejects(buy(first, 1), { status: 409 })
    await assert.rejects(buy(`outsider-${unique}`, 4), { status: 403 })
    for (const quantity of [0, -1, 1.5, 100, '2', null, Number.NaN]) {
      await assert.rejects(buy(first, 4, newRequest(), quantity), { status: 400 })
    }
    await assert.rejects(buy(first, 4, newRequest(), 32), { status: 409, message: 'Za mało monet na ten produkt.' })
    assert.deepEqual((await pairRef.get()).get('pet_wallet'), wallet)
    assert.equal((await pairRef.get()).get('pet_food_stock'), undefined)
    const purchase = newRequest()
    const legacyPurchase = newRequest()
    const [bought, duplicate, peerPurchase] = await Promise.all([
      buy(first, 4, purchase, 3), buy(first, 4, purchase, 3), buy(second, 4, legacyPurchase)
    ])
    const confirmed = {
      pet_inventory_revision: 2, pet_wallet: { coins: 109, diamonds: 8 }, pet_food_stock: { [foodId]: 4 }
    }
    for (const { inventory } of [bought, duplicate, peerPurchase]) {
      const count = inventory.pet_food_stock[foodId]
      assert.equal(inventory.pet_wallet.coins, 125 - count * 4)
      assert.equal(inventory.pet_inventory_revision, count === 4 ? 2 : 1)
    }
    assert.deepEqual((await fridge(first)).inventory, confirmed)
    assert.deepEqual((await read(second)).inventory, confirmed)
    assert.deepEqual((await pairRef.get()).get('pet_wallet'), { coins: 109, diamonds: 8 })
    assert.deepEqual((await pairRef.get()).get('pet_food_stock'), { [foodId]: 4 })
    assert.equal((await read(second)).state.revision, 5)
    await assert.rejects(buy(first, 5, purchase, 3), { status: 409 })
    await assert.rejects(buy(first, 4, purchase, 2), { status: 409 })
    await assert.rejects(buy(first, 4, purchase), { status: 409 })
    await assert.rejects(take(first, purchase), { status: 409 })
    // Older receipts do not store the quantity.
    const legacyReceipt = pairRef.collection('pet_care_requests').doc(`${second}_${legacyPurchase}`)
    const { quantity, ...legacyFields } = (await legacyReceipt.get()).data()
    assert.equal(quantity, 1)
    await legacyReceipt.set(legacyFields)
    assert.deepEqual((await buy(second, 4, legacyPurchase, 1)).inventory, confirmed)
    await assert.rejects(buy(second, 4, legacyPurchase, 2), { status: 409 })
    await savePetFood(db, foodId, { ...food, priceCoins: 200 })
    const withdrawal = newRequest()
    assert.deepEqual((await take(second, withdrawal)).inventory, confirmed)
    await take(second, withdrawal)
    assert.deepEqual((await pairRef.get()).get('pet_wallet'), { coins: 109, diamonds: 8 })
    assert.deepEqual((await pairRef.get()).get('pet_food_stock'), { [foodId]: 4 })
    const portion = newRequest()
    const beforePortion = (await pairRef.get()).get('pet_care')
    const [ate, retried] = await Promise.all([serve(first, portion), serve(first, portion)])
    assert.equal(ate.state.revision, 6)
    assert.equal(retried.state.revision, 6)
    assert.deepEqual(ate.inventory, { ...confirmed, pet_inventory_revision: 3, pet_food_stock: { [foodId]: 3 } })
    assert.deepEqual(retried.inventory, ate.inventory)
    const afterPortion = (await pairRef.get()).get('pet_care')
    assert.equal(afterPortion.stats.health, calculatePetCare(beforePortion, afterPortion.lastCalculatedAt).stats.health - 10)
    assert.equal(afterPortion.stats.hunger, calculatePetCare(beforePortion, afterPortion.lastCalculatedAt).stats.hunger - 8)
    assert.equal((await read(second)).state.revision, 6)
    assert.deepEqual((await pairRef.get()).get('pet_food_stock'), { [foodId]: 3 })
    for (let i = 0; i < 3; i++) await serve(second, newRequest())
    assert.deepEqual((await buy(first, 4, purchase, 3)).inventory,
      { ...confirmed, pet_inventory_revision: 6, pet_food_stock: {} })
    assert.deepEqual((await pairRef.get()).get('pet_food_stock'), {})
    await assert.rejects(take(second, withdrawal), { status: 409 })
    await assert.rejects(buy(second, 200), { status: 409, message: 'Za mało monet na ten produkt.' })
    await savePetFood(db, foodId, { ...food, priceCoins: Number.MAX_SAFE_INTEGER })
    await assert.rejects(buy(first, Number.MAX_SAFE_INTEGER, newRequest(), 2), { status: 409 })
    assert.deepEqual((await pairRef.get()).get('pet_wallet'), { coins: 109, diamonds: 8 })
    assert.deepEqual((await pairRef.get()).get('pet_food_stock'), {})
    assert.equal((await savePetFood(db, foodId, { ...food, priceCoins: 0 })).priceCoins, 0)
    await pairRef.update({ 'pet_wallet.coins': 0 })
    assert.equal((await fridge(first)).items.find(item => item.id === foodId).priceCoins, 0)
    await act(second, 'rest', newRequest())
    await pairRef.update({ pet_food_stock: { [foodId]: Number.MAX_SAFE_INTEGER - 1 } })
    await assert.rejects(buy(first, 0, newRequest(), 2), { status: 409 })
    assert.deepEqual((await pairRef.get()).get('pet_food_stock'), { [foodId]: Number.MAX_SAFE_INTEGER - 1 })
    await pairRef.update({ pet_food_stock: {} })
    await buy(first, 0, newRequest(), 99)
    const freePortion = await pairRef.get()
    assert.deepEqual(freePortion.get('pet_food_stock'), { [foodId]: 99 })
    assert.deepEqual(freePortion.get('pet_wallet'), { coins: 0, diamonds: 8 })
    await assert.rejects(take(first), { status: 409 })
    await assert.rejects(serve(first, newRequest()), error => error.status === 409)

    const updatePet = (uid, settings) => mutateDuoData(db, uid, { action: 'pet/update', id: pair, ...settings })
    const beforeEdit = (await pairRef.get()).get('pet_care')
    await assert.rejects(updatePet(first, { name: 'Inne imię', species: 'fox' }), error => error.status === 400)
    await assert.rejects(updatePet(`outsider-${unique}`, { species: 'rabbit' }), error => error.status === 403)
    assert.equal((await pairRef.get()).get('pet_name'), 'Puszek')
    const edits = await Promise.all([
      updatePet(first, { species: 'rabbit' }),
      updatePet(second, { name: '  Tuptuś  ' })
    ])
    const edited = await pairRef.get()
    assert.equal(edited.get('pet_name'), 'Tuptuś')
    // Both changes must be ordered even if the name response arrives last.
    assert.equal(edits[1].pet_name, 'Tuptuś')
    assert.deepEqual(edited.get('pet_care'), { ...beforeEdit, species: 'rabbit', revision: beforeEdit.revision + 2 })
    assert.equal((await updatePet(second, { name: 'Tuptuś' })).state.revision, beforeEdit.revision + 2)
    assert.equal((await read(second)).state.species, 'rabbit')
    const speciesEffects = { ...effects, cat: { hunger: 18 }, dog: { health: -8 } }
    await savePetFood(db, foodId, { ...food, effects: speciesEffects })
    for (const species of ['dog', 'cat']) {
      await updatePet(first, { species })
      assert.equal((await read(second)).state.species, species)
      const currentFridge = await fridge(second)
      assert.equal(currentFridge.species, species)
      const visibleFood = currentFridge.items.find(item => item.id === foodId)
      assert.deepEqual(visibleFood?.effects, speciesEffects[species])
    }
    await updatePet(first, { name: null })
    assert.equal((await pairRef.get()).get('pet_name'), null)
    await updatePet(first, { species: 'dog' })
    await act(first, 'wake', newRequest())
    const beforeDogFood = (await pairRef.get()).get('pet_care')
    const dogFood = await serve(first, newRequest())
    assert.equal(dogFood.state.stats.health, calculatePetCare(beforeDogFood, dogFood.state.lastCalculatedAt).stats.health - 8)

    const dirty = createPetCareState(Date.now())
    dirty.stats.hygiene = 55
    await pairRef.update({ pet_care: dirty })
    const visible = petDirtSpots(`${pair}:0`).slice(0, 3).map(spot => spot.id)
    const wash = (uid, spots, requestId = newRequest()) =>
      mutateDuoData(db, uid, { action: 'pet/care', id: pair, kind: 'clean', requestId, bath: { cycle: 0, spots } })
    const washId = newRequest()
    const partial = await wash(first, visible.slice(0, 1), washId)
    assert.ok(Math.abs(partial.gained - 15) < .1)
    assert.ok(Math.abs(partial.state.stats.hygiene - 70) < .1)
    assert.deepEqual(partial.state.cleanedDirt, visible.slice(0, 1))
    assert.equal(partial.state.lastCleanAt, undefined)
    const remaining = petDirtSpots(`${pair}:0`, partial.state.cleanedDirt)
      .slice(0, visibleDirtCount(petDirtiness(partial.state.stats.hygiene))).map(spot => spot.id)
    assert.deepEqual(remaining, visible.slice(1))
    assert.equal((await wash(first, visible.slice(0, 1), washId)).state.revision, partial.state.revision)
    assert.equal((await wash(second, visible.slice(0, 1))).gained, 0)
    await assert.rejects(wash(first, remaining, washId), { status: 409 })
    await assert.rejects(wash(first, [visible[1], visible[1]]), { status: 400 })
    const finished = await wash(second, remaining)
    assert.equal(finished.state.stats.hygiene, 100)
    assert.equal(finished.state.cleanedDirt, undefined)
    assert.ok(finished.state.lastCleanAt)
    assert.equal((await wash(first, remaining)).gained, 0)

    await pairRef.update({ 'pet_care.stats.happiness': 70 })
    const tickle = (strokes, requestId = newRequest()) =>
      mutateDuoData(db, first, { action: 'pet/care', id: pair, kind: 'tickle', requestId, strokes })
    const tickleId = newRequest()
    await assert.rejects(tickle(11), { status: 400 })
    const [tickled, replayedTickle] = await Promise.all([tickle(3, tickleId), tickle(3, tickleId)])
    assert.ok(Math.abs(tickled.gained - 0.3) < 1e-8)
    assert.equal(replayedTickle.gained, tickled.gained)
    assert.equal((await read(second)).state.revision, finished.state.revision + 1)
    await assert.rejects(tickle(4, tickleId), { status: 409 })
  } finally {
    await Promise.all([deletePetFood(db, foodId), db.recursiveDelete(pairRef), ...members.map(([ref]) => ref.delete())])
    await deleteApp(app)
  }
})
