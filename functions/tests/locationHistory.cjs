const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHash, randomBytes, randomUUID } = require('node:crypto')
const { initializeApp, deleteApp } = require('firebase-admin/app')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore, Timestamp } = require('firebase-admin/firestore')
const { declaredParams } = require('firebase-functions/params')
const { initializeApp: initializeClient, deleteApp: deleteClient } = require('firebase/app')
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = require('firebase/auth')
const { connectFirestoreEmulator, doc, getDocFromServer, getFirestore: clientFirestore } = require('firebase/firestore')
const { manageLocationHistory, parseLocationTrip, revokeHistoryDevice, uploadLocationHistory } = require('../lib/locationHistory')

const day = 86_400_000

test('history requires an explicit Boolean setting at deploy time', () => {
  const flag = declaredParams.find(param => param.name === 'DUO_LOCATION_HISTORY_ENABLED')?.toSpec()
  assert.equal(flag?.type, 'boolean')
  assert.equal(flag.default, undefined)
})

function uploadBody(now = Date.now()) {
  const tripId = randomUUID()
  const points = [0, 1000, 2000].map((offset, index) => [now - 5000 + offset, 52 + index / 1000, 21, 70, 'walking', 0.9])
  return { version: 3, tripId, payload: { version: 1, tripId, points } }
}

test('history upload validates native point tuples, strict schema and bounded size', () => {
  const now = Date.now()
  const body = uploadBody(now)
  assert.deepEqual(parseLocationTrip(body, now), { tripId: body.tripId, payload: body.payload })
  const { points } = body.payload
  const withPoints = points => ({ ...body, payload: { ...body.payload, points } })
  for (const invalid of [
    { ...body, version: 2 }, { ...body, owner: {} }, { ...body, tripId: '../private' },
    { ...body, payload: { ...body.payload, tripId: randomUUID() } },
    { ...body, payload: { ...body.payload, startedAt: now } },
    withPoints(points.slice(0, 2)), withPoints(Array(1201).fill(points[0])),
    withPoints([points[1], points[0], points[2]]), withPoints([points[0], points[0], points[2]]),
    ...[
      [0, now + 31_000], [0, now - 5000.5], [1, 91], [2, -181], [3, -1], [3, 70.1],
      [4, 'aircraft'], [5, Infinity], [5, -0.5], [5, 1.1], [6, 0]
    ].map(([index, value]) => {
      const badPoint = [...points[0]]
      badPoint[index] = value
      return withPoints([badPoint, ...points.slice(1)])
    })
  ]) assert.throws(() => parseLocationTrip(invalid, now), { status: 400 })
  const long = withPoints(Array.from({ length: 1200 }, (_, index) => [now - 1500 + index, 0, 0, 0, 'unknown', 0]))
  assert.equal(parseLocationTrip(long, now).payload.points.length, 1200)
  const ahead = uploadBody(now + 90_000)
  assert.throws(() => parseLocationTrip(ahead, now, now + day), { status: 503 })
  assert.throws(() => parseLocationTrip(ahead, now, now + 10_000), { status: 400 })
  assert.deepEqual(parseLocationTrip(ahead, now + 90_000, now + day).payload, ahead.payload)
})

const loopback = /^(127\.0\.0\.1|localhost):(\d+)$/
const firestore = loopback.exec(process.env.FIRESTORE_EMULATOR_HOST || '')
const authEmulator = loopback.exec(process.env.FIREBASE_AUTH_EMULATOR_HOST || '')

