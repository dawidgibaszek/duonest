const assert = require('node:assert/strict')
const { test } = require('node:test')
const dns = require('node:dns/promises')
const undici = require('undici')
const { normalizeCalendarUrl, downloadCalendar } = require('../lib/calendarDownload')
const { DuoDataError } = require('../lib/partnershipAccess')

const link = 'https://plans.example.edu/feed?key=synthetic-token'
const text = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n'
const publicAddress = { address: '93.184.216.34', family: 4 }
const timestamp = 'Sun, 13 Dec 2026 10:00:00 GMT'
function mockFeed(t, respond, addresses = [publicAddress]) {
  const lookup = t.mock.method(dns, 'lookup', async () => addresses)
  const fetch = t.mock.method(undici, 'fetch', respond)
  return { lookup, fetch }
}

test('normalizes webcal links, keeps signed queries and rejects non-public or credentialed URLs', () => {
  assert.equal(normalizeCalendarUrl('  WebCal://PLANS.example.edu:443/feed?key=synthetic-token#ignored  '), link)
  assert.equal(normalizeCalendarUrl(link + '&a=%2B%2F'), link + '&a=%2B%2F')
  for (const value of [
    null, {}, 'about:blank', 'https://', 'http://plans.example.edu', 'webcal://localhost',
    'https://host.local', 'https://metadata.google.internal', 'https://127.0.0.1/', 'https://[::1]/',
    'https://0x7f000001', 'https://user:pass@plans.example.edu', 'https://plans.example.edu:8080',
    'https://example.edu\\other', 'https://example.edu/\r\nX-Test: value', link + 'a'.repeat(4096)
  ]) {
    assert.throws(() => normalizeCalendarUrl(value), err => err instanceof DuoDataError && err.status === 400)
  }
})

test('rejects mixed DNS responses before any request', async t => {
  const { fetch } = mockFeed(t, async () => new Response(text), [
    publicAddress, { address: 'fd00::1', family: 6 }
  ])
  await assert.rejects(downloadCalendar(link), { status: 502 })
  assert.equal(fetch.mock.callCount(), 0)
})

test('pins the public answer, sends only valid cache headers and updates validators after a 304', async t => {
  const agent = t.mock.method(undici, 'Agent')
  const { fetch, lookup } = mockFeed(t, async () => new Response(null, { status: 304, headers: { ETag: 'W/"v2"' } }))
  const data = await downloadCalendar(link, { etag: '"v1"', lastModified: timestamp })
  assert.deepEqual(data, { text: null, etag: 'W/"v2"', lastModified: timestamp })
  const [url, options] = fetch.mock.calls[0].arguments
  assert.equal(url.href, link)
  assert.equal(options.redirect, 'manual')
  assert.equal(options.headers['If-None-Match'], '"v1"')
  assert.equal(options.headers['If-Modified-Since'], timestamp)
  const pinned = agent.mock.calls[0].arguments[0].connect.lookup
  pinned(url.hostname, { all: true }, (error, records) => {
    assert.ifError(error)
    assert.deepEqual(records, [publicAddress])
  })
  assert.equal(lookup.mock.callCount(), 1)
})

test('a fresh snapshot replaces old validators and ignores invalid headers', async t => {
  const { fetch } = mockFeed(t, async () => new Response(text, {
    headers: { ETag: '"v3"', 'Last-Modified': 'invalid date' }
  }))
  const data = await downloadCalendar(link, { etag: '"fake"\r\nX-Test: bad', lastModified: timestamp })
  assert.deepEqual(data, { text, etag: '"v3"' })
  assert.equal(fetch.mock.calls[0].arguments[1].headers['If-None-Match'], undefined)
})

test('rejects redirects, unexpected 304, partial, HTML, oversized and failed responses without disclosing secrets', async t => {
  const responses = [
    () => new Response(null, { status: 302, headers: { Location: 'https://next.example.edu/' } }),
    () => new Response(null, { status: 304 }),
    () => new Response(text, { status: 206 }),
    () => new Response('<html>login</html>'),
    () => new Response(text, { headers: { 'Content-Length': '3000000' } }),
    () => new Response(text + 'x'.repeat(2 * 1024 * 1024)),
    () => { throw new Error(link) }
  ]
  let i = 0
  const { fetch } = mockFeed(t, async () => responses[i++]())
  for (const _ of responses) {
    await assert.rejects(downloadCalendar(link), err => {
      assert.equal(err.status, 502)
      assert.doesNotMatch(err.stack, /synthetic-token|plans\.example\.edu/)
      return true
    })
  }
  assert.equal(fetch.mock.callCount(), responses.length)
})
