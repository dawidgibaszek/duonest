const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { initializeApp, deleteApp } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')
const { sendDueTaskReminders } = require('../lib/taskReminders')

test('due task reminders are claimed once and reach current members with task notifications enabled', {
  skip: !/^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') && 'Requires a local Firestore emulator'
}, async () => {
  const pid = randomUUID()
  const projectId = process.env.GCLOUD_PROJECT?.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-duonest-task-reminders'
  const app = initializeApp({ projectId }, pid)
  const db = getFirestore(app)
  const now = Date.parse('2030-06-15T12:00:00.000Z')
  const firstReminder = new Date(now - 30_000).toISOString()
  const first = `first-${pid}`
  const second = `second-${pid}`
  const task = db.doc(`tasks/${pid}`)
  const member = id => db.doc(`members/${id}`)
  const fixtures = new Map([
    [db.doc(`partnerships/${pid}`), { partner1_id: first, partner2_id: second }],
    [task, { partnership_id: pid, title: 'Private task name', reminder_at: firstReminder, assigned_to: second, is_completed: false }],
    ...[first, second].flatMap(id => [
      [member(id), { profile_id: id, partnership_id: pid }],
      [db.doc(`profiles/${id}`), { auth_user_id: id, partnership_id: pid }],
      [db.doc(`push_subscriptions/${id}`), { type: 'fcm', user_id: id, fcm_token: id, settings: { tasks: false, taskReminders: true } }],
      [db.doc(`push_subscriptions/${id}-muted`), { type: 'fcm', user_id: id, fcm_token: `${id}-muted`, settings: { tasks: true, taskReminders: false } }],
      [db.doc(`push_subscriptions/${id}-legacy`), { type: 'fcm', user_id: id, fcm_token: `${id}-legacy`, settings: { tasks: false } }]
    ])
  ])
  const messages = []
  const messaging = { send: async payload => { messages.push(payload) } }
  const dispatch = (at = now) => sendDueTaskReminders(db, messaging, at)
  try {
    await Promise.all([...fixtures].map(([ref, data]) => ref.set(data)))
    await dispatch(now - 60_000)
    assert.equal(messages.length, 0)
    await Promise.all([dispatch(), dispatch()])
    assert.deepEqual(messages.map(message => message.token), [second])
    assert.equal((await task.get()).get('reminder_sent_for'), firstReminder)

    const changedReminder = new Date(now).toISOString()
    await task.update({ reminder_at: changedReminder, assigned_to: null })
    await task.update({ deleted_at: changedReminder })
    await dispatch()
    await task.update({ deleted_at: null, is_completed: true })
    await dispatch()
    assert.equal(messages.length, 1)

    await task.update({ is_completed: false })
    await member(second).update({ partnership_id: 'a-different-nest' })
    await dispatch()
    assert.deepEqual(messages.map(message => message.token), [second, first])
    for (const message of messages) {
      assert.equal(message.data.category, 'taskReminders')
      assert.equal(message.data.url, '/tabs/tasks')
      assert.equal(message.data.recipientProfileId, message.token)
      assert.doesNotMatch(JSON.stringify(message.notification), /Private task name/)
    }
  } finally {
    await Promise.allSettled([...fixtures.keys()].map(ref => ref.delete()))
    await deleteApp(app)
  }
})
