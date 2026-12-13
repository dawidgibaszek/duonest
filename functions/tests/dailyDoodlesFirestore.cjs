const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHash, randomBytes, randomUUID } = require('node:crypto')
const { initializeApp, deleteApp } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')
const { initializeApp: initializeClient, deleteApp: deleteClient } = require('firebase/app')
const { connectFirestoreEmulator, deleteDoc, doc, getDocFromServer, getDocsFromServer,
  getFirestore: clientFirestore, collection, limit, orderBy, query, setDoc, where } = require('firebase/firestore')
const { readWidgetDoodle } = require('../lib/widgetAccess')

const emulator = /^(127\.0\.0\.1|localhost):(\d+)$/.exec(process.env.FIRESTORE_EMULATOR_HOST || '')
const projectId = 'demo-duonest-daily-doodles'

test('daily doodle rules and widget reads keep each partner’s drawing independent', {
  skip: !emulator && 'Requires a local Firestore emulator with DuoNest rules'
}, async () => {
  const unique = randomUUID()
  const app = initializeApp({ projectId }, unique)
  const db = getFirestore(app)
  const pid = `nest-${unique}`
  const first = { uid: `uid-a-${unique}`, id: `profile-a-${unique}`, name: 'Alex', token: randomBytes(32).toString('hex') }
  const second = { uid: `uid-b-${unique}`, id: `profile-b-${unique}`, name: 'Sam', token: randomBytes(32).toString('hex') }
  const clientApps = []
  function connect(uid) {
    const client = initializeClient({ projectId }, uid)
    clientApps.push(client)
    const firestore = clientFirestore(client)
    connectFirestoreEmulator(firestore, emulator[1], Number(emulator[2]), { mockUserToken: { sub: uid } })
    return firestore
  }
  const own = connect(first.uid)
  const partner = connect(second.uid)
  const stranger = connect(`outsider-${unique}`)
  const today = '2026-11-28'
  const yesterday = '2026-11-27'
  const at = `${today}T19:00:00.000Z`
  const later = `${today}T20:00:00.000Z`
  const strokes = [{ color: '#f4a6bb', width: 3, points: [0.2, 0.3] }]
  const drawing = (author, day, savedAt = at) => ({
    id: `${pid}~${day}~${author.id}`, partnership_id: pid, author_id: author.id,
    author_name: author.name, day_key: day, created_at: savedAt, updated_at: savedAt, strokes
  })
  const asWidget = ({ id, updated_at, author_name, strokes }) => ({ id, updated_at, author_name, strokes })
  const ref = (firestore, row) => doc(firestore, 'daily_doodles', row.id)
  const memberRows = [first, second].flatMap(({ uid, id, token }) => [
    [db.collection('community_terms').doc(uid), { version: 1 }],
    [db.collection('members').doc(uid), { profile_id: id, partnership_id: pid }],
    [db.collection('profiles').doc(id), { auth_user_id: uid, partnership_id: pid }],
    [db.collection('widget_read_sessions').doc(createHash('sha256').update(token).digest('hex')), {
      uid, profileId: id, partnershipId: pid, authenticatedAt: Date.now(), expires_at: new Date(Date.now() + 60_000)
    }]
  ])
  const setup = [
    ...memberRows,
    [db.collection('partnerships').doc(pid), { partner1_id: first.id, partner2_id: second.id }],
    [db.collection('partnership_doodles').doc(`legacy-${unique}`), { ...drawing(first, today), id: `legacy-${unique}` }]
  ]
  const mine = drawing(first, today)
  const theirs = drawing(second, today)
  const older = drawing(second, yesterday, later)
  const extra = drawing(first, yesterday)
  const denied = { code: 'permission-denied' }
  const handler = readWidgetDoodle(db, { getUser: async () => ({ disabled: false }) })
  async function widget(user) {
    let status = 200, body
    const res = { set: () => {}, status: code => { status = code; return res }, json: data => { body = data; return res } }
    await handler({ get: () => `Bearer ${user.token}` }, res)
    assert.equal(status, 200)
    return body
  }

  try {
    await Promise.all(setup.map(([reference, data]) => reference.set(data)))
    assert.deepEqual(await widget(first), { doodle: null })
    assert.ok((await getDocFromServer(doc(partner, 'partnership_doodles', `legacy-${unique}`))).exists())
    await assert.rejects(setDoc(ref(own, theirs), theirs), denied)
    await assert.rejects(setDoc(ref(stranger, mine), mine), denied)
    await assert.rejects(setDoc(ref(own, extra), { ...extra, author_id: first.uid }), denied)
    await assert.rejects(setDoc(ref(own, extra), { ...extra, updated_at: `${at.slice(0, -1)}+00:00` }), denied)
    await assert.rejects(setDoc(ref(own, { id: `wrong-${unique}` }), extra), denied)

    await Promise.all([setDoc(ref(own, mine), mine), setDoc(ref(partner, theirs), theirs)])
    const withoutCreatedAt = { ...extra }
    delete withoutCreatedAt.created_at
    await setDoc(ref(own, extra), withoutCreatedAt)
    await setDoc(ref(partner, older), older)
    const archive = query(collection(own, 'daily_doodles'), where('partnership_id', '==', pid), where('day_key', '==', today))
    assert.deepEqual((await getDocsFromServer(archive)).docs.map(row => row.id).sort(), [mine.id, theirs.id].sort())
    await assert.rejects(getDocsFromServer(query(collection(stranger, 'daily_doodles'), where('partnership_id', '==', pid))), denied)
    const latest = query(collection(own, 'daily_doodles'), where('partnership_id', '==', pid),
      where('author_id', '==', second.id), orderBy('day_key', 'desc'), limit(1))
    assert.equal((await getDocsFromServer(latest)).docs[0].id, theirs.id)
    assert.deepEqual(await widget(first), { doodle: asWidget(theirs) })
    assert.deepEqual(await widget(second), { doodle: asWidget(mine) })

    await assert.rejects(setDoc(ref(partner, theirs), { shared_at: 'invalid' }, { merge: true }), denied)
    await assert.rejects(setDoc(ref(partner, theirs), { shared_at: later }, { merge: true }), denied)
    await setDoc(ref(partner, theirs), { shared_at: later, updated_at: later }, { merge: true })
    await setDoc(ref(partner, theirs), { updated_at: at }, { merge: true })
    assert.equal((await getDocFromServer(ref(own, theirs))).data().shared_at, later)

    await assert.rejects(setDoc(ref(own, theirs), { strokes: [] }, { merge: true }), denied)
    await assert.rejects(setDoc(ref(own, mine), { day_key: yesterday }, { merge: true }), denied)
    await assert.rejects(deleteDoc(ref(own, mine)), denied)
    await setDoc(ref(partner, theirs), { created_at: later, updated_at: later, strokes: [] }, { merge: true })
    assert.equal((await getDocFromServer(ref(own, theirs))).data().created_at, later)
    assert.deepEqual(await widget(first), { doodle: null })
    assert.deepEqual(await widget(second), { doodle: asWidget(mine) })
  } finally {
    await Promise.all(clientApps.map(deleteClient))
    await Promise.all([...setup.map(([reference]) => reference.delete()),
      ...[mine, theirs, older, extra].map(row => db.collection('daily_doodles').doc(row.id).delete())])
    await deleteApp(app)
  }
})
