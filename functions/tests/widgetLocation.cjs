const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readWidgetLocation, removeWidgetAccess, scheduleWidgetLocationRequests, updateWidgetAccess } = require('../lib/widgetAccess')

const credential = 'a'.repeat(64)
const activeVersion = 'v3-' + 'a'.repeat(32)
function fixture(onRead) {
  const sessionExpiresAt = Date.now() + 60_000
  const future = { toMillis: () => sessionExpiresAt }
  const locationSession = { sessionVersion: activeVersion, sessionExpiresAt, expires_at: future }
  const session = { uid: 'me', profileId: 'mine', partnershipId: 'nest', authenticatedAt: Date.now(), expiresAt: Date.now() + 60_000 }
  const records = {
    members: { me: { profile_id: 'mine', partnership_id: 'nest' }, them: { profile_id: 'partner', partnership_id: 'nest' } },
    profiles: { mine: { auth_user_id: 'me', partnership_id: 'nest' }, partner: { auth_user_id: 'them', partnership_id: 'nest', name: 'Alex' } },
    partnerships: { partner1_id: 'mine', partner2_id: 'partner' },
    location_grants: { pid: 'nest', profileId: 'partner', ...locationSession },
    location_fixes: {
      latitude: 52, longitude: 21, accuracy: 15, captured_at: Date.now(), address: { city: 'Warszawa' }, ...locationSession
    }
  }
  const snap = (data) => ({ readTime: { seconds: 123, nanoseconds: 456000 }, exists: !!data, data: () => data, get: key => data?.[key] })
  const collection = (name) => ({ doc: (id) => {
    return {
      collection,
      get: async () => {
        onRead?.(name, records)
        const data = name === 'widget_read_sessions' ? session :
          ['profiles', 'members'].includes(name) ? records[name][id] :
          name === 'location_grants' && id === 'me' ? records.own_grant :
          name === 'location_fixes' && id === 'mine' ? records.own_fix : records[name]
        return snap(data)
      }
    }
  } })
  const db = { collection, runTransaction: async fn => fn({ get: ref => ref.get(), getAll: (...refs) => Promise.all(refs.map(ref => ref.get())) }) }
  const auth = { getUser: async () => ({ disabled: false }) }
  async function request(token = credential) {
    let status = 200, body
    const res = { set: () => {}, status: code => { status = code; return res }, json: data => { body = data; return res } }
    await readWidgetLocation(db, auth)({ get: () => token ? `Bearer ${token}` : '' }, res)
    return { status, body }
  }
  return { session, records, auth, request }
}

test('returns only the paired partner location and public fields', async () => {
  const f = fixture()
  const result = await f.request()
  assert.equal(result.status, 200)
  assert.equal(result.body.readAt, 123000456)
  assert.equal(result.body.partnerName, 'Alex')
  assert.equal(result.body.location.latitude, 52)
  assert.ok(result.body.location.expires_at > Date.now())
  assert.deepEqual(Object.keys(result.body.location).sort(), ['accuracy', 'address', 'captured_at', 'expires_at', 'latitude', 'longitude'])
})
test('requires widget credential', async () => {
  assert.equal((await fixture().request(null)).status, 401)
  assert.equal((await fixture().request('bad')).status, 401)
})

test('ignores the encrypted-mode gate while hiding fixes issued under old consent', async () => {
  const f = fixture(name => assert.notEqual(name, 'location_security'))
  f.records.location_security = { e2eeOnly: true }
  assert.equal((await f.request()).body.location.latitude, 52)
  f.records.location_grants.sessionVersion = f.records.location_fixes.sessionVersion = 'a'.repeat(32)
  const result = await f.request()
  assert.equal(result.status, 200)
  assert.equal(result.body.location, null)
  assert.equal(result.body.sharing, false)
})
test('rejects expired session and changed membership', async () => {
  const f = fixture()
  f.session.expiresAt = 0
  assert.equal((await f.request()).status, 401)
  f.session.expiresAt = Date.now() + 60_000
  f.records.members.me.partnership_id = 'other'
  assert.equal((await f.request()).status, 403)
})
test('hides expired position, expired sharing and revoked sharing', async () => {
  for (const key of ['expires_at', 'grantExpired', 'grantRemoved']) {
    const f = fixture()
    if (key === 'expires_at') f.records.location_fixes.expires_at = { toMillis: () => 0 }
    if (key === 'grantExpired') f.records.location_grants.expires_at = { toMillis: () => 0 }
    if (key === 'grantRemoved') f.records.location_grants = undefined
    assert.equal((await f.request()).body.location, null)
  }
})

