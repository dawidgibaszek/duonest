const { test } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { createRequire } = require('node:module')
const routerFile = require.resolve('../lib/adminAccess')
const functionsRequire = createRequire(routerFile)
const express = functionsRequire('express')
const auth = functionsRequire('firebase-admin/auth')
const { createAdminRouter } = require(routerFile)
const { PET_WARDROBE_BUILT_INS } = require('../lib/petWardrobe')

test('wardrobe admin routes require an active administrator session', async t => {
  let accountReads = 0
  t.mock.method(auth, 'getAuth', () => ({
    async verifySessionCookie(token) {
      if (token === 'expired-session') throw Object.assign(new Error(), { code: 'auth/session-cookie-expired' })
      if (token === 'unavailable-session') throw Object.assign(new Error(), { code: 'auth/internal-error' })
      assert.ok(token === 'viewer-session' || token === 'admin-session')
      return {
        uid: token,
        duoAdmin: token === 'admin-session',
        duoAdminViewer: token === 'viewer-session',
        email_verified: true,
        firebase: { sign_in_provider: 'password' },
        exp: 1_900_000_000
      }
    },
    async getUser(uid) {
      return {
        disabled: false,
        emailVerified: true,
        providerData: [{ providerId: 'password' }],
        customClaims: uid === 'admin-session' ? { duoAdmin: true } : { duoAdminViewer: true }
      }
    },
    async listUsers(size, token) {
      assert.equal(size, 200)
      accountReads++
      const start = token ? 20 : 0
      return {
        pageToken: token ? undefined : 'next-firebase-page',
        users: Array.from({ length: token ? 4 : 20 }, (_, i) => ({
          uid: 'account-' + (start + i),
          email: `account-${start + i}@example.test`,
          displayName: 'Łukasz',
          disabled: start + i === 22,
          emailVerified: start + i !== 22,
          passwordHash: 'must not return'
        }))
      }
    }
  }))
  let catalogReads = 0
  const db = {
    collection(name) {
      if (name === 'pet_wardrobe_removals') return { where: () => ({ async get() { return { docs: [] } } }) }
      assert.equal(name, 'pet_wardrobe_catalog')
      catalogReads++
      return { async get() { return { docs: PET_WARDROBE_BUILT_INS.map(item => ({ id: item.id, data: () => item })) } } }
    },
    doc: () => ({ async get() { return { get: () => undefined } } })
  }
  const app = express()
  app.use(express.json())
  app.use('/api/admin', createAdminRouter(db))
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const request = (path, method = 'GET', session = '') => fetch(`http://127.0.0.1:${server.address().port}/api/admin${path}`, {
      method,
      headers: {
        Origin: 'https://duonestapp.pl',
        ...(session ? { Cookie: '__session=' + session } : {})
      }
    })
    assert.equal((await request('/pet-wardrobe')).status, 401)
    assert.equal((await request('/pet-wardrobe', 'GET', 'expired-session')).status, 401)
    assert.equal((await request('/pet-wardrobe', 'GET', 'unavailable-session')).status, 503)
    assert.equal((await request('/pet-food')).status, 401)
    for (const [path, method] of [
      ['/pet-wardrobe', 'GET'], ['/pet-wardrobe/items/beret', 'PUT'],
      ['/pet-wardrobe/items/beret', 'DELETE'], ['/pet-wardrobe/users', 'GET'], ['/pet-wardrobe/pairs', 'GET'],
      ['/pet-wardrobe/grants/all', 'PUT'], ['/pet-wardrobe/grants/filtered', 'PUT'],
      ['/pet-wardrobe/grants?email=user@example.test', 'GET'], ['/pet-wardrobe/grants', 'PUT'],
      ['/pet-food', 'GET'], ['/pet-food/food_test', 'PUT'], ['/pet-food/food_test', 'DELETE']
    ]) {
      assert.equal((await request(path, method, 'viewer-session')).status, 403)
    }
    assert.equal(catalogReads, 0)
    assert.equal(accountReads, 0)
    const catalog = await request('/pet-wardrobe', 'GET', 'admin-session')
    assert.equal(catalog.status, 200)
    assert.equal((await catalog.json()).items.length, 5)
    assert.equal((await request('/pet-wardrobe/grants/all', 'PUT', 'admin-session')).status, 400)
    assert.equal((await request('/pet-wardrobe/grants/filtered', 'PUT', 'admin-session')).status, 400)

    const accounts = async query => request('/pet-wardrobe/users' + query, 'GET', 'admin-session')
    const first = await (await accounts('?q=lukasz')).json()
    assert.equal(first.users.length, 20)
    assert.ok(first.nextCursor)
    assert.ok(first.users.every(user => user.passwordHash === undefined))
    const second = await (await accounts('?q=lukasz&cursor=' + first.nextCursor)).json()
    assert.deepEqual(second.users.map(user => user.uid), ['account-20', 'account-21', 'account-22', 'account-23'])
    assert.equal(second.nextCursor, null)
    const disabled = await (await accounts('?q=account&status=disabled')).json()
    assert.deepEqual(disabled.users.map(user => user.uid), ['account-22'])
    assert.equal((await accounts('?cursor=!invalid')).status, 400)
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
})
