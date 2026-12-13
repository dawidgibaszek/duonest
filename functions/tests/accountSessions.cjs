const assert = require('node:assert/strict')
const { test } = require('node:test')
const { randomUUID } = require('node:crypto')
const { initializeApp, deleteApp } = require('firebase-admin/app')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore } = require('firebase-admin/firestore')
const { initializeApp: initializeClient, deleteApp: deleteClient } = require('firebase/app')
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = require('firebase/auth')
const {
  connectFirestoreEmulator, doc, collection, getDocFromServer, getDocsFromServer, getFirestore: clientFirestore, setDoc
} = require('firebase/firestore')
const { manageAccountSessions } = require('../lib/accountSessions')

const loopback = /^(127\.0\.0\.1|localhost):(\d+)$/
const firestore = loopback.exec(process.env.FIRESTORE_EMULATOR_HOST || '')
const authEmulator = loopback.exec(process.env.FIREBASE_AUTH_EMULATOR_HOST || '')

test('session inventory is account scoped, preserves activity and revokes devices without reviving ended IDs', {
  skip: !firestore || !authEmulator ? 'Requires local Auth and Firestore emulators' : undefined
}, async () => {
  const projectId = process.env.GCLOUD_PROJECT || 'demo-duonest'
  assert.match(projectId, /^demo-/)
  const suffix = randomUUID()
  const app = initializeApp({ projectId }, suffix)
  const auth = getAuth(app)
  const db = getFirestore(app)
  const clients = []
  const accounts = []
  const refs = []

  async function account(name) {
    const email = name + '-' + suffix + '@example.test'
    const password = 'SyntheticSessionTest123!'
    const user = await auth.createUser({ email, password, emailVerified: true })
    accounts.push(user.uid)
    const client = initializeClient({ projectId, apiKey: 'demo-session' }, suffix + '-' + name)
    clients.push(client)
    const clientAuthInstance = clientAuth(client)
    connectAuthEmulator(clientAuthInstance, 'http://' + authEmulator[1] + ':' + authEmulator[2], { disableWarnings: true })
    const credential = await signInWithEmailAndPassword(clientAuthInstance, email, password)
    const token = await credential.user.getIdToken()
    const decoded = await auth.verifyIdToken(token, true)
    const clientDb = clientFirestore(client)
    connectFirestoreEmulator(clientDb, firestore[1], Number(firestore[2]))
    return { key: { uid: user.uid, auth_time: decoded.auth_time }, clientDb }
  }

  const touch = (user, sessionId, name = 'Telefon testowy', kind = 'phone') =>
    manageAccountSessions(db, user, { action: 'touch', sessionId, device: { name, kind } })
  const list = (user, sessionId) => manageAccountSessions(db, user, { action: 'list', sessionId })
  const end = (user, sessionId, targetId) => manageAccountSessions(db, user, { action: 'end', sessionId, targetId })
  const ended = { status: 403, message: 'account_session_ended' }
  const path = (user, id) => `account_sessions/${user.uid}/devices/${id}`

  try {
    const owner = await account('session-owner')
    const outsider = await account('session-outsider')
    const currentId = randomUUID()
    const secondId = randomUUID()
    const outsiderId = randomUUID()
    const currentPath = path(owner.key, currentId)
    const secondPath = path(owner.key, secondId)
    const current = db.doc(currentPath)
    const second = db.doc(secondPath)
    refs.push(current, second, db.doc(path(outsider.key, outsiderId)))
    assert.deepEqual(await touch(owner.key, currentId), { active: true })
    await touch(owner.key, secondId, 'Komputer testowy', 'computer')
    await touch(outsider.key, outsiderId, 'Tablet testowy', 'tablet')

    const initialActive = (await current.get()).get('lastActiveAt')
    await touch(owner.key, currentId)
    assert.equal((await current.get()).get('lastActiveAt'), initialActive)
    await current.update({ lastActiveAt: initialActive - 61_000 })
    await touch(owner.key, currentId)
    assert.ok((await current.get()).get('lastActiveAt') >= initialActive)

    await second.update({ lastActiveAt: initialActive - 30_000 })
    const { sessions } = await list(owner.key, currentId)
    assert.deepEqual(sessions.map(session => session.id), [currentId, secondId])
    assert.equal(sessions[1].kind, 'computer')
    assert.equal(sessions[1].name, 'Komputer testowy')
    assert.deepEqual(Object.keys(sessions[0]).sort(), ['createdAt', 'id', 'kind', 'lastActiveAt', 'name'])
    assert.deepEqual((await list(outsider.key, outsiderId)).sessions.map(session => session.id), [outsiderId])
    await assert.rejects(end(outsider.key, outsiderId, secondId), { status: 404 })
    await assert.rejects(touch(owner.key, '../nieprawidłowy'), { status: 400 })
    await assert.rejects(touch({ ...owner.key, auth_time: owner.key.auth_time + 1 }, currentId), ended)

    const currentInClient = doc(owner.clientDb, currentPath)
    const secondInClient = doc(owner.clientDb, secondPath)
    assert.equal((await getDocFromServer(currentInClient)).get('endedAt'), null)
    await assert.rejects(getDocFromServer(doc(outsider.clientDb, secondPath)), { code: 'permission-denied' })
    await assert.rejects(setDoc(currentInClient, { endedAt: null }), { code: 'permission-denied' })
    await assert.rejects(getDocsFromServer(collection(owner.clientDb, `account_sessions/${owner.key.uid}/devices`)), { code: 'permission-denied' })
    await second.update({ authTime: owner.key.auth_time + 1 })
    await assert.rejects(getDocFromServer(secondInClient), { code: 'permission-denied' })
    await second.update({ authTime: owner.key.auth_time })

    await Promise.allSettled([touch(owner.key, secondId), end(owner.key, currentId, secondId)])
    assert.ok(Number.isFinite((await getDocFromServer(secondInClient)).get('endedAt')))
    await assert.rejects(touch(owner.key, secondId), ended)
    await assert.rejects(list(owner.key, secondId), ended)
    await assert.rejects(end(owner.key, secondId, currentId), ended)
    assert.deepEqual((await list(owner.key, currentId)).sessions.map(session => session.id), [currentId])
    assert.deepEqual(await end(owner.key, currentId, currentId), { ok: true })
    assert.deepEqual(await end(owner.key, currentId, currentId), { ok: true })
    await assert.rejects(touch(owner.key, currentId), ended)
  } finally {
    await Promise.allSettled(refs.map(ref => ref.delete()))
    await Promise.allSettled(accounts.map(uid => auth.deleteUser(uid)))
    await Promise.allSettled(clients.map(client => deleteClient(client)))
    await deleteApp(app)
  }
})
