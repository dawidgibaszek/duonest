const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHash, randomBytes, randomUUID } = require('node:crypto')
const { initializeApp, deleteApp } = require('firebase-admin/app')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore, Timestamp } = require('firebase-admin/firestore')
const { initializeApp: initializeClient, deleteApp: deleteClient } = require('firebase/app')
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = require('firebase/auth')
const { connectFirestoreEmulator, doc, getDocFromServer, getFirestore: clientFirestore } = require('firebase/firestore')
const { manageLocationSharing, parseSharedEnvelope, prepareAutomaticTripShare, stopLocationSharingForPair } = require('../lib/locationSharing')

const key = () => randomBytes(16).toString('base64url')
const envelope = keyId => ({ keyId, nonce: randomBytes(12).toString('base64url'), ciphertext: randomBytes(96).toString('base64url') })

test('shares only canonical envelopes with separate payload limits', () => {
  const valid = envelope(key())
  assert.deepEqual(parseSharedEnvelope(valid, 'fix'), valid)
  for (const invalid of [
    { ...valid, latitude: 22 },
    { ...valid, keyId: 'secret' },
    { ...valid, nonce: valid.nonce + '=' },
    { ...valid, ciphertext: randomBytes(2049).toString('base64url') }
  ]) assert.throws(() => parseSharedEnvelope(invalid, 'fix'), { status: 400 })
  assert.doesNotThrow(() => parseSharedEnvelope({ ...valid, ciphertext: randomBytes(2049).toString('base64url') }, 'trip'))
})

const loopback = /^(127\.0\.0\.1|localhost):(\d+)$/
const firestore = loopback.exec(process.env.FIRESTORE_EMULATOR_HOST || '')
const authEmulator = loopback.exec(process.env.FIREBASE_AUTH_EMULATOR_HOST || '')

