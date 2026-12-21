const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHash, randomBytes, randomUUID } = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')
const { initializeApp, deleteApp } = require('firebase-admin/app')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore } = require('firebase-admin/firestore')
const { initializeApp: initializeClient, deleteApp: deleteClient } = require('firebase/app')
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = require('firebase/auth')
const { connectFirestoreEmulator, doc, getDocFromServer, getFirestore: clientFirestore } = require('firebase/firestore')
const { claimDuoLocation, locationSession, publishDuoLocation, requestDuoLocation, revokeDuoLocation } = require('../lib/duoLocation')
const { readWidgetLocation } = require('../lib/widgetAccess')

const loopback = /^(127\.0\.0\.1|localhost):(\d+)$/
const firestore = loopback.exec(process.env.FIRESTORE_EMULATOR_HOST || '')
const authEmulator = loopback.exec(process.env.FIREBASE_AUTH_EMULATOR_HOST || '')

test('Firestore map and widget share the same expiry and reject access from outside the pair', {
  skip: !firestore || !authEmulator ? 'Requires local Auth and Firestore emulators' : undefined
}, async () => {
  const projectId = process.env.GCLOUD_PROJECT || 'demo-duonest-location-audit'
  assert.match(projectId, /^demo-/)
  const suffix = randomUUID()
  const app = initializeApp({ projectId }, suffix)
  const auth = getAuth(app)
  const db = getFirestore(app)
  const clients = []
  const refs = []
  const password = 'SyntheticLocationTest123!'
  const pairId = 'location-' + suffix
  const ownId = 'own-' + suffix
  const partnerId = 'partner-' + suffix
  const fixRef = db.doc('partnership_locations/' + pairId + '/location_fixes/' + ownId)

  async function account(name, profileId) {
    const email = name + '-' + suffix + '@example.test'
    const user = await auth.createUser({ email, password, emailVerified: true })
    if (profileId) {
      const membership = db.doc('members/' + user.uid)
      const profile = db.doc('profiles/' + profileId)
      refs.push(membership, profile)
      await db.batch()
        .set(membership, { profile_id: profileId, partnership_id: pairId })
        .set(profile, { auth_user_id: user.uid, partnership_id: pairId, name })
        .commit()
    }
    const client = initializeClient({ projectId, apiKey: 'demo-location' }, suffix + '-' + name)
    clients.push(client)
    const clientAuthInstance = clientAuth(client)
    connectAuthEmulator(clientAuthInstance, 'http://' + authEmulator[1] + ':' + authEmulator[2], { disableWarnings: true })
    await signInWithEmailAndPassword(clientAuthInstance, email, password)
    const clientDb = clientFirestore(client)
    connectFirestoreEmulator(clientDb, firestore[1], Number(firestore[2]))
    return { uid: user.uid, read: () => getDocFromServer(doc(clientDb, fixRef.path)) }
  }

  try {
    const pairRef = db.doc('partnerships/' + pairId)
    refs.push(pairRef, fixRef, db.doc('partnership_locations/' + pairId))
    await pairRef.set({ partner1_id: ownId, partner2_id: partnerId })
    const own = await account('sender', ownId)
    const partner = await account('viewer', partnerId)
    const outsider = await account('outsider')
    const grantRef = db.doc('location_grants/' + own.uid)
    refs.push(grantRef)
    const credential = randomBytes(32).toString('hex')
    const widgetRef = db.doc('widget_read_sessions/' + createHash('sha256').update(credential).digest('hex'))
    refs.push(widgetRef)
    await widgetRef.set({ uid: partner.uid, profileId: partnerId, partnershipId: pairId,
      authenticatedAt: Date.now(), expires_at: new Date(Date.now() + 30 * 60_000) })
    async function readWidget() {
      let payload
      let status = 200
      await readWidgetLocation(db, auth)({ get: () => 'Bearer ' + credential }, {
        set() {}, status(code) { status = code; return this }, json(value) { payload = value; return this }
      })
      assert.equal(status, 200)
      return payload.location
    }

    const now = Date.now()
    const client = { platform: 'android', version: '1.0.5', build: '7' }
    const start = await locationSession(db, own.uid, now, 'start', pairId, client, undefined, { deviceBound: true })
    assert.ok(start.sessionExpiresAt > now && start.sessionExpiresAt <= Date.now() + 3_600_000)
    const point = { latitude: 0, longitude: 0, accuracy: 80, captured_at: Date.now() }
    assert.equal((await publishDuoLocation(db, auth, 'Bearer ' + start.token, point)).outcome, 'saved')
    assert.equal((await partner.read()).get('expires_at').toMillis(), start.sessionExpiresAt)
    assert.equal((await readWidget()).expires_at, start.sessionExpiresAt)
    await assert.rejects(outsider.read(), { code: 'permission-denied' })

    const resumed = await locationSession(db, own.uid, now, 'resume', pairId, client, undefined, { grantId: start.grantId })
    assert.equal(resumed.sessionExpiresAt, start.sessionExpiresAt)
    await grantRef.update({ expires_at: new Date(now - 1) })
    await assert.rejects(partner.read(), { code: 'permission-denied' })
    assert.equal(await readWidget(), null)

    await revokeDuoLocation(db, own.uid, start.grantId, pairId)
    assert.equal((await partner.read()).exists(), false)
    assert.equal(await readWidget(), null)

    const authenticatedAt = Date.now()
    const active = await locationSession(db, own.uid, authenticatedAt, 'start', pairId, client,
      'synthetic-android-device-registration', { sharingMode: 'continuous' })
    assert.equal((await publishDuoLocation(db, auth, 'Bearer ' + active.token, { ...point, captured_at: Date.now() })).outcome, 'saved')
    const statusRef = db.doc(`partnership_locations/${pairId}/location_requests/${ownId}`)
    refs.push(statusRef)
    const sent = []
    const requested = await requestDuoLocation(db, { send: async push => { sent.push(push) } }, partner.uid, pairId)
    assert.equal(requested.status, 'requested')
    const header = `Bearer ${encodeURIComponent(own.uid)}.${active.deviceSecret}`
    const claim = () => claimDuoLocation(db, auth, header, { ...sent[0].data, grantId: active.grantId })
    await auth.updateUser(own.uid, { disabled: true })
    await assert.rejects(claim(), { status: 401 })
    await auth.updateUser(own.uid, { disabled: false })
    const claimed = await claim()
    await delay(Math.max(0, authenticatedAt + 1_000 - Date.now()))
    await auth.revokeRefreshTokens(own.uid)
    await assert.rejects(claim(), { status: 401 })
    await assert.rejects(publishDuoLocation(db, auth, 'Bearer ' + claimed.credential, point), { status: 401 })
  } finally {
    await Promise.allSettled([...refs.map(ref => ref.delete()), ...clients.map(deleteClient)])
    await deleteApp(app)
  }
})
