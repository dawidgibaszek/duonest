const { test } = require('node:test')
const assert = require('node:assert/strict')
const { notifyMinigameInvite } = require('../lib/pushCore')
const { isMinigameInviteUrl } = require('../lib/minigameInvite')

test('Minigame push targets the current partner, respects device settings and is claimed once', async () => {
  const invite = { roomId: 'live-room', hostId: 'host', recipientId: 'guest', createdAt: Date.now() }
  const pair = { partner1_id: 'host', partner2_id: 'guest' }
  const sent = []
  const db = {
    collection(path) {
      return {
        doc(id) { return path === 'partnerships' ? pair : invite },
        where(key, operation, profileId) {
          assert.equal(path, 'push_subscriptions')
          assert.deepEqual([key, operation, profileId], ['user_id', '==', 'guest'])
          const docs = ['ios', 'android', 'muted'].map(token => ({
            data: () => ({ fcm_token: token, user_id: profileId, settings: { minigames: token !== 'muted' } })
          }))
          return { get: async () => ({ docs, size: docs.length }) }
        }
      }
    },
    runTransaction: callback => callback({
      getAll: async (...docs) => docs.map(data => ({ get: key => data[key] })),
      update: Object.assign
    })
  }
  const messaging = { send: async payload => { sent.push(payload) } }
  const notify = room => notifyMinigameInvite(db, messaging, 'nest', 'petting', room)

  await notify('old-room')
  pair.partner2_id = 'new-guest'
  await notify(invite.roomId)
  assert.equal(sent.length, 0)
  pair.partner2_id = 'guest'
  await notify(invite.roomId)
  await notify(invite.roomId)
  assert.deepEqual(sent.map(message => message.token), ['ios', 'android'])
  for (const message of sent) {
    assert.equal(message.data.category, 'minigames')
    assert.equal(message.data.recipientProfileId, 'guest')
    assert.equal(message.data.url, '/tabs/tasks?view=pet&game=petting&room=live-room')
    assert.ok(isMinigameInviteUrl(message.data.url))
    assert.equal(message.android.ttl, 120_000)
  }
})
