const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { initializeApp, deleteApp } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')
const { initializeApp: initializeClient, deleteApp: deleteClient } = require('firebase/app')
const { connectFirestoreEmulator, doc, getFirestore: clientFirestore, setDoc, updateDoc } = require('firebase/firestore')
const { mutateDuoData } = require('../lib/duoMutations')

const emulator = /^(127\.0\.0\.1|localhost):(\d+)$/.exec(process.env.FIRESTORE_EMULATOR_HOST || '')
const projectId = process.env.GCLOUD_PROJECT?.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-duonest-text-limits'

test('Firestore enforces text and task reward limits and preserves legacy awards', {
  skip: !emulator && 'Requires a local Firestore emulator with DuoNest rules'
}, async () => {
  const uid = randomUUID()
  const partner = randomUUID()
  const partnershipId = randomUUID()
  const admin = initializeApp({ projectId }, uid)
  const client = initializeClient({ projectId }, uid)
  const db = getFirestore(admin)
  const firestore = clientFirestore(client)
  connectFirestoreEmulator(firestore, emulator[1], Number(emulator[2]), { mockUserToken: { sub: uid } })
  const profile = { auth_user_id: uid, partnership_id: partnershipId, love_note: 'x'.repeat(201) }
  const at = new Date().toISOString()
  const text = length => 'x'.repeat(length)
  const denied = { code: 'permission-denied' }
  const ingredient = { name: text(100), measure: text(80), amount: text(30), unit: text(30), is_in_shopping_list: false }
  const cases = [
    ['shopping_items', { title: 'Produkt', quantity: text(30), is_completed: false }, { quantity: text(31) }],
    ['tasks', { title: 'Zadanie', description: text(500), created_by: uid, points: 50, is_completed: false }, { description: text(501) }],
    ['milestones', { title: text(100), created_by: uid, target_points: 10, is_completed: false }, { title: text(101) }],
    ['wishlist_items', { title: text(120), created_by: uid, is_visible_to_partner: true }, { title: text(121) }],
    ['events', { title: 'Plan', start_time: at, location: text(100) }, { location: text(101) }],
    ['mood_logs', { mood: 'happy', note: text(120) }, { note: text(121) }],
    ['partnership_doodles', { strokes: [], author_name: text(60) }, { author_name: text(61) }],
    ['nudges', { nudge_type: 'hug', sender_id: uid, receiver_id: partner, message: text(200) }, { message: text(201) }],
    ['meals', { title: 'Zupa', instructions: text(3000), ingredients: [] }, { ingredients: [ingredient] }],
    ['movies', {
      title: text(160), original_title: text(160), added_by: uid, genres: Array(12).fill(text(40)), reviews: {},
      tmdb_id: 123, media_type: 'movie', poster_path: text(2048), backdrop_path: text(2048),
      release_year: '2026', overview: text(2000), vote_average: 8, status: 'planned',
      target_date: null, watched_at: null, last_watched_season: null, last_watched_episode: null,
      created_at: at, updated_at: at, year: 2026, genre: text(40), poster_url: text(2048),
      description: text(2000), runtime_minutes: 95, streaming_platform: null
    }, { title: text(161) }]
  ]
  try {
    await Promise.all([
      db.doc(`community_terms/${uid}`).set({ version: 1 }),
      db.doc(`profiles/${uid}`).set(profile),
      db.doc(`members/${uid}`).set({ profile_id: uid, partnership_id: partnershipId }),
      db.doc(`partnerships/${partnershipId}`).set({ partner1_id: uid, partner2_id: partner })
    ])
    for (const [collection, data, overLimit] of cases) {
      const id = randomUUID()
      const ref = doc(firestore, collection, id)
      const record = { id, partnership_id: partnershipId, ...data }
      const author = { shopping_items: 'added_by', events: 'created_by', meals: 'created_by',
        mood_logs: 'user_id', partnership_doodles: 'author_id' }[collection]
      if (author) {
        await assert.rejects(setDoc(ref, { ...record, [author]: partner }), denied)
        record[author] = uid
      }
      await assert.rejects(setDoc(ref, { ...record, ...overLimit }), denied)
      await setDoc(ref, record)
      if (author) await assert.rejects(updateDoc(ref, { [author]: partner }), denied)
      if (collection !== 'nudges') {
        await assert.rejects(updateDoc(ref, overLimit), denied)
        await assert.rejects(updateDoc(ref, { unexpected_text: text(200) }), denied)
      }
      if (collection === 'movies') {
        await assert.rejects(updateDoc(ref, { genres: [text(41)] }), denied)
        const review = { user_id: uid, rating: 8, comment: text(2000) }
        await updateDoc(ref, `reviews.${uid}`, review)
        await assert.rejects(updateDoc(ref, `reviews.${uid}`, { ...review, comment: text(2001) }), denied)
      }
    }
    const profileRef = doc(firestore, 'profiles', uid)
    await updateDoc(profileRef, { name: text(60) })
    await assert.rejects(updateDoc(profileRef, { name: text(61) }), denied)
    await assert.rejects(updateDoc(profileRef, { love_note: text(202) }), denied)
    const nest = doc(firestore, 'partnerships', partnershipId)
    await updateDoc(nest, { nest_name: text(60) })
    await assert.rejects(updateDoc(nest, { nest_name: text(61) }), denied)
    await assert.rejects(updateDoc(nest, { pet_wallet: { coins: 100, diamonds: 10 } }), denied)
    await assert.rejects(updateDoc(nest, { pet_food_stock: { food_test: 1 } }), denied)

    const taskId = randomUUID()
    const savings = { action: 'savings/create', id: randomUUID(), title: 'Cel', target_amount: 100, initial_deposit: 10 }
    await assert.rejects(mutateDuoData(db, uid, { ...savings, partnership_id: 'old-pair' }), { status: 403 })
    assert.equal((await db.doc(`savings_goals/${savings.id}`).get()).exists, false)
    const created = await mutateDuoData(db, uid, { ...savings, partnership_id: partnershipId })
    assert.equal(created.goal.current_amount, 10)
    assert.equal(created.contribution.partnership_id, partnershipId)
    const taskRef = doc(firestore, 'tasks', taskId)
    const task = { id: taskId, partnership_id: partnershipId, created_by: uid, title: 'Zadanie', is_completed: false }
    await assert.rejects(setDoc(taskRef, { ...task, points: 51 }), denied)
    await assert.rejects(setDoc(taskRef, { ...task, points: 50, reminder_at: at }), denied)
    await assert.rejects(setDoc(taskRef, { ...task, points: 50, deadline_at: at }), denied)
    await setDoc(taskRef, { ...task, points: 50 })
    await assert.rejects(updateDoc(taskRef, { reminder_sent_for: at }), denied)
    await assert.rejects(updateDoc(taskRef, { points: 51 }), denied)

    const setCompleted = (id, completed) => mutateDuoData(db, uid, { action: 'tasks/complete', id, completed })
    assert.equal((await setCompleted(taskId, true)).task.points_awarded, 50)

    const legacyId = randomUUID()
    await db.doc(`tasks/${legacyId}`).set({
      ...task, id: legacyId, points: 100, points_awarded: 100, is_completed: true, completed_by: uid
    })
    await db.doc(`profiles/${uid}`).update({ points: 150 })
    await updateDoc(doc(firestore, 'tasks', legacyId), { title: 'Zadanie starszej wersji' })
    assert.equal((await setCompleted(legacyId, false)).points, 50)
    const completedAgain = await setCompleted(legacyId, true)
    assert.equal(completedAgain.task.points_awarded, 50)
    assert.equal(completedAgain.points, 100)

    const recipe = { partnership_id: partnershipId, title: 'Zupa', source: 'import', ingredients: Array(50).fill(ingredient) }
    const recipeId = randomUUID()
    const saveRecipe = meal => mutateDuoData(db, uid, { action: 'meals/save', id: recipeId, meal })
    const saved = await saveRecipe(recipe)
    assert.equal(saved.ingredients.length, 50)
    await assert.rejects(saveRecipe({ ...recipe, instructions: text(3001) }), { status: 400 })
    await assert.rejects(saveRecipe({ ...recipe, ingredients: Array(51).fill(ingredient) }), { status: 400 })
    await assert.rejects(saveRecipe({ ...recipe, ingredients: [{ ...ingredient, measure: text(81) }] }), { status: 400 })
    await assert.rejects(saveRecipe({ ...recipe, partnership_id: 'another-partnership' }), { status: 403 })
    await updateDoc(doc(firestore, 'meals', recipeId), { is_completed: true })
  } finally {
    await Promise.all([deleteClient(client), deleteApp(admin)])
  }
})
