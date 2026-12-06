const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomBytes, randomUUID } = require('node:crypto')
const { initializeApp, deleteApp } = require('firebase-admin/app')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore, Timestamp } = require('firebase-admin/firestore')
const { initializeApp: initializeClient, deleteApp: deleteClient } = require('firebase/app')
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = require('firebase/auth')
const { connectFirestoreEmulator, doc, getDocFromServer, getFirestore: clientFirestore } = require('firebase/firestore')
const { manageLocationHistory, parseEncryptedTrip, revokeHistoryDevice, uploadLocationHistory } = require('../lib/locationHistory')

function envelope() {
  return {
    version: 2, tripId: randomUUID(),
    owner: { keyId: randomBytes(16).toString('base64url'), nonce: randomBytes(12).toString('base64url'),
      ciphertext: randomBytes(96).toString('base64url') }
  }
}

test('history API accepts only canonical version 2 envelopes and has no clear location fields', () => {
  const body = envelope()
  assert.deepEqual(parseEncryptedTrip(body), { tripId: body.tripId, owner: body.owner })
  for (const invalid of [
    { ...body, version: 1 }, { ...body, points: [] }, { ...body, tripId: '../private' },
    { ...body, owner: { ...body.owner, capturedAt: 123 } },
    { ...body, owner: { ...body.owner, nonce: body.owner.nonce + '=' } },
    { ...body, owner: { ...body.owner, ciphertext: randomBytes(121 * 1024).toString('base64url') } }
  ]) assert.throws(() => parseEncryptedTrip(invalid), { status: 400 })
})

const loopback = /^(127\.0\.0\.1|localhost):(\d+)$/
const firestore = loopback.exec(process.env.FIRESTORE_EMULATOR_HOST || '')
const authEmulator = loopback.exec(process.env.FIREBASE_AUTH_EMULATOR_HOST || '')

