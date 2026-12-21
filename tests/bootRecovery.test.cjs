const { test } = require('node:test')
const assert = require('node:assert/strict')

const { origin, demoOnly, login } = require('./demoBrowser.cjs')

test('startup recovers from a stalled session check without opening the app early', demoOnly, async t => {
  const page = await login(t)
  const destination = /\/(tabs\/nest|onboarding|zasady-spolecznosci)$/
  await page.waitForURL(destination)

  // Simulate a native header lookup hanging before the network receives the abort signal.
  await page.addInitScript(() => {
    const fetch = window.fetch
    window.sessionChecks = 0
    window.fetch = function (input, init) {
      const path = new URL(input.url || input, location.href).pathname
      if (path === '/api/account/sessions' && JSON.parse(init.body).action === 'touch') {
        if (++window.sessionChecks === 1) return new Promise(() => {})
      }
      return fetch.call(window, input, init)
    }
  })
  await page.goto(origin + '/')
  await page.getByRole('button', { name: 'Spróbuj ponownie', exact: true }).waitFor({ timeout: 18000 })
  assert.equal(new URL(page.url()).pathname, '/')
  await page.waitForURL(destination)
  assert.ok(await page.evaluate(() => window.sessionChecks >= 2))
})
