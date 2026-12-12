const { test } = require('node:test')
const assert = require('node:assert/strict')

// Run with the demo-duonest dev server and scripts/seed-dev-firebase.ts fixtures.
const origin = process.env.DUONEST_BOOT_TEST_URL
const local = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin || '')

test('startup recovers from a stalled session check without opening the app early', {
  skip: !local && 'Set DUONEST_BOOT_TEST_URL to a local emulator-backed dev server'
}, async t => {
  const { chromium } = require('../tools/agent/browser-mcp/node_modules/playwright')
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ serviceWorkers: 'block' })
  await page.route('**/*', route => {
    const host = new URL(route.request().url()).hostname
    return ['localhost', '127.0.0.1', '[::1]'].includes(host) ? route.continue() : route.abort()
  })
  await page.goto(origin + '/login')
  await page.locator('input[type=email]').fill('test@test.pl')
  await page.locator('input[type=password]').fill('test123')
  await page.locator('.submit-btn').click()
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
