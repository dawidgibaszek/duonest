const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { initializeApp, deleteApp } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')
const { rateLimit } = require('../lib/rateLimit')

test('two instances share the limit per user and action and return a retry window', {
  skip: !/^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') && 'Requires Firestore emulator'
}, async () => {
  const uid = randomUUID()
  const app = initializeApp({ projectId: 'demo-duonest-rate-limit' }, uid)
  const db = getFirestore(app)
  const call = async (scope, account) => {
    const headers = {}
    const res = {
      set(name, value) { headers[name] = value },
      status(code) { this.code = code; return this },
      json(body) { this.body = body }
    }
    await rateLimit(db, scope, 1, 'limited')({ user: { uid: account } }, res, () => { res.code = 200 })
    return { ...res, headers }
  }
  try {
    const results = await Promise.all([call('avatar', uid), call('avatar', uid)])
    assert.deepEqual(results.map(r => r.code).sort(), [200, 429])
    const blocked = results.find(r => r.code === 429)
    assert.equal(blocked.body.error, 'limited')
    assert.ok(Number(blocked.headers['Retry-After']) > 0 && Number(blocked.headers['Retry-After']) <= 60)
    assert.equal((await call('diagnostics', uid)).code, 200)
    assert.equal((await call('avatar', randomUUID())).code, 200)
  } finally {
    await deleteApp(app)
  }
})
