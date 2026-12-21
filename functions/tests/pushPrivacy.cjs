const { test } = require('node:test')
const assert = require('node:assert/strict')
const { handlePushAction } = require('../lib/pushCore')
const { formatPartnerAction } = require('../lib/pushFormatter')

test('push text is independent of private content and preserves category and navigation', () => {
  const privateContent = {
    title: 'Private title',
    titlePl: 'Private meal',
    name: 'Private name',
    message: 'Private message',
    nudge_type: 'anger',
    mood: 'sad',
    note: 'Private note',
    points: 987,
    goalTitle: 'Private savings goal',
    amount: 987,
    newCurrentAmount: 4321,
    target_amount: 54321,
    updates: { title: 'Private update' },
    item: { title: 'Private wish' }
  }
  const cases = [
    ['NUDGE_SEND', 'nudges', 'nest'],
    ['MOOD_UPDATE', 'mood', 'nest'],
    ['SHOPPING_ADD', 'shopping', 'shopping'],
    ['SHOPPING_TOGGLE', 'shopping', 'shopping'],
    ['TASK_ADD', 'tasks', 'tasks'],
    ['TASK_TOGGLE', 'tasks', 'tasks'],
    ['EVENT_ADD', 'calendar', 'calendar'],
    ['EVENT_UPDATE', 'calendar', 'calendar'],
    ['EVENT_TOGGLE_COMPLETED', 'calendar', 'calendar'],
    ['WISHLIST_ADD', 'wishlist', 'wishlist'],
    ['WISHLIST_UPDATE', 'wishlist', 'wishlist'],
    ['WISHLIST_TOGGLE', 'wishlist', 'wishlist'],
    ['MOVIE_ADD', 'wishlist', 'movies'],
    ['MOVIE_UPDATE', 'wishlist', 'movies'],
    ['MOVIE_TOGGLE_WATCHED', 'wishlist', 'movies'],
    ['MILESTONE_CLAIM', 'tasks', 'nest'],
    ['MEAL_ADD', 'meals', 'meals'],
    ['MEAL_UPDATE', 'meals', 'meals'],
    ['MEAL_TOGGLE', 'meals', 'meals'],
    ['SAVINGS_GOAL_ADD', 'savings', 'savings'],
    ['SAVINGS_GOAL_UPDATE', 'savings', 'savings'],
    ['SAVINGS_CONTRIBUTION_ADD', 'savings', 'savings'],
    ['DOODLE_SAVE', 'nudges', 'nest']
  ]
  const flags = { is_completed: true, is_visible_to_partner: true, status: 'watched' }
  for (const [action, category, path] of cases) {
    const formatted = formatPartnerAction(action, { ...flags, ...privateContent })
    assert.deepEqual(formatted, formatPartnerAction(action, { ...flags, amount: 1 }), action)
    assert.deepEqual([formatted.category, formatted.url], [category, `/tabs/${path}`])
  }
  assert.equal(formatPartnerAction('WISHLIST_ADD', { is_visible_to_partner: false }), null)
  assert.equal(formatPartnerAction('WISHLIST_UPDATE', { item: { is_visible_to_partner: false } }), null)
  assert.equal(formatPartnerAction('WISHLIST_TOGGLE', { is_completed: true, is_visible_to_partner: false }), null)
  assert.equal(formatPartnerAction('TASK_TOGGLE', { is_completed: false }), null)
  assert.equal(formatPartnerAction('SAVINGS_CONTRIBUTION_ADD', { amount: 0 }), null)
})

test('test push with caller-provided content still sends a fixed message and route', async () => {
  const sent = []
  const db = { collection: () => ({ where: () => ({
    get: async () => ({
      size: 1,
      docs: [{ data: () => ({ type: 'fcm', user_id: 'profile', fcm_token: 'fixture' }) }]
    })
  }) }) }
  const result = await handlePushAction(db, { send: async payload => sent.push(payload) },
    { uid: 'uid', profileId: 'profile', partnershipId: null }, 'test',
    { title: 'Private title', body: 'Private details', url: '/tabs/nest?note=private' })

  assert.equal(result.body.sentCount, 1)
  assert.deepEqual(sent[0].notification, {
    title: 'Powiadomienie testowe',
    body: 'Powiadomienia z DuoNest działają na tym urządzeniu.'
  })
  assert.deepEqual(sent[0].data, {
    url: '/tabs/nest', category: 'nudges', action: 'TEST', recipientProfileId: 'profile'
  })
})

test('native and web registrations store the separate task reminder preference', async () => {
  const registrations = []
  const db = {
    collection: () => ({ doc: id => ({ id, set: data => registrations.push(data) }) }),
    runTransaction: callback => callback({ set: (_, data) => registrations.push(data) })
  }
  const caller = { uid: 'uid', profileId: 'profile', partnershipId: 'pair' }
  const settings = { taskReminders: false, tasks: true }
  assert.equal((await handlePushAction(db, {}, caller, 'subscribe', {
    fcmToken: 'test-token-for-registration', settings
  })).status, 200)
  assert.equal((await handlePushAction(db, {}, caller, 'subscribe', {
    subscription: { endpoint: 'https://fcm.googleapis.com/test', keys: { p256dh: 'public', auth: 'test' } }, settings
  })).status, 200)
  assert.deepEqual(registrations.map(registration => registration.settings), [settings, settings])
})