test('sharing needs both current partners and consent, revocation wins against pending publishes', {
  skip: !firestore || !authEmulator ? 'Requires local Auth and Firestore emulators' : undefined
}, async () => {
  const projectId = process.env.GCLOUD_PROJECT || 'demo-duonest-location-sharing'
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
  const oldFlag = process.env.DUO_LOCATION_HISTORY_ENABLED
  process.env.DUO_LOCATION_HISTORY_ENABLED = 'true'
  try {
    for (const role of ['owner', 'partner', 'other']) {
      const email = role + '-' + name + '@example.test'
      const password = 'SyntheticLocationTest123!'
      const { uid } = await auth.createUser({ email, password })
      accounts.push({ uid, email, password })
      const profile = db.doc('profiles/' + role + '-' + name)
      const member = db.doc('members/' + uid)
      const partnership_id = role === 'other' ? null : pair.id
      refs.push(profile, member)
      await Promise.all([
        profile.set({ auth_user_id: uid, partnership_id }),
        member.set({ profile_id: profile.id, partnership_id })
      ])
    }
    await pair.set({ partner1_id: 'owner-' + name, partner2_id: 'partner-' + name })
    const [owner, partner, other] = accounts
    const ownerRef = db.doc('location_sharing_grants/' + owner.uid)
    const historyRef = db.doc('location_history_consents/' + owner.uid)
    refs.push(ownerRef, historyRef)
    const call = (uid, body) => manageLocationSharing(db, auth, uid, body)
    const outgoing = body => call(owner.uid, body)
    const incoming = body => call(partner.uid, body)
    const keyId = key()
    const offer = { action: 'offer', keyId, shareFix: true, shareHistory: true }
    const readFix = { action: 'read', kind: 'fix' }
    const fix = { action: 'publish', kind: 'fix', id: randomUUID(), envelope: envelope(keyId) }
    const trip = { action: 'publish', kind: 'trip', id: randomUUID(), envelope: envelope(keyId) }
    const readTrip = { action: 'read', kind: 'trip', id: trip.id }
    const listTrips = { action: 'list', kind: 'trip' }
    const source = historyRef.collection('location_history_trips').doc(trip.id)
    refs.push(source)

    assert.equal((await outgoing({ action: 'status' })).e2eeOnly, false)
    await assert.rejects(outgoing(offer), { status: 403 })
    await config.set({})
    assert.equal((await outgoing({ action: 'status' })).e2eeOnly, true)
    await assert.rejects(outgoing(offer), { status: 403 })
    await config.set({ e2eeOnly: true })
    const offered = await outgoing(offer)
    assert.equal(offered.peerUid, partner.uid)
    assert.equal(offered.outgoing.accepted, false)
    await assert.rejects(outgoing({ ...offer, secret: key() }), { status: 400 })
    await assert.rejects(outgoing(fix), { status: 403 })
    await assert.rejects(incoming({ action: 'requestFix' }), { status: 403 })
    await assert.rejects(incoming({ action: 'accept', keyId: key() }), { status: 403 })
    assert.equal((await incoming({ action: 'accept', keyId })).incoming.accepted, true)
    assert.equal((await outgoing(offer)).outgoing.accepted, true)
    await assert.rejects(call(other.uid, readFix), { status: 403 })
    await assert.rejects(outgoing({ ...fix, position: [1, 2] }), { status: 400 })
    await assert.rejects(outgoing({ ...fix, envelope: { ...fix.envelope, longitude: 50 } }), { status: 400 })
    await assert.rejects(outgoing(trip), { status: 404 })

    const request = await incoming({ action: 'requestFix' })
    assert.ok(request.requestedFixAt > 0)
    assert.equal((await incoming({ action: 'requestFix' })).requestedFixAt, request.requestedFixAt)
    assert.equal((await outgoing({ action: 'status' })).fixRequestedAt, request.requestedFixAt)
    await outgoing(fix)
    assert.equal((await outgoing({ action: 'status' })).fixRequestedAt, undefined)
    assert.deepEqual((await incoming(readFix)).item.envelope, fix.envelope)
    const epoch = ownerRef.collection('location_sharing_epochs').doc(keyId)
    const storedFix = epoch.collection('location_shared_fixes').doc(fix.id)
    const storedTrip = epoch.collection('location_shared_trips').doc(trip.id)
    refs.push(epoch, storedFix, storedTrip,
      epoch.collection('location_sharing_receipts').doc('fix-' + fix.id),
      epoch.collection('location_sharing_receipts').doc('trip-' + trip.id))
    const firstFixReceivedAt = (await storedFix.get()).get('receivedAt')
    await outgoing(fix)
    assert.equal((await storedFix.get()).get('receivedAt'), firstFixReceivedAt)
    await storedFix.update({ visibleUntil: Date.now() - 1 })
    assert.equal((await incoming(readFix)).item, null)
    await storedFix.delete()
    await outgoing(fix)
    assert.equal((await storedFix.get()).exists, false)

    await source.set({ schemaVersion: 2, receivedAt: Date.now(), expiresAt: Timestamp.fromMillis(Date.now() + 60_000) })
    await outgoing(trip)
    assert.deepEqual((await incoming(readTrip)).item.envelope, trip.envelope)
    assert.equal((await incoming(listTrips)).items[0].id, trip.id)
    const authClient = clientAuth(client)
    connectAuthEmulator(authClient, 'http://' + authEmulator[1] + ':' + authEmulator[2], { disableWarnings: true })
    await signInWithEmailAndPassword(authClient, partner.email, partner.password)
    const rulesDb = clientFirestore(client)
    connectFirestoreEmulator(rulesDb, firestore[1], Number(firestore[2]))
    await assert.rejects(getDocFromServer(doc(rulesDb, ownerRef.path)), { code: 'permission-denied' })
    await assert.rejects(getDocFromServer(doc(rulesDb, storedTrip.path)), { code: 'permission-denied' })

    await source.update({ expiresAt: Timestamp.fromMillis(Date.now() - 1) })
    assert.equal((await incoming(readTrip)).item, null)
    assert.deepEqual((await incoming(listTrips)).items, [])
    await outgoing({ action: 'unpublish', kind: 'trip', id: trip.id })
    assert.equal((await storedTrip.get()).exists, false)

    const raced = { ...fix, id: randomUUID() }
    refs.push(epoch.collection('location_shared_fixes').doc(raced.id),
      epoch.collection('location_sharing_receipts').doc('fix-' + raced.id))
    const [, revoked] = await Promise.allSettled([outgoing(raced), incoming({ action: 'revoke', direction: 'incoming', keyId })])
    assert.equal(revoked.status, 'fulfilled')
    assert.equal((await ownerRef.get()).exists, false)
    assert.equal((await incoming(readFix)).item, null)
    await assert.rejects(outgoing(fix), { status: 403 })
    await assert.rejects(outgoing(offer), { status: 409 })

    const nextKey = key()
    const nextEpoch = ownerRef.collection('location_sharing_epochs').doc(nextKey)
    refs.push(nextEpoch)
    await outgoing({ ...offer, keyId: nextKey, shareFix: false })
    await incoming({ action: 'accept', keyId: nextKey })
    await assert.rejects(incoming({ action: 'requestFix' }), { status: 403 })
    await outgoing({ action: 'revoke', keyId })
    const manual = (await outgoing({ action: 'status' })).outgoing
    assert.equal(manual.keyId, nextKey)
    assert.equal(manual.autoHistory, false)
    const autoId = randomUUID()
    const autoSource = historyRef.collection('location_history_trips').doc(autoId)
    const autoKey = key()
    const autoEpoch = ownerRef.collection('location_sharing_epochs').doc(autoKey)
    refs.push(autoSource, autoEpoch, autoEpoch.collection('location_shared_trips').doc(autoId),
      autoEpoch.collection('location_sharing_receipts').doc('trip-' + autoId))
    const autoUpload = envelopeId => db.runTransaction(async tx => {
      const now = Date.now()
      const expiry = now + 60_000
      const stage = await prepareAutomaticTripShare(db, tx, owner.uid, pair.id, autoId, envelope(envelopeId), expiry, now)
      if (!stage) return false
      tx.create(autoSource, { schemaVersion: 2, receivedAt: now, expiresAt: Timestamp.fromMillis(expiry) })
      stage()
      return true
    })
    assert.equal(await autoUpload(nextKey), false)
    await assert.rejects(outgoing({ ...offer, keyId: autoKey, shareHistory: false, autoHistory: true }), { status: 400 })
    assert.equal((await outgoing({ ...offer, keyId: autoKey, autoHistory: true })).outgoing.autoHistory, true)
    assert.equal(await autoUpload(autoKey), false)
    await incoming({ action: 'accept', keyId: autoKey })
    assert.equal(await autoUpload(autoKey), true)
    assert.equal(await autoUpload(autoKey), false)
    assert.equal((await incoming({ ...readTrip, id: autoId })).item.id, autoId)
    const backup = ownerRef.collection('recovery').doc('backup')
    refs.push(backup)
    const backupId = randomUUID()
    const requestId = randomUUID()
    const secret = randomBytes(32).toString('base64url')
    const proof = createHash('sha256').update(secret).digest('base64url')
    const setup = { action: 'recoverySetup', id: backupId, envelope: envelope(autoKey) }
    const collect = { action: 'recoveryCollect', id: requestId, secret }
    const approve = { action: 'recoveryApprove', id: requestId, backupId, envelope: envelope(key()) }
    await outgoing(setup)
    await outgoing(setup)
    await assert.rejects(outgoing({ ...setup, id: randomUUID() }), { status: 409 })
    assert.equal((await outgoing({ action: 'recoveryStatus' })).configured, true)
    assert.equal((await incoming({ action: 'recoveryStatus' })).incoming, null)
    await outgoing({ action: 'recoveryRequest', id: requestId, proof })
    assert.equal((await incoming({ action: 'status' })).recoveryPending, true)
    assert.equal((await outgoing(collect)).envelope, null)
    assert.deepEqual((await incoming({ action: 'recoveryStatus' })).incoming?.envelope, setup.envelope)
    await assert.rejects(outgoing(approve), { status: 403 })
    await assert.rejects(call(other.uid, approve), { status: 403 })
    await assert.rejects(incoming({ ...approve, id: randomUUID() }), { status: 403 })
    await assert.rejects(getDocFromServer(doc(rulesDb, backup.path)), { code: 'permission-denied' })
    await incoming(approve)
    assert.equal((await incoming({ action: 'status' })).recoveryPending, false)
    await assert.rejects(outgoing({ ...collect, secret: randomBytes(32).toString('base64url') }), { status: 403 })
    assert.deepEqual((await outgoing(collect)).envelope, approve.envelope)
    await outgoing({ ...collect, action: 'recoveryFinish' })
    await assert.rejects(outgoing(collect), { status: 403 })
    await outgoing({ action: 'recoveryRequest', id: requestId, proof })
    await backup.update({ 'request.expiresAt': Date.now() - 1 })
    await assert.rejects(outgoing(collect), { status: 403 })
    await auth.updateUser(owner.uid, { disabled: true })
    assert.equal((await incoming({ action: 'status' })).incoming, null)
    await auth.updateUser(owner.uid, { disabled: false })
    await db.runTransaction(async tx => {
      stopLocationSharingForPair(db, tx, owner.uid)
      tx.delete(pair)
    })
    assert.equal((await ownerRef.get()).exists, false)
    assert.equal((await backup.get()).exists, false)
    assert.equal(await autoUpload(autoKey), false)
    await assert.rejects(incoming(listTrips), { status: 403 })
  } finally {
    if (oldFlag === undefined) delete process.env.DUO_LOCATION_HISTORY_ENABLED
    else process.env.DUO_LOCATION_HISTORY_ENABLED = oldFlag
    await Promise.allSettled(refs.map(ref => ref.delete()))
    await Promise.allSettled(accounts.map(({ uid }) => auth.deleteUser(uid)))
    await Promise.allSettled([deleteClient(client), deleteApp(app)])
  }
})
