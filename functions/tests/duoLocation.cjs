const { test } = require('node:test')
const assert = require('node:assert/strict')
const { locationSession, publishDuoLocation, requestDuoLocation } = require('../lib/duoLocation')

const target = 'partnership_locations/nest/location_fixes/partner'
const recipientGrant = 'location_grants/them'

function fixture(platform = 'ios') {
  const records = new Map(Object.entries({
    'members/me': { partnership_id: 'nest', profile_id: 'mine' },
    'members/them': { partnership_id: 'nest', profile_id: 'partner' },
    'profiles/mine': { auth_user_id: 'me', partnership_id: 'nest' },
    'profiles/partner': { auth_user_id: 'them', partnership_id: 'nest' },
    'partnerships/nest': { partner1_id: 'mine', partner2_id: 'partner' }
  }))
  const collection = name => ({ doc: id => {
    const path = `${name}/${id}`
    return {
      path, collection: child => collection(`${path}/${child}`),
      get: async () => ({ data: () => records.get(path), get: key => records.get(path)?.[key] })
    }
  } })
  const db = { collection, runTransaction: fn => fn({
    get: ref => ref.get(),
    set: (ref, data) => records.set(ref.path, {
      ...data, ...Object.fromEntries(Object.entries(data).filter(([, value]) => value instanceof Date)
        .map(([key, value]) => [key, { toMillis: () => value.getTime() }]))
    }),
    update: (ref, patch) => {
      const row = records.get(ref.path)
      if (Object.hasOwn(patch, 'request.tokenHash')) delete row.request.tokenHash
      else if (Object.hasOwn(patch, 'initialFixExpiresAt')) {
        delete row.initialFixExpiresAt
        delete row.tokenHash
      } else Object.assign(row, patch)
    },
    delete: ref => records.delete(ref.path)
  }) }
  const sent = []
  const messaging = { send: async message => sent.push(message) }
  const auth = { getUser: async () => ({ disabled: false }) }
  return {
    records, sent,
    request: (pid = 'nest') => requestDuoLocation(db, messaging, 'me', pid),
    session: (action = 'start', options = {}, token = `${platform}-registered-device-token`) => locationSession(db, 'them', Date.now(), action, 'nest',
      { platform, version: '1.0.0', build: '1' }, token, options),
    legacySession: action => locationSession(db, 'them', Date.now(), action, 'nest'),
    submit: token => publishDuoLocation(db, auth, `Bearer ${token}`, {
      latitude: 52, longitude: 21, accuracy: 100, captured_at: Date.now()
    })
  }
}

test('sends one request to the consenting device and accepts exactly one matching response', async () => {
  const f = fixture()
  assert.equal((await f.request()).status, 'unavailable')
  await assert.rejects(f.request('different-nest'), { status: 403 })
  const { grantId } = await f.session()
  assert.equal((await f.request()).status, 'requested')
  assert.equal((await f.request()).status, 'cooldown')
  assert.equal(f.sent.length, 1)
  const [push] = f.sent
  assert.equal(push.token, 'ios-registered-device-token')
  assert.equal(push.apns.payload.aps.contentAvailable, true)
  assert.equal(push.data.grantId, grantId)
  assert.equal(push.data.latitude, undefined)
  const resumed = await f.session('resume')
  assert.equal(resumed.grantId, grantId)
  await assert.rejects(f.submit(resumed.token), { status: 401 })
  assert.deepEqual(await f.submit(push.data.credential), { success: true })
  await assert.rejects(f.submit(push.data.credential), { status: 401 })
  assert.equal(f.records.get(target).accuracy, 100)
  assert.equal((await f.request()).status, 'recent')
  assert.equal(f.sent.length, 1)
})

test('publishes the first native fix once without a push request', async () => {
  for (const platform of ['ios', 'android']) {
    const f = fixture(platform)
    const first = await f.session()
    assert.ok(first.initialFixExpiresAt > Date.now())
    assert.equal((await f.session('resume')).grantId, first.grantId)
    assert.deepEqual(await f.submit(first.token), { success: true })
    assert.equal(f.records.get(target).latitude, 52)
    assert.ok(f.records.get('partnership_locations/nest').initial_fix_revision)
    assert.equal((await f.request()).status, 'recent')
    assert.equal(f.sent.length, 0)
    await assert.rejects(f.submit(first.token), { status: 401 })

    const expired = await f.session()
    f.records.get(recipientGrant).initialFixExpiresAt = 0
    await assert.rejects(f.submit(expired.token), { status: 401 })
    const stopped = await f.session()
    await f.session('stop')
    await assert.rejects(f.submit(stopped.token), { status: 401 })
    assert.equal(f.records.has(target), false)
  }
})