test('encrypted history remains owner-only with deduplication, deletion and revocable leases', {
  skip: !firestore || !authEmulator ? 'Requires local Auth and Firestore emulators' : undefined
}, async () => {
  const projectId = process.env.GCLOUD_PROJECT || 'demo-duonest-e2ee-history'
  assert.match(projectId, /^demo-/)
  const name = randomUUID()
  const app = initializeApp({ projectId }, name)
  const auth = getAuth(app)
  const db = getFirestore(app)
  const client = initializeClient({ projectId, apiKey: 'demo-location' }, name + '-rules')
  const config = db.doc('location_security/config')
  const pair = db.doc('partnerships/' + name)
  const refs = [config, pair]
  const accounts = []
  const now = Date.now()
  const previous = { enabled: process.env.DUO_LOCATION_HISTORY_ENABLED, emulator: process.env.FUNCTIONS_EMULATOR }
  process.env.DUO_LOCATION_HISTORY_ENABLED = 'true'
  process.env.FUNCTIONS_EMULATOR = 'true'
  try {
    for (const role of ['owner', 'other']) {
      const email = role + '-' + name + '@example.test'
      const password = 'SyntheticLocationTest123!'
      const { uid } = await auth.createUser({ email, password })
      accounts.push({ uid, email, password })
      const profile = db.doc('profiles/' + role + '-' + name)
      const member = db.doc('members/' + uid)
      refs.push(profile, member, db.doc('location_history_consents/' + uid))
      await Promise.all([
        profile.set({ auth_user_id: uid, partnership_id: pair.id }),
        member.set({ profile_id: profile.id, partnership_id: pair.id })
      ])
    }
    await pair.set({ partner1_id: 'owner-' + name, partner2_id: 'other-' + name })
    const [owner, other] = accounts
    const api = (body, uid = owner.uid) => manageLocationHistory(db, uid, now, body)
    const body = envelope()
    const start = () => api({ action: 'start', ownerKeyId: body.owner.keyId })
    assert.equal((await api({ action: 'status' })).available, false)
    await assert.rejects(start(), { status: 403 })
    await config.set({})
    await assert.rejects(start(), { status: 403 })
    await config.set({ e2eeOnly: true })
    const credential = await start()
    const bearer = `Bearer ${owner.uid}:${credential.token}`
    const upload = (authorization = bearer, value = body) => uploadLocationHistory(db, auth, authorization, value)
    assert.deepEqual(await upload(), { accepted: true })
    assert.deepEqual(await upload(), { accepted: true })
    const consent = db.doc('location_history_consents/' + owner.uid)
    const trip = consent.collection('location_history_trips').doc(body.tripId)
    refs.push(trip)
    assert.equal((await consent.get()).get('uploadCount'), 1)
    assert.deepEqual(Object.keys((await trip.get()).data()).sort(), ['expiresAt', 'owner', 'receivedAt', 'schemaVersion'])
    const detail = { action: 'detail', owner: 'self', tripId: body.tripId }
    const list = { action: 'list', owner: 'self', from: now - 60_000, to: now + 60_000 }
    assert.deepEqual((await api(detail)).trip.owner, body.owner)
    assert.equal((await api(list)).trips.length, 1)
    await assert.rejects(api(detail, other.uid), { status: 404 })
    await assert.rejects(api({ ...detail, owner: 'partner' }, other.uid), { status: 403 })
    await assert.rejects(api({ action: 'privacy', retentionDays: 7, shareHistory: true, shareSpeed: false }), { status: 400 })

    const viewer = clientAuth(client)
    connectAuthEmulator(viewer, 'http://' + authEmulator[1] + ':' + authEmulator[2], { disableWarnings: true })
    await signInWithEmailAndPassword(viewer, owner.email, owner.password)
    const rulesDb = clientFirestore(client)
    connectFirestoreEmulator(rulesDb, firestore[1], Number(firestore[2]))
    await assert.rejects(getDocFromServer(doc(rulesDb, trip.path)), { code: 'permission-denied' })
    await assert.rejects(getDocFromServer(doc(rulesDb, consent.path)), { code: 'permission-denied' })

    await api({ action: 'delete', tripId: body.tripId })
    await upload()
    assert.equal((await trip.get()).get('owner'), undefined)
    await assert.rejects(api(detail), { status: 404 })

    const aged = consent.collection('location_history_trips').doc(randomUUID())
    refs.push(aged)
    const day = 86_400_000
    await aged.set({
      schemaVersion: 2, owner: body.owner,
      receivedAt: now - 8 * day, expiresAt: Timestamp.fromMillis(now + 22 * day)
    })
    const agedDetail = { ...detail, tripId: aged.id }
    assert.equal((await api(agedDetail)).trip.tripId, aged.id)
    const retention = retentionDays => api({ action: 'privacy', retentionDays, shareHistory: false, shareSpeed: false })
    assert.equal((await retention(7)).retentionDays, 7)
    assert.ok((await aged.get()).get('expiresAt').toMillis() <= Date.now())
    await retention(90)
    await assert.rejects(api(agedDetail), { status: 404 })

    const replacement = await start()
    const newBearer = `Bearer ${owner.uid}:${replacement.token}`
    await revokeHistoryDevice(db, bearer)
    assert.equal((await api({ action: 'status' })).recording, true)
    await assert.rejects(upload(), { status: 401 })
    await assert.rejects(upload(newBearer, envelope()), { status: 401 })
    await config.update({ e2eeOnly: false })
    await assert.rejects(upload(newBearer), { status: 403 })
    await config.update({ e2eeOnly: true })
    await auth.updateUser(owner.uid, { disabled: true })
    await assert.rejects(upload(newBearer), { status: 401 })
    await auth.updateUser(owner.uid, { disabled: false })
    await api({ action: 'deleteAll' })
    await assert.rejects(upload(newBearer), { status: 401 })
    const afterDelete = await start()
    const afterDeleteBearer = `Bearer ${owner.uid}:${afterDelete.token}`
    await pair.delete()
    await assert.rejects(upload(afterDeleteBearer), { status: 403 })
    await revokeHistoryDevice(db, afterDeleteBearer)
    assert.equal((await consent.get()).get('tokenHash'), null)
  } finally {
    if (previous.enabled === undefined) delete process.env.DUO_LOCATION_HISTORY_ENABLED
    else process.env.DUO_LOCATION_HISTORY_ENABLED = previous.enabled
    if (previous.emulator === undefined) delete process.env.FUNCTIONS_EMULATOR
    else process.env.FUNCTIONS_EMULATOR = previous.emulator
    await Promise.allSettled(refs.map(ref => ref.delete()))
    await Promise.allSettled(accounts.map(({ uid }) => auth.deleteUser(uid)))
    await Promise.allSettled([deleteClient(client), deleteApp(app)])
  }
})