test('caps the widget cache at consent expiry and hides legacy or replaced fixes', async () => {
  const f = fixture()
  const grant = f.records.location_grants
  const fix = f.records.location_fixes
  const end = grant.sessionExpiresAt
  grant.expires_at = fix.expires_at = { toMillis: () => end + 60_000 }
  assert.equal((await f.request()).body.location.expires_at, end)

  delete grant.sessionExpiresAt
  assert.equal((await f.request()).body.location, null)
  grant.sessionExpiresAt = 0
  fix.sessionExpiresAt = 0
  assert.equal((await f.request()).body.location, null)
  grant.sessionExpiresAt = end
  assert.equal((await f.request()).body.location, null)
  fix.sessionExpiresAt = end
  grant.sessionVersion = 'replacement'
  assert.equal((await f.request()).body.location, null)
})

test('rejects disabled user and foreign partner profile', async () => {
  const f = fixture()
  f.auth.getUser = async () => ({ disabled: true })
  assert.equal((await f.request()).status, 401)
  f.auth.getUser = async () => ({ disabled: false })
  f.records.members.them.partnership_id = 'other'
  assert.equal((await f.request()).body.location, null)
  f.records.members.them.partnership_id = 'nest'
  f.records.profiles.partner.partnership_id = 'other'
  assert.equal((await f.request()).body.location, null)
})

test('distinguishes a deleted widget account from an Auth service failure', async () => {
  const f = fixture()
  f.auth.getUser = async () => {
    throw Object.assign(new Error('Missing account'), { code: 'auth/user-not-found' })
  }
  assert.equal((await f.request()).status, 401)
  f.auth.getUser = async () => {
    throw new Error('Auth unavailable')
  }
  assert.equal((await f.request()).status, 503)
})

test('exposes distance only between fresh authorized positions and expires it before the location cache', async () => {
  const f = fixture()
  f.records.own_grant = { ...f.records.location_grants, profileId: 'mine' }
  f.records.own_fix = { ...f.records.location_fixes, latitude: 52.01 }
  const result = (await f.request()).body
  assert.ok(result.distanceMeters > 1100 && result.distanceMeters < 1130)
  assert.ok(result.distanceExpiresAt > Date.now() && result.distanceExpiresAt <= result.location.expires_at)
  assert.equal(result.location.captured_at, f.records.location_fixes.captured_at)
  f.records.own_fix.captured_at -= 16 * 60_000
  assert.equal((await f.request()).body.distanceMeters, undefined)
  f.records.own_fix.captured_at = Date.now()
  f.records.own_grant.sessionVersion = 'replaced'
  assert.equal((await f.request()).body.distanceMeters, undefined)
})

test('shows a real request timeout and limits the widget cache despite continuous consent', async () => {
  const f = fixture()
  const time = Date.now()
  const end = 253402300799000
  for (const data of [f.records.location_fixes, f.records.location_grants]) {
    data.sessionExpiresAt = end
    data.expires_at = { toMillis: () => end }
  }
  f.records.location_requests = { requestId: 'request', status: 'pending', sessionVersion: activeVersion, expiresAt: time - 1000 }
  const result = (await f.request()).body
  assert.equal(result.request.status, 'timeout')
  assert.equal(result.location.captured_at, f.records.location_fixes.captured_at)
  assert.ok(result.location.expires_at >= time + 3_590_000)
  assert.ok(result.location.expires_at <= Date.now() + 3_600_000)
  f.records.location_grants = undefined
  assert.equal((await f.request()).body.request, undefined)
})

