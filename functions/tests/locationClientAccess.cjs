const assert = require('node:assert/strict')
const { test } = require('node:test')
const appCheck = require('firebase-admin/app-check')
const { requireDuoClient } = require('../lib/clientAccess')

test('location verifies native App Check with global enforcement and monitoring disabled', async t => {
  const keys = ['DUO_APP_CHECK_ENFORCE', 'DUO_APP_CHECK_MONITOR']
  const previous = keys.map(key => process.env[key])
  for (const key of keys) delete process.env[key]
  t.after(() => keys.forEach((key, index) => {
    if (previous[index] === undefined) delete process.env[key]
    else process.env[key] = previous[index]
  }))

  const verifyToken = t.mock.fn(async () => ({ appId: '1:273218538953:android:a3688a7d49847f3a66ec18' }))
  t.mock.method(appCheck, 'getAppCheck', () => ({ verifyToken }))
  for (const path of ['/api/location/history', '/api/location/sharing', '/api/account/sync']) {
    const res = { locals: {} }
    const next = t.mock.fn()
    await requireDuoClient({ method: 'POST', path, get: () => 'synthetic-attestation' }, res, next)
    assert.equal(next.mock.callCount(), 1)
    assert.equal(res.locals.duoPlatform, path.startsWith('/api/location/') ? 'android' : undefined)
  }
  assert.equal(verifyToken.mock.callCount(), 2)
})
