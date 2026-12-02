const { test } = require('node:test')
const assert = require('node:assert/strict')
const { handlePushAction, notifyDailyDoodleWidgets } = require('../lib/pushCore')

test('ending a live drawing sends a silent push to both native platforms', async () => {
  const { db, messaging, sent } = pushFixture(false)
  await handlePushAction(db, messaging,
    { profileId: 'mine', partnershipId: 'nest', name: 'Alex' }, 'send', { action: 'DOODLE_DRAWING_STOP' })

  assert.equal(sent.length, 2)
  const ios = sent.find(message => message.token === 'ios')
  const android = sent.find(message => message.token === 'android')
  for (const message of [ios, android]) {
    assert.deepEqual(message.data, {
      widget: 'doodle', action: 'DOODLE_DRAWING_STOP', senderName: 'Alex', recipientProfileId: 'partner'
    })
    assert.equal(message.notification, undefined)
  }
  assert.equal(ios.apns.headers['apns-push-type'], 'background')
  assert.equal(ios.apns.payload.aps.contentAvailable, true)
  assert.equal(android.android.priority, 'high')
})

function pushFixture(enabled = true, settings = {}) {
  const sent = []
  const recipients = []
  const db = { collection: name => {
    if (name === 'partnerships') {
      return { doc: () => ({ get: async () => ({ data: () => ({ partner1_id: 'mine', partner2_id: 'partner' }) }) }) }
    }
    return { where: (key, op, value) => {
      assert.deepEqual([key, op, value], ['user_id', '==', 'partner'])
      recipients.push(name)
      const docs = name === 'widget_push_tokens' ? [] : ['android', 'ios'].map(platform => ({
        data: () => ({ user_id: value, platform, type: 'fcm', fcm_token: platform, enabled, settings })
      }))
      return { get: async () => ({ docs, size: docs.length }) }
    } }
  } }
  return { db, sent, recipients, messaging: { send: async message => { sent.push(message) } } }
}

test('personal drawing updates and clears wake only the recipient with no stable document ID', async () => {
  const { db, sent, recipients, messaging } = pushFixture(false)
  await notifyDailyDoodleWidgets(db, messaging, 'nest', 'outsider', '', true)
  assert.deepEqual(recipients, [])

  for (const hasStrokes of [true, true, false]) {
    await notifyDailyDoodleWidgets(db, messaging, 'nest', 'mine', 'Alex', hasStrokes)
  }
  assert.equal(recipients.filter(name => name === 'widget_push_tokens').length, 3)
  for (const platform of ['android', 'ios']) {
    const messages = sent.filter(message => message.token === platform)
    assert.deepEqual(messages.map(message => message.data), ['DOODLE_SAVE', 'DOODLE_SAVE', 'DOODLE_CLEAR'].map(action => ({
      widget: 'doodle', action, senderName: 'Alex', recipientProfileId: 'partner'
    })))
    assert.ok(messages.every(message => message.notification === undefined))
  }
})

test('personal completion sends only a visible alert and old save payloads still wake Android', async () => {
  const { db, messaging, sent } = pushFixture()
  const caller = { profileId: 'mine', partnershipId: 'nest', name: 'Alex' }
  const complete = payload => handlePushAction(db, messaging, caller, 'send', { action: 'DOODLE_SAVE', payload })

  await complete({})
  assert.equal(sent.length, 2)
  assert.ok(sent.every(message => message.notification?.title === 'Nowy rysunek' && !message.data.doodleId))

  sent.length = 0
  await complete({ doodleId: 'doodle_legacy' })
  const silent = sent.filter(message => !message.notification)
  assert.equal(sent.filter(message => message.notification).length, 2)
  assert.equal(silent.length, 1)
  assert.equal(silent[0].token, 'android')
  assert.equal(silent[0].data.doodleId, 'doodle_legacy')
})

test('sharing a nonempty drawing alerts the partner and respects muted notifications', async () => {
  for (const muted of [false, true]) {
    const { db, sent, messaging } = pushFixture(true, { nudges: !muted })
    await notifyDailyDoodleWidgets(db, messaging, 'nest', 'mine', 'Alex', true, true)
    await notifyDailyDoodleWidgets(db, messaging, 'nest', 'mine', 'Alex', false, false)
    const alerts = sent.filter(message => message.notification)
    assert.equal(alerts.length, muted ? 0 : 2)
    assert.equal(sent.filter(message => !message.notification).length, 4)
    for (const message of alerts) {
      assert.deepEqual(message.notification, { title: 'Nowy rysunek', body: 'Zobacz w Gniazdku.' })
      assert.deepEqual(message.data, {
        url: '/tabs/nest', category: 'nudges', action: 'DOODLE_SAVE', recipientProfileId: 'partner'
      })
    }
  }
})
