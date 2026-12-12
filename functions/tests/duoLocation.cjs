const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const { FieldValue } = require('firebase-admin/firestore')
const { claimDuoLocation, locationSession, publishDuoLocation, requestDuoLocation, revokeDuoLocation } = require('../lib/duoLocation')

const target = 'partnership_locations/nest/location_fixes/partner'
const requestStatus = 'partnership_locations/nest/location_requests/partner'
const recipientGrant = 'location_grants/them'
const securityConfig = 'location_security/config'
const hour = 60 * 60_000
const continuous = { sharingMode: 'continuous' }
const continuousEnd = 253402300799000
const emulator = /^(127\.0\.0\.1|localhost):(\d+)$/.exec(process.env.FIRESTORE_EMULATOR_HOST || '')

function fixture(platform = 'ios', deliver) {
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
      for (const [key, value] of Object.entries(patch)) {
        if (key === 'request.tokenHash') {
          if (FieldValue.delete().isEqual(value)) delete row.request.tokenHash
          else row.request.tokenHash = value
        }
        else if (FieldValue.delete().isEqual(value)) delete row[key]
        else row[key] = value
      }
    },
    delete: ref => records.delete(ref.path)
  }) }
  const sent = []
  const messaging = { send: async message => {
    sent.push(message)
    await deliver?.(message)
  } }
  const auth = { getUser: async () => ({ disabled: false }) }
  return {
    records, sent, auth,
    request: (pid = 'nest', source, widgetAccessRef) => requestDuoLocation(db, messaging, 'me', pid, source, widgetAccessRef),
    widgetRef: collection('widget_read_sessions').doc('widget'),
    session: (action = 'start', options = {}, token = `${platform}-registered-device-token`) => locationSession(db, 'them', Date.now(), action, 'nest',
      { platform, version: '1.0.0', build: '1' }, token ?? undefined, options),
    legacySession: (action, options) => locationSession(db, 'them', Date.now(), action, 'nest', undefined, undefined, options),
    claim: (secret, body = { ...sent[sent.length - 1].data, grantId: records.get(recipientGrant)?.grantId }) =>
      claimDuoLocation(db, auth, `Bearer them.${secret}`, body),
    report: (token, locationStatus) => publishDuoLocation(db, auth, `Bearer ${token}`, { locationStatus }),
    submit: (token, capturedAt = Date.now(), metadata = {}) => publishDuoLocation(db, auth, `Bearer ${token}`, {
      latitude: 52, longitude: 21, accuracy: 100, captured_at: capturedAt, ...metadata
    })
  }
}

test('sends one request to the consenting device and accepts exactly one matching response', async () => {
  const f = fixture()
  assert.equal((await f.request()).status, 'sharing-disabled')
  await assert.rejects(f.request('different-nest'), { status: 403 })
  const { grantId, deviceSecret, sessionVersion, token } = await f.session('start', continuous)
  assert.deepEqual(await f.request(), {
    status: 'cooldown', retryAt: f.records.get(recipientGrant).initialFixIssuedAt + 40_000, firstFix: true
  })
  await f.submit(token, Date.now() - 1000, { battery_percent: 67 })
  assert.equal(f.records.get(target).battery_percent, 67)
  const requested = await f.request()
  assert.equal(requested.status, 'requested')
  assert.deepEqual(await f.request(), { ...requested, status: 'pending' })
  assert.equal(f.sent.length, 1)
  const [push] = f.sent
  assert.equal(push.token, 'ios-registered-device-token')
  assert.equal(push.apns.payload.aps.contentAvailable, true)
  assert.deepEqual(push.data, { action: 'duo_location_request', requestId: requested.requestId, expiresAt: String(requested.expiresAt) })
  const projection = { requestId: requested.requestId, expiresAt: requested.expiresAt, sessionVersion }
  assert.deepEqual(f.records.get(requestStatus), { ...projection, status: 'pending' })
  const resumed = await f.session('resume', { grantId, deviceSecret })
  assert.equal(resumed.grantId, grantId)
  await assert.rejects(f.submit(resumed.token), { status: 401 })
  await assert.rejects(f.submit(`them.${deviceSecret}`), { status: 401 })
  await assert.rejects(f.claim('z'.repeat(43)), { status: 401 })
  const claim = await f.claim(deviceSecret)
  assert.equal(claim.expiresAt, requested.expiresAt)
  assert.deepEqual(await f.claim(deviceSecret), claim)
  assert.deepEqual(await f.submit(claim.credential), { success: true, outcome: 'saved' })
  await assert.rejects(f.claim(deviceSecret), { status: 401 })
  await assert.rejects(f.submit(claim.credential), { status: 401 })
  assert.equal(f.records.get(target).accuracy, 100)
  assert.equal(Object.hasOwn(f.records.get(target), 'battery_percent'), false)
  assert.deepEqual(f.records.get(requestStatus), { ...projection, status: 'completed' })
  assert.deepEqual(await f.request(), { status: 'cooldown', retryAt: requested.retryAt })
  assert.equal((await f.request('nest', 'map')).status, 'recent')
  assert.equal(f.sent.length, 1)
})

