const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { initializeApp, deleteApp } = require('firebase-admin/app')
const { getDatabase } = require('firebase-admin/database')
const { initializeApp: initializeClient, deleteApp: deleteClient } = require('firebase/app')
const { getDatabase: clientDatabase, connectDatabaseEmulator, ref, get, set, serverTimestamp } = require('firebase/database')

const local = /^(127\.0\.0\.1|localhost):(\d+)$/
const database = local.exec(process.env.FIREBASE_DATABASE_EMULATOR_HOST || '')
const projectId = process.env.DUONEST_PET_LIVE_TEST_PROJECT || process.env.GCLOUD_PROJECT || 'demo-duonest'

test('live pet items allow takeover inside the pair and lock the portion while serving', {
  skip: !database || !projectId.startsWith('demo-') ? 'Requires a local RTDB demo project' : undefined,
  timeout: 25_000
}, async () => {
  const suffix = randomUUID()
  const pid = 'pet-live-' + suffix
  const namespace = process.env.DUONEST_PET_LIVE_TEST_PROJECT || `${projectId}-default-rtdb`
  const databaseURL = `https://${namespace}.firebaseio.com`
  const admin = initializeApp({ projectId, databaseURL }, suffix)
  const db = getDatabase(admin)
  const clients = []
  const users = []
  const diningRoom = `live/pet/${pid}/dining-room`
  const food = `${diningRoom}/items/food`

  async function account(name, paired = true) {
    // Real Auth creation starts provisionDuoProfile, which can overwrite the
    // synthetic RTDB membership while the authorization assertions run.
    const uid = name + '-' + suffix
    users.push(uid)
    if (paired) await db.ref(`members/${uid}`).set({ profile_id: name, partnership_id: pid })
    const app = initializeClient({ projectId, databaseURL, apiKey: 'demo-pet-live' }, suffix + name)
    clients.push(app)
    const databaseClient = clientDatabase(app)
    connectDatabaseEmulator(databaseClient, database[1], Number(database[2]), { mockUserToken: { sub: uid } })
    return {
      read: path => get(ref(databaseClient, path)),
      write: (path, data) => set(ref(databaseClient, path), data)
    }
  }

  try {
    const [first, second, outsider] = await Promise.all([account('first'), account('second'), account('outsider', false)])
    const frame = (owner, lease, phase, extra = {}) => ({
      owner, lease, phase, item: 'carrot_soup', ts: serverTimestamp(), x: .46, y: .89, ...extra
    })
    const initial = 'a'.repeat(32)
    const previousHolder = 'b'.repeat(32)
    const newHolder = 'c'.repeat(32)
    const denied = /permission.denied/i
    // Either partner can put a waiting portion back. The other partner claims it first.
    const waiting = 'e'.repeat(32)
    const returned = 'f'.repeat(32)
    await first.write(food, frame('first', waiting, 'ready'))
    await first.write(food, frame('first', waiting, 'idle'))
    assert.equal((await second.read(food)).val().phase, 'idle')
    await first.write(food, frame('first', initial, 'ready'))
    await second.write(food, frame('second', returned, 'held'))
    await second.write(food, frame('second', returned, 'idle'))
    assert.equal((await first.read(food)).val().phase, 'idle')
    await first.write(food, frame('first', initial, 'ready'))
    assert.equal((await second.read(food)).val().item, 'carrot_soup')
    await assert.rejects(outsider.read(food), denied)
    await assert.rejects(second.write(food, frame('first', previousHolder, 'held')), denied)
    await assert.rejects(second.write(food, frame('second', previousHolder, 'held', { item: 'meadow_salad' })), denied)
    await first.write(food, frame('first', previousHolder, 'held'))
    await second.write(food, frame('second', newHolder, 'held', { x: .48, y: .54 }))
    await assert.rejects(first.write(food, frame('first', previousHolder, 'serving')), denied)
    await second.write(food, frame('second', newHolder, 'serving'))
    await assert.rejects(first.write(food, frame('first', previousHolder, 'idle')), denied)
    await assert.rejects(first.write(food, frame('first', 'd'.repeat(32), 'held')), denied)
    await second.write(food, frame('second', newHolder, 'served', { action: 'feed' }))
    assert.equal((await first.read(food)).val().phase, 'served')
    await assert.rejects(second.write(`${diningRoom}/gestures/first`, { action: 'pet', ts: serverTimestamp() }), denied)
    await second.write(`${diningRoom}/gestures/second`, { action: 'aim', ts: serverTimestamp(), x: .5, y: 1 })

    const ball = `live/pet/${pid}/game-room/items/ball`
    const shot = { owner: 'first', lease: initial, x: .2, y: .6, ts: serverTimestamp() }
    await first.write(ball, { ...shot, phase: 'held' })
    await first.write(ball, { ...shot, phase: 'flight', rotation: 30 })
    assert.equal((await second.read(ball)).val().phase, 'flight')
    await second.write(ball, { ...shot, owner: 'second', lease: newHolder, phase: 'held' })
    await assert.rejects(first.write(ball, { ...shot, phase: 'flight' }), denied)
    assert.equal((await first.read(ball)).val().owner, 'second')

    const bath = `live/pet/${pid}/bathroom/items/bath`
    await first.write(bath, { ...shot, phase: 'held', item: 'soap' })
    await second.write(bath, { ...shot, owner: 'second', lease: newHolder, phase: 'held', item: 'shower' })
    assert.equal((await first.read(bath)).val().item, 'shower')
    await assert.rejects(outsider.read(bath), denied)
    await db.ref(`revoked_partnerships/${pid}`).set(true)
    await assert.rejects(first.write(`${diningRoom}/gestures/first`, { action: 'pet', ts: serverTimestamp() }), denied)
  } finally {
    await Promise.allSettled(clients.map(deleteClient))
    await db.ref().update(Object.fromEntries([
      [`live/pet/${pid}`, null], [`revoked_partnerships/${pid}`, null], ...users.map(uid => [`members/${uid}`, null])
    ]))
    await deleteApp(admin)
  }
})
