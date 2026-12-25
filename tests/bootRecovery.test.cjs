const { test } = require('node:test')
const assert = require('node:assert/strict')

const { origin, demoOnly, login } = require('./demoBrowser.cjs')
const destination = /\/(tabs\/nest|onboarding|zasady-spolecznosci)$/

async function restoredPage(t) {
  const page = await login(t)
  await page.waitForURL(destination)
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector('.dn-boot:not(.dn-boot-static) .dn-boot-retry')) {
        sessionStorage.setItem('test:recovery-visible', 'yes')
      }
    }).observe(document, { childList: true, subtree: true })
  })
  return page
}

async function assertSilent(page) {
  assert.equal(await page.evaluate(() => sessionStorage.getItem('test:recovery-visible')), null)
}

test('startup recovers from a stalled session check without opening the app early', demoOnly, async t => {
  const page = await restoredPage(t)

  // Simulate a native header lookup hanging before the network receives the abort signal.
  await page.addInitScript(() => {
    const fetch = window.fetch
    window.sessionChecks = 0
    window.fetch = function (input, init) {
      const path = new URL(input.url || input, location.href).pathname
      if (path === '/api/account/sessions' && JSON.parse(init.body).action === 'touch') {
        if (++window.sessionChecks <= 2) return new Promise(() => {})
      }
      return fetch.call(window, input, init)
    }
  })
  await page.goto(origin + '/')
  await page.waitForFunction(() => window.sessionChecks === 2, null, { timeout: 20000 })
  assert.equal(new URL(page.url()).pathname, '/')
  await page.waitForURL(destination)
  assert.ok(await page.evaluate(() => window.sessionChecks >= 3))
  await assertSilent(page)
})

test('connection recovery resumes startup without an action', demoOnly, async t => {
  const page = await restoredPage(t)
  let connected = false
  await page.route('**/api/account/sync', route => connected ? route.fallback() : route.abort('internetdisconnected'))
  const failed = page.waitForEvent('requestfailed', req => req.url().endsWith('/api/account/sync'))
  await page.goto(origin + '/')
  await failed
  await page.context().setOffline(true)
  await page.locator('.offline-screen [role=status]').waitFor({ timeout: 5000 })
  assert.equal(await page.locator('.offline-screen button').count(), 0)
  connected = true
  await page.context().setOffline(false)
  await page.waitForURL(destination)
  await assertSilent(page)
})

test('a session discarded by Firebase at startup leaves no stale profile', demoOnly, async t => {
  const page = await restoredPage(t)
  await page.route('**/accounts:lookup*', route =>
    route.fulfill({ status: 400, json: { error: { code: 400, message: 'USER_DISABLED' } } }))
  await page.goto(origin + '/')
  await page.waitForURL(origin + '/welcome', { timeout: 8000 })
  await page.locator('.toast-message').getByText('Sesja wygasła').waitFor({ timeout: 5000 })
  assert.equal(await page.evaluate(() => localStorage.getItem('duonest_current_user')), null)
  await assertSilent(page)
})

test('a temporary error and a rejected cached token recover without signing out', demoOnly, async t => {
  const page = await restoredPage(t)
  let checks = 0
  await page.route('**/api/account/sync', route => {
    if (++checks > 2) return route.fallback()
    return route.fulfill({ status: checks === 1 ? 503 : 401, json: { error: 'temporary' } })
  })
  await page.goto(origin + '/')
  await page.waitForURL(destination)
  assert.ok(checks >= 3)
  await assertSilent(page)
})

for (const reason of ['account_session_ended', 'rejected_token']) {
  test(`startup clears the session and shows one notice for ${reason}`, demoOnly, async t => {
    const page = await restoredPage(t)
    let checks = 0
    const ended = reason === 'account_session_ended'
    await page.route(ended ? '**/api/account/sessions' : '**/api/account/sync', route => {
      if (ended && route.request().postDataJSON().action !== 'touch') return route.fallback()
      checks++
      return route.fulfill({ status: ended ? 403 : 401, json: { error: reason } })
    })
    await page.goto(origin + '/')
    await page.waitForURL(origin + '/welcome')
    await page.locator('.toast-message').getByText('Sesja wygasła').waitFor({ timeout: 5000 })
    assert.equal(checks, ended ? 1 : 2)
    assert.equal(await page.evaluate(() => localStorage.getItem('duonest_current_user') === null &&
      localStorage.getItem('duonest_partnership') === null), true)
    await assertSilent(page)
    await page.goto(origin + '/')
    await page.waitForURL(origin + '/welcome')
    assert.equal(await page.locator('.toast-message').count(), 0)
    assert.equal(checks, ended ? 1 : 2)
  })
}

test('an unsupported client still offers a way out of startup', demoOnly, async t => {
  const page = await restoredPage(t)
  await page.route('**/api/account/sessions', route =>
    route.fulfill({ status: 403, json: { error: 'unauthorized_app' } }), { times: 1 })
  await page.goto(origin + '/')
  await page.getByRole('button', { name: 'Spróbuj ponownie', exact: true }).click({ timeout: 8000 })
  await page.waitForURL(destination)
})

test('terms allow manual logout without an expiry notice and login reports bad credentials', demoOnly, async t => {
  const page = await restoredPage(t)
  await page.route('**/api/community', route => {
    assert.equal(route.request().postDataJSON().action, 'terms')
    return route.fulfill({ json: { accepted: false, version: 1 } })
  })
  await page.goto(origin + '/')
  await page.waitForURL(origin + '/zasady-spolecznosci')
  const submit = page.locator('.dn-auth-form button[type=submit]')
  assert.ok(await submit.isDisabled())
  await page.getByRole('checkbox').check()
  assert.ok(await submit.isEnabled())
  await page.getByRole('button', { name: 'Wyloguj się', exact: true }).click()
  await page.waitForURL(origin + '/welcome')
  await page.getByRole('button', { name: 'Mam już konto' }).click()
  assert.equal(await page.locator('.toast-message').count(), 0)
  await page.locator('input[type=email]').fill('invalid@example.invalid')
  await page.locator('input[type=password]').fill('wrong-password')
  await page.locator('.submit-btn').click()
  await page.locator('.toast-message').getByText('Błąd logowania').waitFor({ timeout: 5000 })
  assert.equal(new URL(page.url()).pathname, '/login')
  await assertSilent(page)
})