test('a late initial measurement satisfies an unclaimed request without a second GPS lookup', async t => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  const f = fixture('android')
  const first = await f.session('start', continuous)
  t.mock.timers.setTime(now + 45_000)
  assert.equal((await f.request()).status, 'requested')
  assert.equal((await f.submit(first.token)).outcome, 'saved')
  assert.equal(f.records.get(requestStatus).status, 'completed')
  await assert.rejects(f.claim(first.deviceSecret), { status: 401 })
  assert.equal((await f.request('nest', 'map')).status, 'recent')
})

test('a cached first fix cannot fulfill a newer request or overwrite a claimed response', async t => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  for (const claimed of [false, true]) {
    t.mock.timers.setTime(now)
    const f = fixture()
    const first = await f.session('start', continuous)
    t.mock.timers.setTime(now + 45_000)
    await f.request()
    const pending = claimed ? await f.claim(first.deviceSecret) : null
    await f.submit(first.token, claimed ? Date.now() : now)
    assert.equal(f.records.get(requestStatus).status, 'pending')
    const { credential } = pending ?? await f.claim(first.deviceSecret)
    t.mock.timers.setTime(now + 46_000)
    assert.equal((await f.submit(credential)).outcome, 'saved')
    assert.equal(f.records.get(requestStatus).status, 'completed')
  }
})

test('a skipped initial upload also consumes its single-use token', async t => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  const f = fixture()
  const first = await f.session('start', continuous)
  t.mock.timers.setTime(now + 45_000)
  await f.request()
  const { credential } = await f.claim(first.deviceSecret)
  await f.submit(credential)
  assert.equal((await f.submit(first.token, now)).outcome, 'skipped')
  t.mock.timers.setTime(now + 60_000)
  await assert.rejects(f.submit(first.token), { status: 401 })
  assert.equal(f.records.get(target).captured_at, now + 45_000)
})

test('requests require matching membership and profile records in both directions', async () => {
  const f = fixture()
  const session = await f.session('start', continuous)
  await f.submit(session.token)
  for (const [path, key] of [
    ['members/them', 'profile_id'], ['members/them', 'partnership_id'],
    ['profiles/partner', 'partnership_id'], ['profiles/partner', 'auth_user_id']
  ]) {
    const record = f.records.get(path)
    const saved = record[key]
    record[key] = 'different'
    assert.equal((await f.request()).status, 'unavailable')
    record[key] = saved
  }
  assert.equal(f.sent.length, 0)
})

