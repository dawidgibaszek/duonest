const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { initializeApp, deleteApp } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')
const { mutateDuoData } = require('../lib/duoMutations')
const { availableRewardPoints, milestonePointCost } = require('../lib/rewardPoints')

test('older goals retain their threshold and available points cannot go below zero', () => {
  assert.equal(milestonePointCost(10.5), 11)
  assert.equal(milestonePointCost(Infinity), 0)
  assert.equal(availableRewardPoints(20, undefined), 20)
  assert.equal(availableRewardPoints(5, 10), 0)
})

test('claiming rewards consumes each member’s balance without reducing earned points', {
  skip: !/^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') && 'Requires a local Firestore emulator'
}, async () => {
  const id = randomUUID()
  const app = initializeApp({ projectId: 'demo-duonest-reward-points' }, id)
  const db = getFirestore(app)
  const pair = db.doc(`partnerships/${id}`)
  const people = [`first-${id}`, `second-${id}`]
  const profiles = people.map(uid => db.doc(`profiles/${uid}`))
  const goals = ['shared', 'personal', 'other', 'legacy'].map(name => db.doc(`milestones/${name}-${id}`))
  const fixtures = new Map([
    [pair, { partner1_id: people[0], partner2_id: people[1] }],
    ...people.flatMap((uid, index) => [
      [profiles[index], { auth_user_id: uid, partnership_id: id, points: [65, 75][index] }],
      [db.doc(`members/${uid}`), { profile_id: uid, partnership_id: id }]
    ]),
    [goals[0], { partnership_id: id, target_points: 80, is_completed: false }],
    [goals[1], { partnership_id: id, target_points: 80, assigned_to: people[1], is_completed: false }],
    [goals[2], { partnership_id: id, target_points: 40, is_completed: false }],
    [goals[3], { partnership_id: id, target_points: 20, is_completed: true }]
  ])
  const claim = (goal, uid = people[0], completed = true) => mutateDuoData(db, uid, {
    action: 'milestones/complete', id: goal.id, completed
  })
  const spent = async () => (await pair.get()).get('reward_points_spent')

  try {
    await Promise.all([...fixtures].map(([ref, data]) => ref.set(data)))
    await assert.rejects(claim(goals[0], 'outsider'), { status: 403 })
    await assert.rejects(claim(goals[1]), { status: 409 })
    await claim(goals[3])
    assert.equal(await spent(), undefined)
    await goals[1].update({ target_points: 40 })

    const claims = await Promise.all([claim(goals[0]), claim(goals[0])])
    for (const result of claims) assert.deepEqual(result.spent, { [people[0]]: 65, [people[1]]: 15 })
    assert.deepEqual(await spent(), { [people[0]]: 65, [people[1]]: 15 })
    assert.equal((await goals[0].get()).get('is_completed'), true)
    const earned = (await db.getAll(...profiles)).map(profile => profile.get('points'))
    assert.deepEqual(earned, [65, 75])
    assert.equal(Math.floor((earned[0] + earned[1]) / 100) + 1, 2)

    await claim(goals[0], people[1], false)
    assert.deepEqual(await spent(), { [people[0]]: 65, [people[1]]: 15 })
    await assert.rejects(claim(goals[0]), { status: 409 })

    const results = await Promise.allSettled([claim(goals[1]), claim(goals[2], people[1])])
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
    assert.equal(results.find(result => result.status === 'rejected')?.reason.status, 409)
    assert.deepEqual(await spent(), { [people[0]]: 65, [people[1]]: 55 })
  } finally {
    await Promise.allSettled([...fixtures.keys()].map(ref => ref.delete()))
    await deleteApp(app)
  }
})
