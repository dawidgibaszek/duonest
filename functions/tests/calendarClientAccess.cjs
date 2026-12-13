const assert = require('node:assert/strict')
const { test } = require('node:test')
const { requireDuoClient } = require('../lib/clientAccess')

test('only GET and HEAD of the subscription feed use link authentication', async t => {
  const previous = process.env.DUO_APP_CHECK_ENFORCE
  t.after(() => {
    if (previous === undefined) delete process.env.DUO_APP_CHECK_ENFORCE
    else process.env.DUO_APP_CHECK_ENFORCE = previous
  })
  process.env.DUO_APP_CHECK_ENFORCE = 'true'
  for (const [method, path, expected] of [
    ['GET', '/api/calendar/feed', 200], ['HEAD', '/api/calendar/feed', 200],
    ['POST', '/api/calendar/feed', 403], ['HEAD', '/api/calendar/subscription', 403],
    ['POST', '/api/calendar/sources', 403]
  ]) {
    let status
    const res = { status(code) { status = code; return this }, json() {} }
    await requireDuoClient({ method, path, get: () => undefined }, res, () => { status = 200 })
    assert.equal(status, expected)
  }
})