test('publishes the first native fix once without a push request', async () => {
  for (const platform of ['ios', 'android']) {
    const f = fixture(platform)
    const first = await f.session()
    assert.ok(first.initialFixExpiresAt > Date.now())
    assert.equal((await f.session('resume')).grantId, first.grantId)
    assert.deepEqual(await f.submit(first.token), { success: true, outcome: 'saved' })
    assert.equal(f.records.get(target).latitude, 52)
    assert.ok(f.records.get('partnership_locations/nest').initial_fix_revision)
    assert.equal((await f.request()).status, 'unavailable')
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

test('cutover requires explicit new current-location consent and ignores the stored gate', async () => {
  const f = fixture('android')
  const initial = await f.session('start', continuous)
  await f.submit(initial.token)
  const requested = await f.request()
  assert.equal(requested.status, 'requested')
  const { credential } = await f.claim(initial.deviceSecret)
  for (const path of [recipientGrant, target, requestStatus]) {
    f.records.get(path).sessionVersion = 'a'.repeat(32)
  }
  const saved = f.records.get(target)
  f.records.set(securityConfig, { e2eeOnly: true })
  assert.deepEqual(await f.session('resume', initial), { enabled: false })
  assert.deepEqual(await f.session('status'), { enabled: false })
  for (const source of ['manual', 'map', 'widget']) {
    assert.deepEqual(await f.request('nest', source), { status: 'sharing-disabled' })
  }
  await assert.rejects(f.claim(initial.deviceSecret), { status: 401 })
  await assert.rejects(f.submit(credential), { status: 401 })
  assert.equal(f.records.get(target), saved)
  assert.equal(f.sent.length, 1)

  const fresh = await f.session('start', continuous)
  assert.equal(fresh.enabled, true)
  assert.notEqual(fresh.grantId, initial.grantId)
  assert.equal(f.records.has(target), false)
  assert.equal(f.records.has(requestStatus), false)
  await f.session('stop', { grantId: initial.grantId })
  assert.equal((await f.session('status')).enabled, true)
  await assert.rejects(f.submit(credential), { status: 401 })
  await f.submit(fresh.token)
  assert.equal(f.records.get(target).sessionVersion, fresh.sessionVersion)
})

test('initial upload checks the current grant again after validating its account', async () => {
  const f = fixture()
  const { token } = await f.session()
  f.auth.getUser = async () => {
    await f.session('stop')
    return { disabled: false }
  }
  await assert.rejects(f.submit(token), { status: 401 })
  assert.equal(f.records.has(target), false)
})

test('expires pending Android requests and rejects a late response after sharing stops', async t => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  const f = fixture('android')
  const first = await f.session('start', continuous)
  t.mock.timers.setTime(now + 40_000)
  const pending = await f.request()
  assert.ok(f.sent[0].android.ttl > 0 && f.sent[0].android.ttl <= 90_000)
  assert.equal(f.sent[0].android.priority, 'normal')
  const expiredClaim = await f.claim(first.deviceSecret)
  t.mock.timers.setTime(pending.expiresAt)
  await assert.rejects(f.submit(expiredClaim.credential), { status: 401 })
  await assert.rejects(f.claim(first.deviceSecret), { status: 401 })
  assert.equal(f.records.get(requestStatus).status, 'timeout')
  t.mock.timers.setTime(pending.retryAt)
  await f.request()
  const claim = await f.claim(first.deviceSecret)
  await f.session('stop')
  await assert.rejects(f.submit(claim.credential), { status: 401 })
  assert.equal((await f.request()).status, 'sharing-disabled')
  assert.equal(f.records.has(target), false)
  assert.equal(f.records.has(requestStatus), false)
})

test('requires a new start for legacy permanent grants', async () => {
  const f = fixture()
  const { token, grantId } = await f.session()
  const old = f.records.get(recipientGrant)
  delete old.sessionExpiresAt
  await assert.rejects(f.submit(token), { status: 401 })
  assert.deepEqual(await f.session('resume'), { enabled: false })
  assert.deepEqual(await f.session('registerLocationPush', { grantId, locationPushToken: 'a'.repeat(64) }), { enabled: false })
  assert.equal((await f.request()).status, 'sharing-disabled')
  const replacement = await f.session()
  assert.notEqual(replacement.grantId, grantId)
  assert.ok(replacement.sessionExpiresAt > Date.now())
  await assert.rejects(f.submit(token), { status: 401 })
})

test('browser start can publish one initial fix within the same bounded session', async () => {
  const f = fixture()
  const first = await f.legacySession('start')
  assert.equal(first.grantId, undefined)
  assert.ok(first.initialFixExpiresAt > Date.now())
  assert.equal((await f.legacySession('resume')).sessionExpiresAt, first.sessionExpiresAt)
  assert.deepEqual(await f.session('resume'), { enabled: false })
  assert.deepEqual(await f.submit(first.token), { success: true, outcome: 'saved' })
  await assert.rejects(f.submit(first.token), { status: 401 })
  assert.equal((await f.request()).status, 'unavailable')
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

test('ignores movement opt-in and rejects previously issued movement credentials', async () => {
  const f = fixture()
  const active = await f.session('start', { movement: true })
  assert.equal(active.movementToken, undefined)
  const movement = `them.${'m'.repeat(43)}`
  f.records.get(recipientGrant).movementHash = createHash('sha256').update(movement).digest('hex')
  await assert.rejects(f.submit(movement), { status: 401 })
  assert.equal((await f.session('resume', { grantId: active.grantId, movement: true })).movementToken, undefined)
  assert.equal(f.records.get(recipientGrant).movementHash, undefined)
  assert.deepEqual(await f.submit(active.token), { success: true, outcome: 'saved' })
})

test('resume, registration and publication never extend the fixed one-hour deadline', async t => {
  const startedAt = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now: startedAt })
  const f = fixture()
  const first = await f.session('start', { deviceBound: true })
  const deadline = startedAt + hour
  assert.equal(first.sessionExpiresAt, deadline)
  assert.equal(f.records.get(recipientGrant).expires_at.toMillis(), deadline)
  t.mock.timers.setTime(deadline - 30_000)
  const retry = { grantId: first.grantId, retryInitialFix: true }
  const before = await f.session('resume', retry)
  assert.equal(before.sessionExpiresAt, deadline)
  assert.equal(before.initialFixExpiresAt, deadline)
  assert.equal((await f.session('resume', retry)).initialFixExpiresAt, undefined)
  assert.deepEqual(await f.session('registerLocationPush', { grantId: first.grantId, locationPushToken: 'a'.repeat(64) }), { enabled: true, sharingMode: 'hourly' })
  assert.deepEqual(await f.submit(before.token), { success: true, outcome: 'saved' })
  assert.equal(f.records.get(target).sessionExpiresAt, deadline)
  assert.equal(f.records.get(target).expires_at.toMillis(), deadline)
  assert.equal(f.records.get(recipientGrant).expires_at.toMillis(), deadline)
  t.mock.timers.setTime(deadline)
  assert.deepEqual(await f.session('resume', retry), { enabled: false })
  assert.deepEqual(await f.session('registerLocationPush', { grantId: first.grantId, locationPushToken: null }), { enabled: false })
  assert.equal((await f.request()).status, 'sharing-disabled')
  const replacement = await f.session()
  assert.equal(replacement.sessionExpiresAt, deadline + hour)
  await f.session('stop', { grantId: first.grantId, sessionVersion: first.sessionVersion })
  assert.equal(f.records.get(recipientGrant).grantId, replacement.grantId)
  assert.equal(f.records.has(target), false)
})

test('caps requested credentials and Android delivery at the sharing deadline', async t => {
  const startedAt = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now: startedAt })
  const f = fixture('android')
  const first = await f.session('start', continuous)
  const sessionExpiresAt = startedAt + 120_000
  f.records.get(recipientGrant).expires_at = { toMillis: () => sessionExpiresAt }
  t.mock.timers.setTime(sessionExpiresAt - 30_000)
  assert.equal((await f.request()).status, 'requested')
  assert.equal((await f.request()).status, 'pending')
  const push = f.sent[0]
  assert.equal(Number(push.data.expiresAt), sessionExpiresAt)
  assert.equal(push.android.ttl, 30_000)
  const { credential } = await f.claim(first.deviceSecret)
  t.mock.timers.setTime(sessionExpiresAt)
  await assert.rejects(f.submit(credential), { status: 401 })
  assert.equal((await f.request()).status, 'sharing-disabled')
})

