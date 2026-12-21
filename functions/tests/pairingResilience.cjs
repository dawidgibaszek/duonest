const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')
const { deleteApp, initializeApp } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')
const { pairWithCode, syncAccount } = require('../lib/duoAccount')

const skip = !/^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') &&
  'Requires a local Firestore emulator'

async function fixture(t, names, run) {
  const suffix = randomUUID()
  const app = initializeApp({ projectId: 'demo-duonest-pairing' }, suffix)
  const db = getFirestore(app)
  const users = names.map(name => ({ uid: `pair-test-${name}-${suffix}`, name }))
  const uids = users.map(user => user.uid)
  const getPartnerships = async () => {
    const results = await Promise.all(['partner1_id', 'partner2_id'].map(field =>
      db.collection('partnerships').where(field, 'in', uids).get()
    ))
    return [...new Map(results.flatMap(result => result.docs.map(doc => [doc.id, doc]))).values()]
  }
  t.after(async () => {
    try {
      const [partnerships, codes] = await Promise.all([
        getPartnerships(),
        db.collection('pairing_codes').where('uid', 'in', uids).get()
      ])
      const batch = db.batch()
      for (const doc of [...partnerships, ...codes.docs]) batch.delete(doc.ref)
      for (const uid of uids) {
        for (const collection of ['profiles', 'members', 'partner_profiles']) {
          batch.delete(db.collection(collection).doc(uid))
        }
      }
      await batch.commit()
    } finally {
      await deleteApp(app)
    }
  })

  for (const user of users) {
    assert.deepEqual(await syncAccount(db, null, user), { profile_id: user.uid, partnership_id: null })
    user.code = (await db.doc(`profiles/${user.uid}`).get()).get('pairing_code')
    assert.ok(user.code)
  }
  const pair = (from, to) => pairWithCode(db, null, from, to.code)

  async function checkPair(first, second, pid) {
    const matches = await getPartnerships()
    assert.equal(matches.length, 1)
    assert.equal(matches[0].id, pid)
    assert.deepEqual([matches[0].get('partner1_id'), matches[0].get('partner2_id')].sort(), [first.uid, second.uid].sort())
    for (const user of [first, second]) {
      const [profile, membership, partner] = await db.getAll(
        db.doc(`profiles/${user.uid}`), db.doc(`members/${user.uid}`), db.doc(`partner_profiles/${user.uid}`)
      )
      assert.equal(profile.get('partnership_id'), pid)
      assert.notEqual(profile.get('pairing_code'), user.code)
      assert.equal(membership.get('profile_id'), user.uid)
      assert.equal(membership.get('partnership_id'), pid)
      assert.equal(partner.get('id'), user.uid)
      assert.equal(partner.get('partnership_id'), pid)
      assert.equal(partner.get('name'), user.name)
      assert.equal(partner.get('pairing_code'), undefined)
    }
  }

  await run({ db, users, pair, checkPair })
}

test('a late provisioning transaction preserves a newly linked profile with a different id', { skip }, async t => {
  await fixture(t, ['first', 'second'], async ({ db, users: [first, second] }) => {
    const profile = db.doc(`profiles/linked-${first.uid}`)
    const pair = db.doc(`partnerships/${randomUUID()}`)
    const member = db.doc(`members/${first.uid}`)
    const linked = { profile_id: profile.id, partnership_id: pair.id }
    // Install the membership after sync starts, immediately before Firestore opens its transaction.
    const delayed = {
      collection: name => db.collection(name),
      runTransaction: async callback => {
        await db.batch()
          .set(pair, { partner1_id: profile.id, partner2_id: second.uid })
          .set(profile, { auth_user_id: first.uid, partnership_id: pair.id })
          .set(member, linked)
          .commit()
        return db.runTransaction(callback)
      }
    }
    try {
      assert.deepEqual(await syncAccount(delayed, null, first), linked)
      assert.equal((await member.get()).get('profile_id'), profile.id)
    } finally {
      await Promise.all([profile.delete(), pair.delete(), db.doc(`partner_profiles/${profile.id}`).delete()])
    }
  })
})

test('a repeated pairing request with a consumed code leaves the first result available to both accounts', { skip }, async t => {
  await fixture(t, ['first', 'second'], async ({ db, users: [first, second], pair, checkPair }) => {
    // Drop the first response as if the connection closed after the commit.
    await pair(first, second)
    const pid = (await db.doc(`profiles/${first.uid}`).get()).get('partnership_id')
    assert.ok(pid)
    assert.equal((await pair(first, second)).error, 'partner_unavailable')
    await checkPair(first, second, pid)
    for (const user of [first, second]) {
      assert.deepEqual(await syncAccount(db, null, user), { profile_id: user.uid, partnership_id: pid })
    }
  })
})

test('concurrent submissions using the same code create one partnership', { skip }, async t => {
  await fixture(t, ['first', 'second'], async ({ users: [first, second], pair, checkPair }) => {
    const results = await Promise.all([pair(first, second), pair(first, second)])
    const successes = results.filter(result => result.partnership)
    assert.equal(successes.length, 1)
    assert.ok(results.some(result => result.error))
    await checkPair(first, second, successes[0].partnership.id)
  })
})

test('simultaneous pairing requests from both accounts converge on one partnership', { skip }, async t => {
  await fixture(t, ['first', 'second'], async ({ users: [first, second], pair, checkPair }) => {
    const results = await Promise.all([pair(first, second), pair(second, first)])
    const successes = results.filter(result => result.partnership)
    assert.equal(successes.length, 1)
    assert.ok(results.some(result => result.error))
    await checkPair(first, second, successes[0].partnership.id)
  })
})

test('simultaneous claims of one code leave the losing account unpaired', { skip }, async t => {
  await fixture(t, ['first', 'second', 'target'], async ({ db, users: [first, second, target], pair, checkPair }) => {
    const results = await Promise.all([pair(first, target), pair(second, target)])
    const successes = results.filter(result => result.partnership)
    assert.equal(successes.length, 1)
    const winner = results[0].partnership ? first : second
    const loser = winner === first ? second : first
    await checkPair(winner, target, successes[0].partnership.id)

    const [profile, member, projection] = await db.getAll(
      db.doc(`profiles/${loser.uid}`), db.doc(`members/${loser.uid}`), db.doc(`partner_profiles/${loser.uid}`)
    )
    assert.equal(profile.get('partnership_id'), null)
    assert.equal(profile.get('pairing_code'), loser.code)
    assert.equal(member.get('partnership_id'), null)
    assert.equal(projection.exists, false)
  })
})
