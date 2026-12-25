const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createServer } = require('node:http')
const { once } = require('node:events')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore } = require('firebase-admin/firestore')

test('Last.fm API binds both secrets and supports native sign-in and manual connection', async t => {
  process.env.GCLOUD_PROJECT = 'demo-duonest'
  process.env.DUO_LOCATION_HISTORY_ENABLED = 'false'
  process.env.DUO_APP_CHECK_ENFORCE = 'false'
  process.env.DUO_APP_CHECK_MONITOR = 'false'
  delete process.env.LASTFM_API_KEY
  delete process.env.LASTFM_SHARED_SECRET
  const { api } = require('../lib/index.js')
  const bindings = api.__endpoint.secretEnvironmentVariables.map(({ key }) => key)
  assert.ok(bindings.includes('LASTFM_API_KEY'))
  assert.ok(bindings.includes('LASTFM_SHARED_SECRET'))

  t.mock.method(getAuth(), 'verifyIdToken', async () => ({ uid: 'demo-user' }))
  t.mock.method(require('../lib/duoAccount.js'), 'resolveCallerProfile', async () => ({ id: 'demo-profile' }))
  const records = new Map()
  t.mock.method(getFirestore(), 'collection', name => ({
    doc: id => ({
      get: async () => ({ data: () => records.get(`${name}/${id}`) }),
      set: async data => records.set(`${name}/${id}`, data)
    })
  }))
  const server = createServer(api).listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const localFetch = global.fetch
  const request = (action, body, authenticated = true) => localFetch(
    `http://127.0.0.1:${server.address().port}/api/lastfm/${action}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(authenticated && { Authorization: 'Bearer demo' }) },
      body: JSON.stringify(body)
    })
  const methods = []
  t.mock.method(global, 'fetch', async url => {
    const params = new URL(url).searchParams
    methods.push(params.get('method'))
    assert.equal(params.get('api_key'), 'demo-key')
    if (params.get('user') === 'offline') throw new Error('offline')
    if (params.get('user') === 'unknown') return Response.json({ error: 6 }, { status: 400 })
    if (params.get('user') === 'busy') return Response.json({ error: 29 }, { status: 429 })
    if (params.get('method') === 'auth.getSession') {
      assert.match(params.get('api_sig'), /^[a-f0-9]{32}$/)
      return Response.json({ session: { name: 'demo-login', key: 'demo-session' } })
    }
    return Response.json({ user: { name: 'demo-manual' } })
  })

  assert.equal((await request('start', undefined, false)).status, 401)
  assert.equal((await request('connect', { username: 'demo-manual' }, false)).status, 401)
  assert.equal((await request('start')).status, 503)
  assert.equal((await request('connect', { username: 'demo-manual' })).status, 503)
  process.env.LASTFM_API_KEY = 'local'
  process.env.LASTFM_SHARED_SECRET = 'local'
  assert.equal((await request('connect', { username: 'demo-manual' })).status, 503)
  assert.equal(records.size, 0)
  process.env.LASTFM_API_KEY = 'demo-key'
  assert.equal((await request('start')).status, 503)
  assert.equal((await request('connect', { username: 'demo-manual' })).status, 200)
  assert.equal(records.get('music_connections/demo-profile').service_username, 'demo-manual')
  process.env.LASTFM_SHARED_SECRET = 'demo-secret'
  const start = await request('start')
  assert.equal(start.status, 200)
  const url = new URL((await start.json()).authorization_url)
  assert.equal(url.origin + url.pathname, 'https://www.last.fm/api/auth/')
  assert.equal(url.searchParams.get('api_key'), 'demo-key')
  assert.equal((await request('callback', { token: 'a'.repeat(32) })).status, 200)
  assert.equal(records.get('music_connections/demo-profile').service_username, 'demo-login')
  assert.deepEqual(methods, ['user.getinfo', 'user.getrecenttracks', 'auth.getSession'])
  for (const [username, expected] of [['offline', 503], ['unknown', 404], ['busy', 503], ['another-account', 503]]) {
    assert.equal((await request('connect', { username })).status, expected)
    assert.equal(records.get('music_connections/demo-profile').service_username, 'demo-login')
  }
})