test('rejects a credential if consent expires while upload identity is being verified', async t => {
  const startedAt = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now: startedAt })
  const f = fixture()
  const first = await f.session()
  t.mock.timers.setTime(first.initialFixExpiresAt - 1)
  f.auth.getUser = async () => {
    t.mock.timers.setTime(first.sessionExpiresAt)
    return { disabled: false }
  }
  await assert.rejects(f.submit(first.token), { status: 401 })
  assert.equal(f.records.has(target), false)
})

test('registration for location pushes is scoped to the current iOS grant', async () => {
  const f = fixture()
  const { grantId, deviceSecret } = await f.session('start', continuous)
  const locationPushToken = 'a'.repeat(64)
  assert.equal((await f.session('registerLocationPush', { grantId: 'old', locationPushToken })).enabled, false)
  assert.equal((await f.session('registerLocationPush', { grantId, locationPushToken })).enabled, false)
  assert.equal((await f.session('registerLocationPush', { grantId, deviceSecret, locationPushToken })).enabled, true)
  await f.session('resume', { grantId, deviceSecret })
  assert.equal(f.records.get(recipientGrant).locationPushToken, locationPushToken)
  await f.session('start')
  assert.equal(f.records.get(recipientGrant).locationPushToken, undefined)
})

test('a failed delivery keeps its cooldown and preserves a replacement request', async t => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  const failure = Object.assign(new Error('FCM failure'), { code: 'messaging/unavailable' })
  let attempts = 0
  const retry = fixture('android', () => { if (++attempts === 1) throw failure })
  await retry.session('start', continuous)
  t.mock.timers.setTime(now + 40_000)
  assert.equal((await retry.request()).status, 'unavailable')
  assert.equal(retry.records.get(requestStatus).status, 'unavailable')
  assert.equal(retry.records.get(recipientGrant).requestBudget.length, 1)
  assert.deepEqual(await retry.request(), { status: 'cooldown', retryAt: now + 160_000 })
  t.mock.timers.setTime(now + 160_000)
  assert.equal((await retry.request()).status, 'requested')

  let replaced = false
  let replacement
  const f = fixture('android', async () => {
    if (replaced) return
    replaced = true
    // Let the older request age out before replacing its grant and requesting again.
    f.records.get(recipientGrant).requestBudget[0].sentAt -= 120_000
    replacement = await f.session('start', continuous)
    t.mock.timers.setTime(Date.now() + 40_000)
    assert.equal((await f.request()).status, 'requested')
    throw failure
  })
  await f.session('start', continuous)
  t.mock.timers.setTime(Date.now() + 40_000)
  assert.equal((await f.request()).status, 'unavailable')
  assert.equal((await f.request()).status, 'pending')
  const { credential } = await f.claim(replacement.deviceSecret)
  assert.deepEqual(await f.submit(credential), { success: true, outcome: 'saved' })
})

test('six accepted requests exhaust the rolling hourly budget across resume and replacement', async t => {
  const startedAt = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now: startedAt })
  const f = fixture('android')
  const first = await f.session('start', continuous)
  for (let accepted = 0; accepted < 6; accepted++) {
    t.mock.timers.setTime(startedAt + 40_000 + accepted * 120_000)
    const request = await f.request()
    assert.equal(request.status, 'requested')
    assert.deepEqual(await f.request(), { ...request, status: 'pending' })
  }
  t.mock.timers.setTime(startedAt + 13 * 60_000)
  await f.session('resume', { grantId: first.grantId, deviceSecret: first.deviceSecret })
  assert.deepEqual(await f.request(), { status: 'cooldown', retryAt: startedAt + 40_000 + hour })
  assert.equal(f.sent.length, 6)
  await f.session('start', continuous)
  assert.deepEqual(await f.request(), { status: 'cooldown', retryAt: startedAt + 40_000 + hour })
  t.mock.timers.setTime(startedAt + 40_000 + hour)
  assert.equal((await f.request()).status, 'requested')
})

