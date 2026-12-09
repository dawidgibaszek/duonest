const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')
const { test } = require('node:test')
const { deleteApp, initializeApp } = require('firebase-admin/app')
const { getAuth } = require('firebase-admin/auth')
const { getDatabaseWithUrl } = require('firebase-admin/database')
const { getFirestore } = require('firebase-admin/firestore')
const { getStorage } = require('firebase-admin/storage')
const { beginAccountDeletion } = require('../lib/accountDeletion')

const projectId = process.env.DUO_DELETION_TEST_PROJECT || ''
const functions = process.env.DUO_DELETION_TEST_FUNCTIONS || ''
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST
const loopback = /^(127\.0\.0\.1|localhost):\d+$/
const local = /^demo-[a-z0-9-]+$/.test(projectId) &&
  [functions, authHost, process.env.FIRESTORE_EMULATOR_HOST, process.env.FIREBASE_DATABASE_EMULATOR_HOST,
    process.env.FIREBASE_STORAGE_EMULATOR_HOST].every(host => loopback.test(host || ''))

test('account deletion removes paired data and credentials while preserving the other account', {
  skip: !local ? 'Requires isolated local Auth, Firestore, RTDB, Storage and Functions emulators' : undefined
}, async () => {
  const suffix = randomUUID()
  const app = initializeApp({ projectId }, suffix)
  const auth = getAuth(app)
  const db = getFirestore(app)
  const rtdb = getDatabaseWithUrl(`https://${projectId}.firebaseio.com`, app)
  const bucket = getStorage(app).bucket(`${projectId}.appspot.com`)
  const xhr = (route, token, body) => fetch(`http://${functions}/${projectId}/europe-west1/api/api/${route}`, {
    method: 'POST', headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {})
  })

  async function createAccount(name) {
    const email = `${name}-${suffix}@example.test`
    const password = 'SyntheticAccountDeleteTest123!'
    const { uid } = await auth.createUser({ email, password, emailVerified: true })
    const session = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    })
    assert.equal(session.status, 200)
    const { idToken } = await session.json()
    const synced = await xhr('account/sync', idToken)
    assert.equal(synced.status, 200)
    const { profile_id } = await synced.json()
    assert.equal(profile_id, uid)
    const code = (await db.doc(`profiles/${uid}`).get()).get('pairing_code')
    return { uid, idToken, code }
  }

  try {
    const owner = await createAccount('owner')
    const partner = await createAccount('partner')
    const accept = await xhr('community', owner.idToken, { action: 'accept', version: 1, accepted: true })
    assert.equal(accept.status, 200, await accept.clone().text())
    const paired = await xhr('pairing/pair', owner.idToken, { pairing_input: partner.code })
    assert.equal(paired.status, 200)
    const { partnership } = await paired.json()
    const pid = partnership.id
    const avatar = bucket.file(`avatars/${owner.uid}/${suffix}.jpg`)
    const targets = {
      [`profiles/${owner.uid}`]: null,
      [`profiles/legacy-${suffix}`]: { auth_user_id: owner.uid, partnership_id: pid },
      [`members/${owner.uid}`]: null,
      [`partnerships/${pid}`]: null,
      [`partner_profiles/${owner.uid}`]: null,
      [`tasks/${suffix}`]: { partnership_id: pid, created_by: partner.uid },
      [`daily_doodles/${suffix}`]: { partnership_id: pid, author_id: owner.uid },
      [`widget_read_sessions/${suffix}`]: { partnershipId: pid, uid: partner.uid },
      [`push_subscriptions/${suffix}`]: { user_id: `legacy-${suffix}` },
      [`location_history_v3_consents/${owner.uid}/location_history_trips/${suffix}`]: { points: [] },
      [`community_terms/${owner.uid}`]: null,
      [`user_blocks/${partner.uid}/blocked_users/${owner.uid}`]: { uid: owner.uid },
      [`user_blocks/${owner.uid}/blocked_users/${partner.uid}`]: { uid: partner.uid },
      [`community_reports/closed-${suffix}`]: { targetUid: owner.uid, reporterUid: partner.uid, status: 'dismissed' },
      [`tasks/older-owner-${suffix}`]: { partnership_id: `older-${suffix}`, created_by: owner.uid }
    }
    const preserved = db.doc(`location_history_v3_consents/${partner.uid}/location_history_trips/${suffix}`)
    const openReport = db.doc(`community_reports/open-${suffix}`)
    const olderMovie = db.doc(`movies/older-${suffix}`)
    const olderTask = db.doc(`tasks/older-partner-${suffix}`)
    await Promise.all([
      ...Object.entries(targets).filter(([, value]) => value).map(([path, value]) => db.doc(path).set(value)),
      preserved.set({ points: [] }),
      openReport.set({ reporterUid: partner.uid, targetUid: owner.uid, status: 'pending' }),
      olderMovie.set({ partnership_id: `older-${suffix}`, added_by: partner.uid, reviews: {
        [owner.uid]: { rating: 5, comment: 'synthetic review' }, [partner.uid]: { rating: 3 }
      } }),
      olderTask.set({ partnership_id: `older-${suffix}`, created_by: partner.uid, assigned_to: owner.uid }),
      rtdb.ref(`live/transient/duonest_channel_${pid}/${suffix}`).set({ synthetic: true }),
      avatar.save(Buffer.from('synthetic image'), { contentType: 'image/jpeg' })
    ])

    await assert.rejects(beginAccountDeletion(db, partner.uid, 1), { message: 'account_recent_login_required' })
    const response = await xhr('account/delete', owner.idToken, { uid: partner.uid })
    assert.equal(response.status, 202, await response.clone().text())
    const receipt = await response.json()
    assert.deepEqual(Object.keys(receipt).sort(), ['deleted', 'expectedBy', 'pending', 'receipt'])
    assert.equal(receipt.deleted, false)
    assert.equal(receipt.pending, true)
    assert.match(receipt.receipt, /^[A-Za-z0-9_-]{43}$/)
    assert.ok(Date.parse(receipt.expectedBy) > Date.now())
    assert.equal((await xhr('account/deletion-status', null, { receipt: 'A'.repeat(43) })).status, 404)
    const requestId = createHash('sha256').update(owner.uid).digest('hex')
    const backgroundJob = db.doc(`account_deletions/${requestId}`)
    const deadline = Date.now() + 90_000
    while (!(await backgroundJob.get()).get('expiresAt') && Date.now() < deadline) await delay(500)
    assert.deepEqual(Object.keys((await backgroundJob.get()).data()), ['expiresAt'])
    const status = await xhr('account/deletion-status', null, { receipt: receipt.receipt })
    assert.equal(status.status, 200)
    const finished = await status.json()
    assert.deepEqual(Object.keys(finished).sort(), ['completedAt', 'status'])
    assert.equal(finished.status, 'complete')
    assert.ok(Date.parse(finished.completedAt) <= Date.now())
    await assert.rejects(auth.getUser(owner.uid), { code: 'auth/user-not-found' })
    assert.equal((await auth.getUser(partner.uid)).disabled, false)
    assert.equal((await db.doc(`profiles/${partner.uid}`).get()).get('partnership_id'), null)
    assert.equal((await db.doc(`members/${partner.uid}`).get()).get('partnership_id'), null)
    for (const path of Object.keys(targets)) assert.equal((await db.doc(path).get()).exists, false, path)
    assert.equal((await db.collection('pairing_codes').where('uid', '==', owner.uid).get()).empty, true)
    assert.equal((await preserved.get()).exists, true)
    assert.equal((await openReport.get()).exists, true)
    assert.deepEqual((await olderMovie.get()).get('reviews'), { [partner.uid]: { rating: 3 } })
    assert.equal((await olderTask.get()).exists, true)
    assert.equal((await olderTask.get()).get('assigned_to'), undefined)
    assert.deepEqual(await avatar.exists(), [false])
    assert.equal((await rtdb.ref(`live/transient/duonest_channel_${pid}`).get()).exists(), false)
    assert.equal((await rtdb.ref(`members/${owner.uid}`).get()).exists(), false)
    assert.equal((await xhr('account/delete', owner.idToken)).status, 401)
  } finally {
    await deleteApp(app)
  }
})
