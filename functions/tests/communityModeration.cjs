const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')
const { deleteApp, initializeApp } = require('firebase-admin/app')
const { getDatabaseWithUrl } = require('firebase-admin/database')
const { getFirestore } = require('firebase-admin/firestore')
const { manageCommunity, reviewCommunityReport } = require('../lib/communityModeration')
const { disconnectPartnership, finishPartnershipRevocation, pairWithCode, syncAccount } = require('../lib/duoAccount')

const local = /^(127\.0\.0\.1|localhost):\d+$/
const hasFirestore = local.test(process.env.FIRESTORE_EMULATOR_HOST || '')
const hasRtdb = local.test(process.env.FIREBASE_DATABASE_EMULATOR_HOST || '')
const projectId = 'demo-duonest-community'
const namespace = `${projectId}-${process.pid}-default-rtdb`

test('a saved partner block survives an interrupted disconnect and cleanup preserves revocation', {
  skip: !(hasFirestore && hasRtdb) && 'Requires local Firestore and RTDB emulators',
  timeout: 25_000
}, async t => {
  const suffix = randomUUID()
  const app = initializeApp({ projectId }, suffix)
  const db = getFirestore(app)
  const rtdb = getDatabaseWithUrl(`https://${namespace}.firebaseio.com`, app)
  const owner = { uid: `owner-${suffix}`, name: 'Owner' }
  const peer = { uid: `peer-${suffix}`, name: 'Peer' }
  const other = { uid: `other-${suffix}`, name: 'Other' }
  const users = [owner, peer, other]
  let livePaths = []
  let pid
  t.after(async () => {
    try {
      const codes = await db.collection('pairing_codes').where('uid', 'in', users.map(user => user.uid)).get()
      const batch = db.batch()
      for (const code of codes.docs) batch.delete(code.ref)
      for (const user of users) {
        for (const collection of ['profiles', 'members', 'partner_profiles']) {
          batch.delete(db.doc(`${collection}/${user.uid}`))
        }
      }
      if (pid) batch.delete(db.doc(`partnerships/${pid}`))
      await Promise.all([
        batch.commit(),
        db.doc(`user_blocks/${owner.uid}/blocked_users/${peer.uid}`).delete(),
        rtdb.ref().update(Object.fromEntries([
          ...livePaths, ...users.map(user => `members/${user.uid}`), ...(pid ? [`revoked_partnerships/${pid}`] : [])
        ].map(path => [path, null])))
      ])
    } finally {
      await deleteApp(app)
    }
  })

  for (const user of users) await syncAccount(db, null, user)
  const peerCode = (await db.doc(`profiles/${peer.uid}`).get()).get('pairing_code')
  pid = (await pairWithCode(db, rtdb, owner, peerCode)).partnership.id
  await disconnectPartnership(db, rtdb, owner, 'old-partnership')
  assert.equal((await db.doc(`partnerships/${pid}`).get()).exists, true)
  const block = id => ({ action: 'block', partnershipId: id })
  await assert.rejects(manageCommunity(db, rtdb, other.uid, block(pid)), { status: 403 })
  await assert.rejects(manageCommunity(db, rtdb, owner.uid, block('old-partnership')), { status: 409 })

  const revocationPath = `revoked_partnerships/${pid}`
  livePaths = [
    `live/pet/${pid}`, `live/music/${pid}`,
    `live/presence_v2/duonest_channel_${pid}`, `live/transient/duonest_channel_${pid}`
  ]
  await rtdb.ref().update(Object.fromEntries(livePaths.map(path => [path, { fixture: true }])))
  const interruptedRtdb = {
    ref(path) {
      assert.equal(path, revocationPath)
      return {
        async transaction(update) {
          await rtdb.ref(path).transaction(update)
          throw new Error('Test interruption after revocation')
        }
      }
    }
  }
  await assert.rejects(manageCommunity(db, interruptedRtdb, owner.uid, block(pid)), /Test interruption/)
  const savedBlock = db.doc(`user_blocks/${owner.uid}/blocked_users/${peer.uid}`)
  assert.equal((await savedBlock.get()).get('partnershipId'), pid)
  assert.equal((await db.doc(`partnerships/${pid}`).get()).exists, true)
  assert.deepEqual((await rtdb.ref(revocationPath).get()).val(), { requested_by: owner.uid })

  await finishPartnershipRevocation(db, rtdb, owner.uid, pid)
  await finishPartnershipRevocation(db, rtdb, owner.uid, pid)
  assert.deepEqual(await manageCommunity(db, rtdb, owner.uid, block(pid)), { success: true })
  assert.equal((await savedBlock.get()).exists, true)
  assert.equal((await db.doc(`partnerships/${pid}`).get()).exists, false)
  assert.equal((await db.doc(`members/${peer.uid}`).get()).get('partnership_id'), null)
  assert.deepEqual((await rtdb.ref(revocationPath).get()).val(), { revoked: true })
  for (const path of livePaths) assert.equal((await rtdb.ref(path).get()).exists(), false)
  const newCode = (await db.doc(`profiles/${peer.uid}`).get()).get('pairing_code')
  assert.deepEqual(await pairWithCode(db, rtdb, owner, newCode), { error: 'partner_unavailable' })
})

test('a reserved report decision excludes dismissal and resumes after an Auth error', {
  skip: !hasFirestore && 'Requires a local Firestore emulator',
  timeout: 15_000
}, async t => {
  const id = randomUUID()
  const app = initializeApp({ projectId }, id)
  const db = getFirestore(app)
  const report = db.doc(`community_reports/${id}`)
  const targetUid = `target-${id}`
  t.after(async () => {
    try {
      await report.delete()
    } finally {
      await deleteApp(app)
    }
  })
  await report.set({ targetUid, status: 'pending' })
  const started = Promise.withResolvers()
  const interruption = Promise.withResolvers()
  let disabled = false
  let calls = 0
  const auth = {
    async getUser(uid) {
      assert.equal(uid, targetUid)
      return { disabled }
    },
    async updateUser(uid, updates) {
      assert.equal(uid, targetUid)
      assert.deepEqual(updates, { disabled: true })
      if (++calls === 1) {
        started.resolve()
        await interruption.promise
        throw new Error('Test Auth interruption')
      }
      disabled = true
    }
  }
  const rtdb = {}
  const review = (admin, action) => reviewCommunityReport(db, rtdb, auth, admin, id, action)
  const first = assert.rejects(review('first-admin', 'disable'), /Test Auth interruption/)
  await started.promise
  try {
    await assert.rejects(review('second-admin', 'dismiss'), { status: 409 })
    assert.equal((await report.get()).get('status'), 'pending')
  } finally {
    interruption.resolve()
    await first
  }

  assert.deepEqual(await review('second-admin', 'disable'), { success: true })
  assert.deepEqual(await review('second-admin', 'disable'), { success: true })
  assert.equal(calls, 2)
  assert.equal(disabled, true)
  const stored = await report.get()
  assert.equal(stored.get('status'), 'disabled')
  assert.equal(stored.get('reviewedBy'), 'first-admin')
  assert.equal(stored.get('disableRequestedBy'), undefined)
})