test('installed widget and scheduler deduplicate attempts and removal stops future work', {
  skip: !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') && 'Requires Firestore emulator'
}, async () => {
  const { randomUUID, createHash } = require('node:crypto')
  const { initializeApp, deleteApp } = require('firebase-admin/app')
  const { getFirestore } = require('firebase-admin/firestore')
  const { claimDuoLocation, locationSession } = require('../lib/duoLocation')
  const id = randomUUID()
  const projectId = 'demo-duonest-location-audit'
  const app = initializeApp({ projectId }, id)
  const db = getFirestore(app)
  const pid = 'widget-' + id
  const own = 'mine-' + id
  const other = 'theirs-' + id
  const uid = 'viewer-' + id
  const owner = 'owner-' + id
  const token = createHash('sha256').update(id).digest('hex')
  const widgetRef = db.doc('widget_read_sessions/' + createHash('sha256').update(token).digest('hex'))
  const statusRef = db.doc(`partnership_locations/${pid}/location_requests/${other}`)
  const grant = db.doc('location_grants/' + owner)
  const fixtures = new Map([
    [db.doc('partnerships/' + pid), { partner1_id: own, partner2_id: other }],
    [db.doc('profiles/' + own), { auth_user_id: uid, partnership_id: pid }],
    [db.doc('profiles/' + other), { auth_user_id: owner, partnership_id: pid }],
    [db.doc('members/' + uid), { profile_id: own, partnership_id: pid }],
    [db.doc('members/' + owner), { profile_id: other, partnership_id: pid }],
    [widgetRef, { uid, profileId: own, partnershipId: pid, authenticatedAt: Date.now(), expires_at: new Date(Date.now() + 3_600_000) }]
  ])
  const auth = { getUser: async () => ({ disabled: false }) }
  const pushes = []
  const messaging = { send: async data => { pushes.push(data) } }
  const call = async (handler, query) => {
    let status = 200
    let body
    const res = { locals: {},
      set() {}, status(code) { status = code; return this },
      json(value) { body = value; return this }, sendStatus(code) { status = code; return this }
    }
    await handler({ get: () => 'Bearer ' + token, query, user: { uid, auth_time: Date.now() / 1000 }, body: { token } }, res)
    return { status, body }
  }
  try {
    await Promise.all([...fixtures].map(([ref, data]) => ref.set(data)))
    const sharing = await locationSession(db, owner, Date.now(), 'start', pid, { platform: 'android', version: '1.0.5', build: '7' },
      'synthetic-fcm-token-1234567', { deviceBound: true, sharingMode: 'continuous' })
    await grant.update({ initialFixIssuedAt: Date.now() - 41_000 })
    await widgetRef.update({ widgetLocationDueAt: Date.now() - 1000, widgetLocationActiveUntil: Date.now() + 60_000 })
    await scheduleWidgetLocationRequests(db, auth, messaging)
    assert.equal(pushes.length, 0)
    assert.equal((await widgetRef.get()).get('widgetLocationDueAt'), undefined)

    await call(readWidgetLocation(db, auth, messaging), {})
    assert.equal(pushes.length, 0)
    assert.equal((await widgetRef.get()).get('widgetLocationDueAt'), undefined)

    await Promise.all([
      call(readWidgetLocation(db, auth, messaging), { refresh: '1' }),
      call(readWidgetLocation(db, auth, messaging), { refresh: '1' }),
      scheduleWidgetLocationRequests(db, auth, messaging)
    ])
    assert.equal(pushes.length, 1)
    assert.equal(pushes[0].android.priority, 'normal')
    assert.equal(pushes[0].data.credential, undefined)
    const claim = await claimDuoLocation(db, auth, `Bearer ${owner}.${sharing.deviceSecret}`, {
      grantId: sharing.grantId,
      requestId: pushes[0].data.requestId
    })
    assert.equal(claim.lowPower, true)
    assert.ok((await widgetRef.get()).get('widgetLocationActiveUntil') > Date.now())

    await widgetRef.update({ widgetLocationDueAt: Date.now() - 1000 })
    await scheduleWidgetLocationRequests(db, auth, messaging)
    assert.equal(pushes.length, 1)
    assert.ok((await widgetRef.get()).get('widgetLocationDueAt') > Date.now())
    assert.equal((await call(removeWidgetAccess(db, 'location'), {})).status, 204)
    await scheduleWidgetLocationRequests(db, auth, messaging)
    assert.equal(pushes.length, 1)
    assert.equal((await widgetRef.get()).get('widgetLocationActiveUntil'), undefined)

    assert.equal((await call(removeWidgetAccess(db, 'session'), {})).status, 204)
    assert.equal((await call(readWidgetLocation(db, auth, messaging), { refresh: '1' })).status, 401)
    assert.equal((await call(updateWidgetAccess(db), {})).status, 403)
  } finally {
    await Promise.allSettled([...fixtures.keys(), statusRef, grant].map(ref => ref.delete()))
    await deleteApp(app)
  }
})

test('location wakeups reach both native platforms of the other partner with alerts disabled', async () => {
  const { notifyLocationWidgets } = require('../lib/pushCore')
  const sent = []
  const db = { collection: name => {
    if (name === 'partnerships') return { doc: () => ({ get: async () => ({ data: () => ({ partner1_id: 'mine', partner2_id: 'partner' }) }) }) }
    return { where: (key, op, value) => {
      assert.equal(value, 'partner')
      return { get: async () => ({ docs: name === 'widget_push_tokens' ? [] : [
        { data: () => ({ platform: 'android', fcm_token: 'android-device', enabled: false }) },
        { data: () => ({ platform: 'ios', fcm_token: 'ios-device', enabled: false }) },
        { data: () => ({ type: 'web' }) }
      ] }) }
    } }
  } }
  await notifyLocationWidgets(db, { send: async message => { sent.push(message) } }, 'nest', 'mine')
  assert.equal(sent.length, 2)
  const ios = sent.find(message => message.token === 'ios-device')
  const android = sent.find(message => message.token === 'android-device')
  for (const message of [ios, android]) {
    assert.deepEqual(message.data, { widget: 'location', recipientProfileId: 'partner' })
    assert.equal(message.notification, undefined)
  }
  assert.equal(ios.apns.payload.aps.contentAvailable, true)
  assert.equal(ios.apns.headers['apns-collapse-id'], 'partner-location')
  assert.equal(android.android.collapseKey, 'partner-location')
  await notifyLocationWidgets(db, { send: async () => { throw Error('Unexpected push') } }, 'nest', 'outsider')
})