test('an in-order request with a duplicate response completes and preserves the newer fix', async () => {
  const f = fixture('android')
  const previous = Date.now() - 1000
  const first = await f.session('start', continuous)
  await f.submit(first.token, previous, { battery_percent: 67 })
  f.records.get(target).updated_at = { toMillis: () => previous }
  assert.equal((await f.request()).status, 'requested')
  const { credential } = await f.claim(first.deviceSecret)
  assert.deepEqual(await f.submit(credential, previous, { battery_percent: 90 }), { success: true, outcome: 'skipped' })
  assert.equal(f.records.get(target).captured_at, previous)
  assert.equal(f.records.get(target).battery_percent, 67)
  assert.equal(f.records.get(requestStatus).status, 'completed')
  await assert.rejects(f.submit(credential), { status: 401 })
})

test('stores valid battery percentages and ignores optional invalid metadata without dropping a fix', async () => {
  for (const battery_percent of [0, 100, -1, 101, 42.5, '50', null, undefined]) {
    const f = fixture()
    const { token } = await f.session('start')
    assert.deepEqual(await f.submit(token, Date.now(), { battery_percent }), { success: true, outcome: 'saved' })
    const fix = f.records.get(target)
    if (battery_percent === 0 || battery_percent === 100) assert.equal(fix.battery_percent, battery_percent)
    else assert.equal(Object.hasOwn(fix, 'battery_percent'), false)
  }
})

test('native first fix works without FCM and a matching resume can add or retain FCM', async () => {
  for (const platform of ['ios', 'android']) {
    const f = fixture(platform)
    const first = await f.session('start', { deviceBound: true }, null)
    assert.ok(first.grantId)
    assert.ok(first.initialFixExpiresAt > Date.now())
    assert.equal((await f.request()).status, 'unavailable')
    assert.deepEqual(await f.submit(first.token), { success: true, outcome: 'saved' })
    assert.equal((await f.request()).status, 'unavailable')
    const attached = await f.session('resume', { grantId: first.grantId })
    assert.equal(attached.grantId, first.grantId)
    assert.equal((await f.session('resume', { grantId: first.grantId }, null)).grantId, first.grantId)
    assert.equal(f.records.get(recipientGrant).pushToken, `${platform}-registered-device-token`)
  }
})

test('iOS can use Location Push without an FCM registration', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const pushCore = require('../lib/pushCore')
  const sends = t.mock.method(pushCore, 'sendLocationPush', async () => false)
  const f = fixture('ios')
  const { grantId, deviceSecret } = await f.session('start', continuous, null)
  await f.session('registerLocationPush', { grantId, deviceSecret, locationPushToken: 'a'.repeat(64) }, null)
  t.mock.timers.setTime(Date.now() + 40_000)
  assert.equal((await f.request()).status, 'unavailable')
  sends.mock.mockImplementation(async () => true)
  t.mock.timers.setTime(Date.now() + 120_000)
  assert.equal((await f.request()).status, 'requested')
  assert.equal(sends.mock.callCount(), 2)
  assert.deepEqual(Object.keys(sends.mock.calls[1].arguments[1]).sort(), ['action', 'expiresAt', 'requestId'])
  assert.equal(f.sent.length, 0)
})

test('an explicit bound-device retry can repair missing or expired fixes', async () => {
  const f = fixture('android')
  const first = await f.session('start', { deviceBound: true })
  const retry = { grantId: first.grantId, retryInitialFix: true }
  assert.equal((await f.session('resume', retry)).initialFixExpiresAt, undefined)
  assert.equal((await f.session('resume', { ...retry, grantId: 'old' })).enabled, false)

  f.records.get(recipientGrant).initialFixIssuedAt -= 50_000
  const resumed = await f.session('resume', { grantId: first.grantId })
  assert.equal(resumed.initialFixExpiresAt, undefined)
  const recovered = await f.session('resume', retry)
  assert.ok(recovered.initialFixExpiresAt > Date.now())
  assert.equal(recovered.grantId, first.grantId)
  assert.equal((await f.session('resume', retry)).initialFixExpiresAt, undefined)
  await assert.rejects(f.submit(first.token), { status: 401 })
  await f.submit(recovered.token, Date.now() - 1_000)
  assert.equal((await f.session('resume', retry)).initialFixExpiresAt, undefined)

  f.records.get(target).expires_at = { toMillis: () => 0 }
  const expired = await f.session('resume', retry)
  assert.ok(expired.initialFixExpiresAt > Date.now())
  assert.deepEqual(await f.submit(expired.token), { success: true, outcome: 'saved' })
})

test('continuous consent survives a resume and status reads expose only session metadata', async () => {
  const f = fixture('android')
  await assert.rejects(f.legacySession('start', continuous), { status: 403 })
  const first = await f.session('start', continuous, null)
  const { grantId, deviceSecret, sessionVersion } = first
  const publicStatus = { enabled: true, sharingMode: 'continuous', sessionVersion, sessionExpiresAt: continuousEnd }
  assert.deepEqual(await f.legacySession('status'), publicStatus)
  assert.equal(first.sessionExpiresAt, continuousEnd)
  const grant = f.records.get(recipientGrant)
  assert.equal(grant.deviceSecretHash, createHash('sha256').update(deviceSecret).digest('hex'))
  assert.equal(grant.deviceSecret, undefined)
  assert.equal(grant.expires_at.toMillis(), continuousEnd)
  assert.equal((await f.session('resume', { grantId })).enabled, false)
  assert.equal((await f.session('resume', { grantId, deviceSecret: 'z'.repeat(43) })).enabled, false)
  const resumed = await f.session('resume', { grantId, deviceSecret })
  assert.equal(resumed.sessionExpiresAt, continuousEnd)
  assert.equal(resumed.sharingMode, 'continuous')
  assert.equal(resumed.deviceSecret, undefined)
  assert.equal(f.records.get(recipientGrant).pushToken, 'android-registered-device-token')
  await f.session('stop', { sessionVersion: 'replaced' })
  assert.deepEqual(await f.legacySession('status'), publicStatus)
  await f.session('stop', { sessionVersion })
  assert.deepEqual(await f.legacySession('status'), { enabled: false })
})