test('expires pending Android requests and rejects a late response after sharing stops', async () => {
  const f = fixture('android')
  await f.session()
  await f.request()
  assert.equal(f.sent[0].android.ttl, 90_000)
  assert.equal(f.sent[0].android.priority, 'normal')
  f.records.get(recipientGrant).request.expiresAt = 0
  await assert.rejects(f.submit(f.sent[0].data.credential), { status: 401 })
  f.records.get(recipientGrant).request.sentAt = 0
  await f.request()
  await f.session('stop')
  await assert.rejects(f.submit(f.sent[1].data.credential), { status: 401 })
  assert.equal((await f.request()).status, 'unavailable')
  assert.equal(f.records.has(target), false)
})

test('preserves legacy uploads until the sharing device upgrades', async () => {
  const f = fixture()
  const { token } = await f.legacySession('start')
  assert.equal((await f.request()).status, 'unavailable')
  assert.deepEqual(await f.submit(token), { success: true })
  assert.equal((await f.request()).status, 'recent')

  const { grantId } = await f.session('resume')
  assert.deepEqual(await f.legacySession('resume'), { enabled: false })
  assert.equal(f.records.get(recipientGrant).grantId, grantId)
  await assert.rejects(f.submit(token), { status: 401 })
})

test('only the active installation can rotate its token or revoke a replacement conditionally', async () => {
  const f = fixture()
  const first = await f.session('start', { deviceBound: true })
  const rotated = 'another-registered-device-token'
  assert.equal((await f.session('resume', {}, rotated)).enabled, false)
  assert.equal((await f.session('resume')).enabled, false)
  assert.equal((await f.session('resume', { grantId: first.grantId }, rotated)).grantId, first.grantId)
  const next = await f.session('start', { deviceBound: true }, rotated)
  await f.session('stop', { grantId: first.grantId })
  assert.equal(f.records.get(recipientGrant).grantId, next.grantId)
  assert.equal((await f.session('resume', { grantId: first.grantId }, rotated)).enabled, false)
  await f.session('stop', { grantId: next.grantId })
  assert.equal(f.records.has(recipientGrant), false)
})

test('movement requires explicit consent, limits time and distance and ends with the grant', async () => {
  const f = fixture()
  const normal = await f.session()
  assert.equal(normal.movementToken, undefined)
  assert.equal((await f.session('resume', { movement: true })).movementToken, undefined)
  const active = await f.session('start', { movement: true })
  await f.submit(active.movementToken)
  const previous = f.records.get(target)
  previous.latitude = 50
  previous.updated_at = { toMillis: () => Date.now() - 3_600_000 }
  await f.submit(active.movementToken)
  assert.equal(f.records.get(target).latitude, 50)
  previous.captured_at -= 3_600_000
  previous.latitude = 52.0001
  await f.submit(active.movementToken)
  assert.equal(f.records.get(target).latitude, 52.0001)
  previous.latitude = 50
  await f.session('resume', { grantId: active.grantId })
  await f.submit(active.movementToken)
  assert.equal(f.records.get(target).latitude, 52)
  await f.session('stop')
  await assert.rejects(f.submit(active.movementToken), { status: 401 })
})

test('registration for location pushes is scoped to the current iOS grant', async () => {
  const f = fixture()
  const { grantId } = await f.session()
  const locationPushToken = 'a'.repeat(64)
  assert.equal((await f.session('registerLocationPush', { grantId: 'old', locationPushToken })).enabled, false)
  assert.equal((await f.session('registerLocationPush', { grantId, locationPushToken })).enabled, true)
  await f.session('resume', { grantId })
  assert.equal(f.records.get(recipientGrant).locationPushToken, locationPushToken)
  await f.session('start')
  assert.equal(f.records.get(recipientGrant).locationPushToken, undefined)
})
