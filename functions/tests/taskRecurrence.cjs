const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { initializeApp, deleteApp } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')
const { mutateDuoData } = require('../lib/duoMutations')
const { isTaskPending, nextTaskOccurrence } = require('../lib/taskSchedule')

test('a completed recurring task becomes pending at its next occurrence', () => {
  const task = { is_completed: true, is_recurring: true, completed_at: '2026-03-08T10:00:00Z' }
  for (const [interval, expected] of [['custom:65', '2026-03-08T11:05:00Z'], ['daily', '2026-03-09T10:00:00Z'],
    ['weekly', '2026-03-15T10:00:00Z'], ['biweekly', '2026-03-22T10:00:00Z']]) {
    const recurring = { ...task, recurrence_interval: interval }
    const next = Date.parse(expected)
    assert.equal(nextTaskOccurrence(recurring), next)
    assert.equal(isTaskPending(recurring, next - 1), false)
    assert.equal(isTaskPending(recurring, next), true)
    assert.equal(isTaskPending({ ...recurring, is_recurring: false }, next), false)
  }
  assert.equal(isTaskPending({ ...task, recurrence_interval: 'custom:0' }, Date.now()), false)
  assert.equal(isTaskPending({ ...task, is_completed: false }, Date.now()), true)
})

test('a monthly task completed on the 31st returns on the last day of a shorter month', () => {
  const task = { is_completed: true, is_recurring: true, recurrence_interval: 'monthly', completed_at: '2028-01-31T14:00:00Z' }
  assert.equal(nextTaskOccurrence(task), Date.parse('2028-02-29T14:00:00Z'))
  assert.equal(nextTaskOccurrence({ ...task, completed_at: '2027-01-31T14:00:00Z' }), Date.parse('2027-02-28T14:00:00Z'))
})

test('a renewal awards points once across both partners, with no effect from legacy retries or disabling', {
  skip: !/^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') && 'Requires a local Firestore emulator'
}, async () => {
  const id = randomUUID()
  const app = initializeApp({ projectId: 'demo-duonest-task-recurrence' }, id)
  const db = getFirestore(app)
  const partnerIds = [`p1-${id}`, `p2-${id}`]
  const people = partnerIds.map(uid => db.doc(`profiles/${uid}`))
  const pair = db.doc(`partnerships/${id}`)
  const task = db.doc(`tasks/${id}`)
  const scheduled = db.doc(`tasks/${randomUUID()}`)
  const fixtures = new Map([
    [pair, { partner1_id: partnerIds[0], partner2_id: partnerIds[1] }],
    [task, { partnership_id: id, is_completed: false, is_recurring: true, recurrence_interval: 'custom:1', points: 15 }],
    ...partnerIds.flatMap((uid, index) => [
      [people[index], { auth_user_id: uid, partnership_id: id, points: 0 }],
      [db.doc(`members/${uid}`), { profile_id: uid, partnership_id: id }]
    ])
  ])
  const complete = (uid, previousCompletion) => mutateDuoData(db, uid, { id, action: 'tasks/complete', completed: true, previousCompletion })
  const points = async () => {
    const scores = await db.getAll(...people)
    return scores.reduce((sum, score) => sum + score.get('points'), 0)
  }
  try {
    await Promise.all([...fixtures].map(([ref, data]) => ref.set(data)))
    await assert.rejects(complete('outsider', null), { status: 403 })
    const first = await complete(partnerIds[0], null)
    assert.equal(first.task.points_awarded, 15)
    assert.equal((await complete(partnerIds[1], first.task.completed_at)).task.completed_at, first.task.completed_at)
    assert.equal(await points(), 15)

    const previous = new Date(Date.now() - 90_000).toISOString()
    await task.update({ completed_at: previous })
    assert.equal((await complete(partnerIds[0], undefined)).task.completed_at, previous)
    const results = await Promise.allSettled(partnerIds.map(uid => complete(uid, previous)))
    const [newCompletion] = results.filter(result => result.status === 'fulfilled').map(result => result.value.task.completed_at)
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
    assert.equal(results.find(result => result.status === 'rejected')?.reason.status, 409)
    assert.ok(Date.parse(newCompletion) > Date.parse(previous))
    assert.equal(await points(), 30)

    const newDetails = {
      action: 'tasks/edit', id, title: 'Podlać zioła', description: 'Po pracy',
      assigned_to: partnerIds[1], is_recurring: false, recurrence_interval: 'none', points: 25
    }
    await assert.rejects(mutateDuoData(db, 'outsider', newDetails), { status: 403 })
    const reminder_at = new Date(Date.now() + 3600000).toISOString()
    const deadline_at = new Date(Date.now() + 7200000).toISOString()
    const edit = changes => mutateDuoData(db, partnerIds[0], { ...newDetails, ...changes })
    const create = changes => mutateDuoData(db, partnerIds[0], {
      ...newDetails, action: 'tasks/create', id: scheduled.id, partnership_id: id, ...changes
    })
    await assert.rejects(create({ deadline_at: previous }), { status: 400 })
    await assert.rejects(create({ reminder_at: previous }), { status: 400 })
    await assert.rejects(create({ partnership_id: 'other' }), { status: 403 })
    await assert.rejects(create({ reminder_at: deadline_at, deadline_at: reminder_at }), { status: 400 })
    const created = (await create({ reminder_at, deadline_at, is_completed: true, points_awarded: 25 })).task
    assert.equal(created.created_by, partnerIds[0])
    assert.equal(created.is_completed, false)
    assert.equal(created.points_awarded, 0)
    assert.equal((await scheduled.get()).get('deadline_at'), deadline_at)
    await assert.rejects(edit({ deadline_at: previous }), { status: 400 })
    await assert.rejects(edit({ reminder_at: 'tomorrow' }), { status: 400 })
    await assert.rejects(edit({ reminder_at: previous }), { status: 400 })
    await assert.rejects(edit({ reminder_at: deadline_at, deadline_at: reminder_at }), { status: 400 })
    assert.equal((await edit({ reminder_at, deadline_at })).changes.reminder_at, reminder_at)
    await task.update({ reminder_sent_for: reminder_at })
    await edit({})
    assert.equal((await task.get()).get('reminder_sent_for'), reminder_at)
    await edit({ reminder_at: null, deadline_at: null })
    assert.equal((await task.get()).get('reminder_sent_for'), null)
    await assert.rejects(mutateDuoData(db, partnerIds[0], { ...newDetails, assigned_to: 'outsider' }), { status: 400 })
    await assert.rejects(mutateDuoData(db, partnerIds[0], { ...newDetails, points: 500 }), { status: 400 })
    await assert.rejects(mutateDuoData(db, partnerIds[0], { ...newDetails, is_recurring: true, recurrence_interval: 'custom:0' }), { status: 400 })
    await mutateDuoData(db, partnerIds[1], { ...newDetails, is_completed: false, completed_at: null, points_awarded: 50 })
    const edited = (await task.get()).data()
    assert.equal(edited.title, newDetails.title)
    assert.equal(edited.assigned_to, newDetails.assigned_to)
    assert.equal(edited.points, 25)
    assert.equal(edited.points_awarded, 15)
    assert.equal(edited.is_completed, true)
    assert.equal(edited.completed_at, newCompletion)
    assert.equal(edited.is_recurring, false)
    assert.equal((await complete(partnerIds[1], newCompletion)).task.completed_at, newCompletion)
    assert.equal(await points(), 30)
  } finally {
    await scheduled.delete()
    await Promise.allSettled([...fixtures.keys()].map(ref => ref.delete()))
    await deleteApp(app)
  }
})