test('claim and publication verify current membership and Auth and can report a failure without overwriting a fix', async t => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  const f = fixture('android')
  const first = await f.session('start', continuous)
  await f.submit(first.token)
  const initialFix = f.records.get(target)
  await f.request()
  f.auth.getUser = async () => ({ disabled: true })
  await assert.rejects(f.claim(first.deviceSecret), { status: 401 })
  f.auth.getUser = async () => ({ disabled: false, tokensValidAfterTime: new Date(now + 1000).toUTCString() })
  await assert.rejects(f.claim(first.deviceSecret), { status: 401 })
  f.auth.getUser = async () => ({ disabled: false })
  const member = f.records.get('members/them')
  f.records.delete('members/them')
  await assert.rejects(f.claim(first.deviceSecret), { status: 401 })
  f.records.set('members/them', member)
  const { credential } = await f.claim(first.deviceSecret)
  t.mock.timers.setTime(now + 10_000)
  await assert.rejects(f.submit(credential, now - 30_001), { status: 400 })
  await assert.rejects(f.submit(credential, now + 60_000), { status: 400 })
  await assert.rejects(f.report(credential, 'completed'), { status: 400 })
  assert.equal((await f.report(credential, 'services-disabled')).success, true)
  assert.equal(f.records.get(requestStatus).status, 'services-disabled')
  assert.equal(f.records.get(target), initialFix)
  await assert.rejects(f.submit(credential), { status: 401 })
})

test('map and widget reuse fresh fixes while a manual request always asks for a new one', async t => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  const f = fixture('android')
  const first = await f.session('start', continuous)
  await f.submit(first.token)
  assert.equal((await f.request('nest', 'map')).status, 'recent')
  assert.equal((await f.request('nest', 'widget')).status, 'recent')
  assert.equal((await f.request()).status, 'requested')
  const { credential } = await f.claim(first.deviceSecret)
  await f.report(credential, 'permission-denied')
  t.mock.timers.setTime(now + 5 * 60_000)
  assert.equal((await f.request('nest', 'widget')).status, 'recent')
  assert.equal((await f.request('nest', 'map')).status, 'requested')
})

test('only widget claims allow reuse of a recent system fix', async t => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  for (const source of ['widget', 'map', 'manual']) {
    t.mock.timers.setTime(now)
    const f = fixture('android')
    const sharing = await f.session('start', continuous)
    const requestedAt = now + 3 * 60_000
    t.mock.timers.setTime(requestedAt)
    assert.equal((await f.request('nest', source)).status, 'requested')
    const { credential, lowPower } = await f.claim(sharing.deviceSecret)
    assert.equal(lowPower, source === 'widget' ? true : undefined)

    const uploadedAt = requestedAt + 5_000
    t.mock.timers.setTime(uploadedAt)
    await assert.rejects(f.submit(credential, uploadedAt - 120_001), { status: 400 })
    const cachedAt = requestedAt - 45_000
    if (source !== 'widget') await assert.rejects(f.submit(credential, cachedAt), { status: 400 })
    const capturedAt = source === 'widget' ? cachedAt : uploadedAt
    assert.equal((await f.submit(credential, capturedAt)).outcome, 'saved')
    assert.equal(f.records.get(target).captured_at, capturedAt)
  }
})

test('recipient cadence coalesces widget attempts and retains a separate manual allowance', async t => {
  const now = Date.now()
  const firstAttemptAt = now + 40_000
  const quarterHour = 15 * 60_000
  t.mock.timers.enable({ apis: ['Date'], now })
  const f = fixture('android')
  await f.session('start', continuous)
  for (let attempt = 0; attempt < 4; attempt++) {
    t.mock.timers.setTime(firstAttemptAt + attempt * quarterHour)
    assert.equal((await f.request('nest', 'widget')).status, 'requested')
    if (attempt === 0) {
      t.mock.timers.setTime(firstAttemptAt + 2 * 60_000)
      assert.deepEqual(await f.request('nest', 'widget'), { status: 'cooldown', retryAt: firstAttemptAt + 14 * 60_000 })
      assert.equal(f.records.get(requestStatus).status, 'timeout')
      assert.equal((await f.request()).status, 'requested')
    }
  }
  t.mock.timers.setTime(firstAttemptAt + 59 * 60_000)
  assert.deepEqual(await f.request('nest', 'map'), { status: 'cooldown', retryAt: firstAttemptAt + hour })
  assert.deepEqual(await f.request('nest', 'widget'), { status: 'cooldown', retryAt: firstAttemptAt + hour })
  assert.equal((await f.request()).status, 'requested')
  assert.equal(f.sent.length, 6)
})

