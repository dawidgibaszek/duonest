const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { initializeApp, deleteApp } = require('firebase-admin/app')
const { getAuth } = require('firebase-admin/auth')
const { getDatabase } = require('firebase-admin/database')
const { initializeApp: initializeClient, deleteApp: deleteClient } = require('firebase/app')
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = require('firebase/auth')
const { getDatabase: clientDatabase, connectDatabaseEmulator, ref, get, set, serverTimestamp } = require('firebase/database')

const local = /^(127\.0\.0\.1|localhost):(\d+)$/
const database = local.exec(process.env.FIREBASE_DATABASE_EMULATOR_HOST || '')
const authEmulator = local.exec(process.env.FIREBASE_AUTH_EMULATOR_HOST || '')
const projectId = process.env.DUONEST_PET_LIVE_TEST_PROJECT || 'demo-duonest'

test('live pet items allow takeover inside the pair and lock the portion while serving', {
  skip: !database || !authEmulator || !projectId.startsWith('demo-') ? 'Requires a local RTDB and Auth demo project' : undefined,
  timeout: 25_000
}, async () => {
  const suffix = randomUUID()
  const pid = 'pet-live-' + suffix
  const databaseURL = `https://${projectId}.firebaseio.com`
  const admin = initializeApp({ projectId, databaseURL }, suffix)
  const auth = getAuth(admin)
  const db = getDatabase(admin)
  const clients = []
  const users = []
  const diningRoom = `live/pet/${pid}/dining-room`
  const food = `${diningRoom}/items/food`
  const password = 'SyntheticPetLivePass!12'

  async function account(name, paired = true) {
    const email = `${name}-${suffix}@example.test`
    const { uid } = await auth.createUser({ email, password })
    users.push(uid)
    if (paired) await db.ref(`members/${uid}`).set({ profile_id: name, partnership_id: pid })
    const app = initializeClient({ projectId, databaseURL, apiKey: 'demo-pet-live' }, suffix + name)
    clients.push(app)
    const client = clientAuth(app)
    connectAuthEmulator(client, `http://${authEmulator[1]}:${authEmulator[2]}`, { disableWarnings: true })
    const databaseClient = clientDatabase(app)
    connectDatabaseEmulator(databaseClient, database[1], Number(database[2]))
    await signInWithEmailAndPassword(client, email, password)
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
    await first.write(food, frame('first', initial, 'ready'))
    assert.equal((await second.read(food)).val().item, 'carrot_soup')
    await assert.rejects(outsider.read(food), denied)
    await assert.rejects(second.write(food, frame('first', previousHolder, 'held')), denied)
    await assert.rejects(second.write(food, frame('second', previousHolder, 'held', { item: 'meadow_salad' })), denied)
    await first.write(food, frame('first', previousHolder, 'held'))
    await second.write(food, frame('second', newHolder, 'held', { x: .48, y: .54 }))
    await assert.rejects(first.write(food, frame('first', previousHolder, 'serving')), denied)
    await second.write(food, frame('second', newHolder, 'serving'))
    await assert.rejects(first.write(food, frame('first', 'd'.repeat(32), 'held')), denied)
    await second.write(food, frame('second', newHolder, 'served', { action: 'feed' }))
    assert.equal((await first.read(food)).val().phase, 'served')
    await assert.rejects(second.write(`${diningRoom}/gestures/first`, { action: 'pet', ts: serverTimestamp() }), denied)
    await second.write(`${diningRoom}/gestures/second`, { action: 'aim', ts: serverTimestamp(), x: .5, y: 1 })
    await db.ref(`revoked_partnerships/${pid}`).set(true)
    await assert.rejects(first.write(`${diningRoom}/gestures/first`, { action: 'pet', ts: serverTimestamp() }), denied)
  } finally {
    await Promise.allSettled(clients.map(deleteClient))
    await db.ref().update(Object.fromEntries([
      [`live/pet/${pid}`, null], [`revoked_partnerships/${pid}`, null], ...users.map(uid => [`members/${uid}`, null])
    ]))
    await Promise.allSettled(users.map(uid => auth.deleteUser(uid)))
    await deleteApp(admin)
  }
})
