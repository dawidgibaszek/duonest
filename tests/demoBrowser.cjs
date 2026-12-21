const origin = process.env.DUONEST_BOOT_TEST_URL
const local = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin || '')
const demoOnly = { skip: !local && 'Set DUONEST_BOOT_TEST_URL to a local emulator-backed dev server' }

// Use only with the demo-duonest dev server and scripts/seed-dev-firebase.ts fixtures.
async function login(t, viewport) {
  if (!local) throw new Error('Expected a local dev server')
  const { chromium } = require('../tools/agent/browser-mcp/node_modules/playwright')
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ serviceWorkers: 'block', viewport })
  await page.route('**/*', route => {
    const host = new URL(route.request().url()).hostname
    return ['localhost', '127.0.0.1', '[::1]'].includes(host) ? route.continue() : route.abort()
  })
  await page.goto(origin + '/login')
  await page.locator('input[type=email]').fill('test@test.pl')
  await page.locator('input[type=password]').fill('test123')
  await page.locator('.submit-btn').click()
  return page
}

module.exports = { origin, demoOnly, login }