test('history enforces live consent, retention, private storage and revocable leases across cutover', {
  skip: !firestore || !authEmulator ? 'Requires local Auth and Firestore emulators' : undefined,
  timeout: 60_000
}, async () => {
  const projectId = process.env.GCLOUD_PROJECT || 'demo-duonest-history'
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
  const settings = ['DUO_LOCATION_HISTORY_ENABLED', 'FUNCTIONS_EMULATOR']
  const previous = settings.map(key => process.env[key])
  process.env.DUO_LOCATION_HISTORY_ENABLED = 'true'
  process.env.FUNCTIONS_EMULATOR = 'true'
  try {
    for (const role of ['owner', 'other']) {
      const email = role + '-' + name + '@example.test'
      const password = 'SyntheticLocationTest123!'
      const { uid } = await auth.createUser({ email, password })
      const profile = db.doc('profiles/' + role + '-' + name)
      const member = db.doc('members/' + uid)
      refs.push(profile, member)
      accounts.push({ uid, email, password, profile, member })
      await Promise.all([
        profile.set({ auth_user_id: uid, partnership_id: pair.id }),
        member.set({ profile_id: profile.id, partnership_id: pair.id })
      ])
    }
    const [owner, other] = accounts
    const participants = { partner1_id: owner.profile.id, partner2_id: other.profile.id }
    await pair.set(participants)
    await config.set({ e2eeOnly: true })
    const api = (body, uid = owner.uid) => manageLocationHistory(db, auth, uid, Date.now(), body)
    const start = () => api({ action: 'start' })
    const status = () => api({ action: 'status' })
    const credential = token => 'Bearer ' + owner.uid + ':' + token
    const consent = db.doc('location_history_v3_consents/' + owner.uid)
    const trips = consent.collection('location_history_trips')
    const legacy = db.doc('location_history_consents/' + owner.uid)
    const legacyTrip = legacy.collection('location_history_trips').doc(randomUUID())
    refs.push(consent, legacy, legacyTrip)
    const legacyToken = randomBytes(32).toString('base64url')
    const legacyRecord = { schemaVersion: 2, owner: { ciphertext: 'synthetic' }, receivedAt: now, expiresAt: Timestamp.fromMillis(now + day) }
    const legacyConsent = {
      ownerKeyId: 'legacy', authenticatedAt: now, expiresAt: now + day,
      tokenHash: createHash('sha256').update(legacyToken).digest('hex'),
      partnershipId: pair.id, retentionDays: 90, shareHistory: true
    }
    await Promise.all([legacy.set(legacyConsent), legacyTrip.set(legacyRecord)])
    assert.deepEqual(await status(), {
      available: true, recording: false, hasHistory: false, hasLegacyHistory: true,
      shareHistory: false, shareSpeed: false, retentionDays: 30, expiresAt: 0
    })
    await assert.rejects(api({ action: 'start', ownerKeyId: 'legacy' }), { status: 400 })
    await assert.rejects(api({ action: 'privacy', retentionDays: '7' }), { status: 400 })
    await assert.rejects(api({ action: 'detail', tripId: legacyTrip.id, owner: 'self' }), { status: 400 })
    await assert.rejects(api({ action: 'detail', tripId: legacyTrip.id }), { status: 404 })
    await assert.rejects(uploadLocationHistory(db, auth, credential(legacyToken), uploadBody()), { status: 401 })

    delete process.env.FUNCTIONS_EMULATOR
    await assert.rejects(start(), { status: 403 })
    process.env.FUNCTIONS_EMULATOR = 'true'
    const first = await start()
    const bearer = credential(first.token)
    const body = uploadBody()
    const trip = trips.doc(body.tripId)
    refs.push(trip)
    const upload = (authorization = bearer, value = body) => uploadLocationHistory(db, auth, authorization, value)
    assert.deepEqual(await Promise.all([upload(), upload()]), [{ accepted: true }, { accepted: true }])
    assert.equal((await consent.get()).get('uploadCount'), 1)
    assert.equal((await trip.get()).get('schemaVersion'), 3)
    const detail = { action: 'detail', tripId: body.tripId }
    const partnerDetail = { ...detail, scope: 'partner' }
    const list = { action: 'list', from: now - 60_000, to: now + 60_000 }
    const partnerList = { ...list, scope: 'partner' }
    const readAsPartner = request => api(request, other.uid)
    const publicTrip = (await api(detail)).trip
    assert.deepEqual(publicTrip, { tripId: body.tripId, payload: body.payload, receivedAt: (await trip.get()).get('receivedAt'), shared: false })
    assert.deepEqual((await api(list)).trips, [publicTrip])
    assert.deepEqual((await api({ ...list, from: publicTrip.receivedAt })).trips, [publicTrip])
    assert.deepEqual((await api({ ...list, to: publicTrip.receivedAt })).trips, [])
    const firstPoint = body.payload.points[0][0]
    const lastPoint = body.payload.points.at(-1)[0]
    const captured = (capturedFrom, capturedTo) => api({ ...list, capturedFrom, capturedTo })
    assert.deepEqual((await captured(firstPoint - day, firstPoint)).trips, [])
    assert.deepEqual((await captured(firstPoint - day, firstPoint + 1)).trips, [publicTrip])
    assert.deepEqual((await captured(lastPoint, lastPoint + day)).trips, [publicTrip])
    assert.deepEqual((await captured(lastPoint + 1, lastPoint + day)).trips, [])
    await assert.rejects(api({ ...list, capturedFrom: firstPoint }), { status: 400 })
    await assert.rejects(captured(lastPoint, firstPoint), { status: 400 })
    await assert.rejects(captured('0', lastPoint), { status: 400 })
    assert.deepEqual((await readAsPartner(partnerList)).trips, [])
    await assert.rejects(readAsPartner(partnerDetail), { status: 404 })

    const shareTrip = shared => api({ action: 'shareTrip', tripId: body.tripId, shared })
    const shareHistory = shareHistory => api({ action: 'privacy', shareHistory })
    await shareTrip(true)
    assert.deepEqual((await readAsPartner(partnerList)).trips, [{ ...publicTrip, shared: true }])
    assert.deepEqual((await readAsPartner({ ...partnerDetail, action: 'read' })).trip.payload, body.payload)
    assert.equal((await status()).shareHistory, false)
    await shareTrip(false)
    await assert.rejects(readAsPartner(partnerDetail), { status: 404 })
    await shareHistory(true)
    assert.deepEqual((await readAsPartner(partnerList)).trips, [publicTrip])
    await shareHistory(false)
    assert.deepEqual((await readAsPartner(partnerList)).trips, [])
    await shareTrip(true)
    await shareHistory(false)
    assert.equal((await readAsPartner(partnerDetail)).trip.shared, true)

    const sameTimestamp = (await trip.get()).data()
    const batch = db.batch()
    const pagedTrips = Array.from({ length: 25 }, () => trips.doc(randomUUID()))
    refs.push(...pagedTrips)
    for (const ref of pagedTrips) {
      const payload = { ...body.payload, tripId: ref.id }
      batch.create(ref, { ...sameTimestamp, payloadJson: JSON.stringify(payload) })
    }
    await batch.commit()
    const page = await readAsPartner(partnerList)
    const tail = await readAsPartner({ ...partnerList, cursor: page.nextCursor })
    assert.equal(page.trips.length, 25)
    assert.equal(tail.trips.length, 1)
    assert.equal(tail.nextCursor, null)
    assert.deepEqual([...page.trips, ...tail.trips].map(trip => trip.tripId),
      [trip.id, ...pagedTrips.map(ref => ref.id)].sort().reverse())
    const filteredPage = await readAsPartner({ ...partnerList, capturedFrom: lastPoint + 1, capturedTo: lastPoint + day })
    assert.deepEqual(filteredPage.trips, [])
    assert.equal(filteredPage.nextCursor, page.nextCursor)
    await Promise.all(pagedTrips.map(ref => ref.delete()))

    await owner.profile.update({ partnership_id: null })
    await assert.rejects(readAsPartner(partnerDetail), { status: 403 })
    await owner.profile.update({ partnership_id: pair.id })
    await other.member.update({ partnership_id: null })
    await assert.rejects(readAsPartner(partnerDetail), { status: 403 })
    await assert.rejects(upload(), { status: 403 })
    await assert.rejects(start(), { status: 403 })
    await other.member.update({ partnership_id: pair.id })

    const viewer = clientAuth(client)
    connectAuthEmulator(viewer, 'http://' + authEmulator[1] + ':' + authEmulator[2], { disableWarnings: true })
    await signInWithEmailAndPassword(viewer, owner.email, owner.password)
    const rulesDb = clientFirestore(client)
    connectFirestoreEmulator(rulesDb, firestore[1], Number(firestore[2]))
    for (const ref of [trip, consent, legacyTrip, legacy]) {
      await assert.rejects(getDocFromServer(doc(rulesDb, ref.path)), { code: 'permission-denied' })
    }

    const aged = trips.doc(randomUUID())
    refs.push(aged)
    await aged.set({ ...(await trip.get()).data(), receivedAt: now - 8 * day, expiresAt: Timestamp.fromMillis(now + 22 * day) })
    const agedDetail = { ...detail, tripId: aged.id }
    assert.equal((await api(agedDetail)).trip.tripId, aged.id)
    assert.equal((await api({ action: 'privacy', retentionDays: 7 })).retentionDays, 7)
    assert.ok((await aged.get()).get('expiresAt').toMillis() <= Date.now())
    await api({ action: 'privacy', retentionDays: 90 })
    await assert.rejects(api(agedDetail), { status: 404 })

    await api({ action: 'delete', tripId: body.tripId })
    await upload()
    assert.equal((await trip.get()).get('payloadJson'), undefined)
    await assert.rejects(readAsPartner(partnerDetail), { status: 404 })

    const replacement = await start()
    const newBearer = credential(replacement.token)
    await revokeHistoryDevice(db, bearer)
    await revokeHistoryDevice(db, credential(legacyToken))
    assert.equal((await status()).recording, true)
    assert.deepEqual((await legacy.get()).data(), { ...legacyConsent, expiresAt: 0, tokenHash: null })
    await assert.rejects(upload(), { status: 401 })
    await auth.updateUser(owner.uid, { disabled: true })
    await assert.rejects(upload(newBearer), { status: 401 })
    await auth.updateUser(owner.uid, { disabled: false })

    const erase = uploadBody()
    refs.push(trips.doc(erase.tripId))
    await upload(newBearer, erase)
    await shareHistory(true)
    await auth.updateUser(owner.uid, { disabled: true })
    await assert.rejects(readAsPartner(partnerList), { status: 403 })
    await assert.rejects(readAsPartner({ ...partnerDetail, tripId: erase.tripId }), { status: 403 })
    await auth.updateUser(owner.uid, { disabled: false })
    assert.deepEqual((await legacyTrip.get()).data(), legacyRecord)
    assert.deepEqual((await legacy.get()).data(), { ...legacyConsent, expiresAt: 0, tokenHash: null })
    await api({ action: 'deleteAll' })
    assert.equal((await status()).hasHistory, false)
    assert.equal((await status()).shareHistory, false)
    assert.equal((await status()).hasLegacyHistory, undefined)
    await assert.rejects(upload(newBearer), { status: 401 })
    await assert.rejects(api({ ...detail, tripId: erase.tripId }), { status: 404 })
    assert.ok((await legacy.get()).get('retentionCutoff') > now)
    assert.equal((await legacy.get()).get('tokenHash'), null)
    assert.equal((await legacy.get()).get('ownerKeyId'), undefined)
    const oldTrip = await legacyTrip.get()
    if (oldTrip.exists) assert.ok(oldTrip.get('expiresAt').toMillis() <= Date.now())

    const afterDelete = credential((await start()).token)
    const newest = uploadBody()
    // A fully populated native trip can arrive a day after the phone recorded it.
    newest.payload.points = Array.from({ length: 1_200 }, (_, index) => [
      now - day - (1_199 - index) * 5_000, 52, 21 + index * 0.0007, 8, 'vehicle', 0.9
    ])
    refs.push(trips.doc(newest.tripId))
    await upload(afterDelete, newest)
    await upload(afterDelete, newest)
    assert.deepEqual((await api(list)).trips.map(trip => trip.payload), [newest.payload])
    await assert.rejects(upload(afterDelete, uploadBody(Date.now() + 90_000)), { status: 503 })
    await shareHistory(true)
    process.env.DUO_LOCATION_HISTORY_ENABLED = 'false'
    await assert.rejects(readAsPartner(partnerList), { status: 403 })
    await assert.rejects(upload(afterDelete, newest), { status: 403 })
    assert.equal((await api({ ...detail, tripId: newest.tripId })).trip.tripId, newest.tripId)
    process.env.DUO_LOCATION_HISTORY_ENABLED = 'true'

    const nextPair = db.doc('partnerships/' + randomUUID())
    refs.push(nextPair)
    await Promise.all([pair.delete(), nextPair.set(participants), ...accounts.flatMap(account => [
      account.profile.update({ partnership_id: nextPair.id }), account.member.update({ partnership_id: nextPair.id })
    ])])
    assert.equal((await status()).shareHistory, false)
    assert.deepEqual((await readAsPartner(partnerList)).trips, [])
    await shareHistory(true)
    assert.deepEqual((await readAsPartner(partnerList)).trips, [])
    await assert.rejects(upload(afterDelete, newest), { status: 401 })
    await revokeHistoryDevice(db, afterDelete)
    assert.equal((await consent.get()).get('tokenHash'), null)
    await assert.rejects(upload(afterDelete, newest), { status: 401 })

    // Simulate the server clock moving behind an earlier erasure watermark.
    const watermark = Date.now() + day
    await consent.update({ retentionCutoff: watermark })
    const finalBearer = credential((await start()).token)
    const finalTrip = uploadBody()
    refs.push(trips.doc(finalTrip.tripId))
    await upload(finalBearer, finalTrip)
    const finalDetail = { ...detail, tripId: finalTrip.tripId }
    assert.equal((await api(finalDetail)).trip.receivedAt, watermark)
    await api({ action: 'deleteAll' })
    await assert.rejects(api(finalDetail), { status: 404 })
  } finally {
    for (const [index, key] of settings.entries()) {
      if (previous[index] === undefined) delete process.env[key]
      else process.env[key] = previous[index]
    }
    await Promise.allSettled(refs.map(ref => ref.delete()))
    await Promise.allSettled(accounts.map(({ uid }) => auth.deleteUser(uid)))
    await Promise.allSettled([deleteClient(client), deleteApp(app)])
  }
})