test('scheduled widget requests validate a live matching access document before creating work', async t => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  const f = fixture('android')
  await f.session('start', continuous)
  t.mock.timers.setTime(now + 40_000)
  const request = () => f.request('nest', 'widget', f.widgetRef)
  const row = { uid: 'me', partnershipId: 'nest', locationConsentVersion: 3, widgetLocationActiveUntil: now + 60_000,
    expires_at: { toMillis: () => now + hour } }
  assert.equal((await request()).status, 'unavailable')
  for (const invalid of [{ locationConsentVersion: undefined }, { uid: 'them' }, { partnershipId: 'elsewhere' }, { widgetLocationActiveUntil: now }, { expires_at: { toMillis: () => now } }]) {
    f.records.set(f.widgetRef.path, { ...row, ...invalid })
    assert.equal((await request()).status, 'unavailable')
  }
  assert.equal(f.sent.length, 0)
  assert.equal(f.records.has(requestStatus), false)
  f.records.set(f.widgetRef.path, row)
  assert.equal((await request()).status, 'requested')
})

test('Firestore watches expose only current fixes and paired clients can read sanitized request status', {
  skip: !emulator && 'Requires a local Firestore emulator',
  timeout: 60_000
}, async () => {
  const { readFile } = require('node:fs/promises')
  const { resolve } = require('node:path')
  const { initializeApp, deleteApp } = require('firebase-admin/app')
  const { getFirestore } = require('firebase-admin/firestore')
  const { initializeApp: initializeClient, deleteApp: deleteClient } = require('firebase/app')
  const { connectFirestoreEmulator, doc, getDocFromServer, getFirestore: clientFirestore, onSnapshot, setDoc } = require('firebase/firestore')
  const name = randomUUID()
  const projectId = `demo-duonest-location-${name.slice(0, 8)}`
  const rules = await readFile(resolve(__dirname, '../../firestore.rules'), 'utf8')
  const rulesResponse = await fetch(`http://${emulator[0]}/emulator/v1/projects/${projectId}:securityRules`, {
    method: 'PUT',
    body: JSON.stringify({ rules: { files: [{ content: rules }] } }),
    signal: AbortSignal.timeout(10_000)
  })
  assert.ok(rulesResponse.ok, await rulesResponse.text())
  const pid = name
  const uid = `publisher-${name}`
  const viewer = `viewer-${name}`
  const denied = { code: 'permission-denied' }
  const admin = initializeApp({ projectId }, name)
  const db = getFirestore(admin)
  const clients = []
  function makeClient(id) {
    const app = initializeClient({ projectId }, randomUUID())
    const firestore = clientFirestore(app)
    connectFirestoreEmulator(firestore, emulator[1], Number(emulator[2]), { mockUserToken: { sub: id } })
    clients.push(app)
    return firestore
  }
  const partner = makeClient(viewer)
  const outsider = makeClient(`outsider-${name}`)
  const parentPath = `partnership_locations/${pid}`
  const fixPath = `${parentPath}/location_fixes/theirs-${name}`
  const profileId = `theirs-${name}`
  const viewerProfileId = `mine-${name}`
  const grantPath = `location_grants/${uid}`
  const fixRef = db.doc(fixPath)
  const grantRef = db.doc(grantPath)
  const clientFix = doc(partner, fixPath)
  // Use a fresh target so each assertion waits for a new server authorization decision.
  const freshFix = () => doc(makeClient(viewer), fixPath)
  const request = () => getDocFromServer(freshFix())
  const firstWatch = () => new Promise((resolve, reject) => {
    const unsubscribe = onSnapshot(freshFix(), { includeMetadataChanges: true }, snapshot => {
      if (snapshot.metadata.fromCache) return
      unsubscribe()
      resolve(snapshot)
    }, error => {
      unsubscribe()
      reject(error)
    })
  })
  const start = (options = {}) => locationSession(db, uid, Date.now(), 'start', pid, { platform: 'android', version: '1.0.0', build: '1' },
    'android-synthetic-device-registration', { deviceBound: true, ...options })
  const auth = { getUser: async () => ({ disabled: false }) }
  const publish = token => publishDuoLocation(db, auth, `Bearer ${token}`,
    { latitude: 52, longitude: 21, accuracy: 10, captured_at: Date.now(), battery_percent: 0 })

  try {
    await Promise.all([
      db.doc(`members/${uid}`).set({ profile_id: profileId, partnership_id: pid }),
      db.doc(`members/${viewer}`).set({ profile_id: viewerProfileId, partnership_id: pid }),
      db.doc(`profiles/${profileId}`).set({ auth_user_id: uid, partnership_id: pid }),
      db.doc(`profiles/${viewerProfileId}`).set({ auth_user_id: viewer, partnership_id: pid }),
      db.doc(`partnerships/${pid}`).set({ partner1_id: profileId, partner2_id: viewerProfileId })
    ])
    assert.equal((await firstWatch()).exists(), false)
    const first = await start()
    assert.equal((await publish(first.token)).outcome, 'saved')
    const sharedFix = await firstWatch()
    assert.equal(sharedFix.get('latitude'), 52)
    assert.equal(sharedFix.get('battery_percent'), 0)
    assert.equal((await request()).get('expires_at').toMillis(), first.sessionExpiresAt)
    assert.equal((await getDocFromServer(doc(partner, parentPath))).get('initial_fix_revision'), 1)
    await assert.rejects(getDocFromServer(doc(outsider, fixPath)), denied)
    await assert.rejects(getDocFromServer(doc(partner, grantPath)), denied)
    await assert.rejects(setDoc(clientFix, { latitude: 0 }), denied)

    const originalFix = (await fixRef.get()).data()
    await grantRef.update({ sessionExpiresAt: FieldValue.delete() })
    await assert.rejects(request(), denied)
    await assert.rejects(firstWatch(), denied)

    const endedAt = Date.now() - 60_000
    await grantRef.update({ sessionExpiresAt: endedAt, expires_at: new Date(endedAt) })
    await fixRef.update({ sessionExpiresAt: endedAt, expires_at: new Date(endedAt) })
    await assert.rejects(firstWatch(), denied)

    const replacement = await start()
    assert.equal((await firstWatch()).exists(), false)
    await fixRef.set(originalFix)
    await assert.rejects(request(), denied)
    await revokeDuoLocation(db, uid, first.grantId)
    assert.equal((await grantRef.get()).get('grantId'), replacement.grantId)
    assert.equal((await publish(replacement.token)).outcome, 'saved')
    assert.equal((await firstWatch()).get('sessionVersion'), replacement.sessionVersion)
    assert.equal((await getDocFromServer(doc(partner, parentPath))).get('initial_fix_revision'), 2)

    const active = await start(continuous)
    assert.equal((await publish(active.token)).outcome, 'saved')
    const statusPath = `${parentPath}/location_requests/${profileId}`
    const readStatus = () => getDocFromServer(doc(makeClient(viewer), statusPath))
    assert.equal((await readStatus()).exists(), false)
    const sends = []
    const messaging = { send: async push => { sends.push(push) } }
    const results = await Promise.all([
      requestDuoLocation(db, messaging, viewer, pid),
      requestDuoLocation(db, messaging, viewer, pid)
    ])
    assert.equal(sends.length, 1)
    const requested = results.find(result => result.status === 'requested')
    assert.deepEqual(results.find(result => result.status === 'pending'), { ...requested, status: 'pending' })
    const projection = { requestId: requested.requestId, expiresAt: requested.expiresAt, sessionVersion: active.sessionVersion }
    assert.deepEqual((await readStatus()).data(), { ...projection, status: 'pending' })
    assert.deepEqual((await getDocFromServer(doc(makeClient(uid), statusPath))).data(), { ...projection, status: 'pending' })
    await assert.rejects(getDocFromServer(doc(outsider, statusPath)), denied)
    await assert.rejects(getDocFromServer(doc(partner, `${parentPath}/location_requests/not-a-target`)), denied)
    await assert.rejects(setDoc(doc(partner, statusPath), { ...projection, status: 'completed' }), denied)

    const claim = () => claimDuoLocation(db, auth, `Bearer ${encodeURIComponent(uid)}.${active.deviceSecret}`, {
      ...sends[0].data, grantId: active.grantId
    })
    const [claimed, sameClaim] = await Promise.all([claim(), claim()])
    assert.deepEqual(claimed, sameClaim)
    const attempts = await Promise.allSettled([publish(claimed.credential), publish(claimed.credential)])
    assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1)
    assert.equal(attempts.find(result => result.status === 'rejected')?.reason.status, 401)
    assert.deepEqual((await readStatus()).data(), { ...projection, status: 'completed' })
    assert.equal((await firstWatch()).get('expires_at').toMillis(), continuousEnd)

    const config = db.doc(securityConfig)
    const clientConfig = doc(partner, securityConfig)
    await assert.rejects(getDocFromServer(clientConfig), denied)
    await assert.rejects(setDoc(clientConfig, { e2eeOnly: false }), denied)
    await config.set({ e2eeOnly: true })
    assert.equal((await request()).exists(), true)
    assert.equal((await readStatus()).get('status'), 'completed')
    assert.equal((await getDocFromServer(doc(partner, parentPath))).exists(), true)

    const legacy = { sessionVersion: 'a'.repeat(32) }
    await Promise.all([grantRef.update(legacy), fixRef.update(legacy), db.doc(statusPath).update(legacy)])
    await assert.rejects(request(), denied)
    await assert.rejects(firstWatch(), denied)
    await assert.rejects(readStatus(), denied)

    await revokeDuoLocation(db, uid, active.grantId)
    assert.equal((await request()).exists(), false)
    assert.equal((await readStatus()).exists(), false)
    await assert.rejects(publish(active.token), { status: 401 })
  } finally {
    await Promise.all([...clients.map(deleteClient), deleteApp(admin)])
  }
})
