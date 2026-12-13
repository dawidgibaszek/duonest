const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { initializeApp, deleteApp } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')
const { initializeApp: clientApp, deleteApp: deleteClient } = require('firebase/app')
const { connectFirestoreEmulator, doc, getDoc, setDoc, getFirestore: clientFirestore } = require('firebase/firestore')
const { manageCalendarSources, syncDueCalendarSources } = require('../lib/calendarSources')

const emulator = /^(127\.0\.0\.1|localhost):(\d+)$/.exec(process.env.FIRESTORE_EMULATOR_HOST || '')
test('private subscriptions, partner projection, refresh, retries and revocation', {
  skip: !emulator && 'Requires the local DuoNest Firestore emulator'
}, async () => {
  const projectId = 'demo-duonest-calendars'
  const uid = randomUUID()
  const peer = randomUUID()
  const partnershipId = randomUUID()
  const admin = initializeApp({ projectId }, uid)
  const db = getFirestore(admin)
  const client = clientApp({ projectId }, uid)
  const store = clientFirestore(client)
  connectFirestoreEmulator(store, emulator[1], Number(emulator[2]), { mockUserToken: { sub: uid } })
  const ref = db.doc('calendar_sources/' + uid)
  const url = 'webcal://university.example/calendar?token=private'
  const feed = (time = '090000') => [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:secret-id',
    'DTSTART:' + new Date().toISOString().slice(0, 10).replaceAll('-', '') + 'T' + time,
    'DURATION:PT90M', 'SUMMARY:Algebra', 'LOCATION:Aula', 'END:VEVENT', 'END:VCALENDAR'
  ].join('\r\n')
  let calls = 0
  let download = async () => ({ text: feed(), etag: '"a"' })
  const get = (...args) => { calls++; return download(...args) }
  const action = (action, options = {}, user = uid) =>
    manageCalendarSources(db, user, { partnershipId, action, ...options }, get)
  const shared = () => action('list', {}, peer)
  const expire = async (ms = 4 * 3600000) => {
    const [source] = (await ref.get()).get('sources')
    const lastSuccess = Date.now() - ms
    const nextAt = lastSuccess + 3 * 3600000
    await ref.update({ nextAt, sources: [{ ...source, lastSuccess, attemptedAt: lastSuccess, nextAt }] })
  }
  const fixture = {
    ['partnerships/' + partnershipId]: { partner1_id: uid, partner2_id: peer }
  }
  for (const id of [uid, peer]) {
    fixture['members/' + id] = { profile_id: id, partnership_id: partnershipId }
    fixture['profiles/' + id] = { auth_user_id: id, partnership_id: partnershipId }
    fixture['community_terms/' + id] = { version: 1 }
  }
  try {
    await Promise.all(Object.entries(fixture).map(([path, data]) => db.doc(path).set(data)))
    await assert.rejects(action('connect', { url }, randomUUID()), { status: 403 })
    await assert.rejects(action('connect', { url, partnershipId: randomUUID() }), { status: 409 })
    assert.equal(calls, 0)
    const result = await action('connect', { url, name: 'Uczelnia' })
    const { id } = result.sources[0]
    assert.equal(result.events.length, 1)
    assert.equal(result.sources[0].visibility, 'private')
    assert.doesNotMatch(JSON.stringify(result), /secret-id|token=|university/)
    assert.deepEqual(await shared(), { events: [], sources: [] })
    const direct = doc(store, ref.path)
    await assert.rejects(getDoc(direct), { code: 'permission-denied' })
    await assert.rejects(setDoc(direct, { sources: [] }), { code: 'permission-denied' })
    await assert.rejects(action('connect', { url: url.replace('webcal:', 'https:') }), { status: 409 })
    await assert.rejects(action('refresh', { id }), { status: 429 })
    await assert.rejects(action('change', { id, visibility: 'details' }, peer), { status: 409 })
    await action('open')
    assert.equal(calls, 1)
    await action('change', { id, visibility: 'busy', name: 'Uczelnia' })
    const busy = await shared()
    assert.equal(busy.events[0].title, 'Zajęcia')
    assert.equal(busy.events[0].sourceId, null)
    assert.doesNotMatch(JSON.stringify(busy), /Uczelnia|Algebra|Aula|token=|secret-id/)
    await action('change', { id, visibility: 'details' })
    assert.equal((await shared()).events[0].location, 'Aula')
    await expire(3700000)
    download = async (_, validators) => {
      assert.equal(validators.etag, '"a"')
      return { text: null }
    }
    const cached = await action('open')
    assert.equal(calls, 2)
    assert.equal(cached.sources[0].failed, false)
    assert.deepEqual(cached.events, result.events)
    await expire()
    download = async () => ({ text: '<html>login</html>' })
    await syncDueCalendarSources(db, get)
    const failed = await action('open')
    assert.equal(calls, 3)
    assert.equal(failed.sources[0].failed, true)
    assert.deepEqual(failed.events, result.events)
    await expire()
    download = async () => ({ text: feed('110000') })
    await syncDueCalendarSources(db, get)
    const moved = await action('list')
    assert.equal(moved.sources[0].failed, false)
    assert.equal(moved.events.length, 1)
    assert.notEqual(moved.events[0].start, result.events[0].start)
    assert.equal(moved.events[0].id, result.events[0].id)
    await expire()
    download = async () => {
      await action('disconnect', { id })
      return { text: feed() }
    }
    assert.deepEqual(await action('refresh', { id }), { sources: [], events: [] })
    assert.equal((await ref.get()).exists, false)
    assert.deepEqual((await shared()).events, [])
  } finally {
    await Promise.all([...Object.keys(fixture).map(path => db.doc(path).delete()), ref.delete()])
    await Promise.all([deleteApp(admin), deleteClient(client)])
  }
})
