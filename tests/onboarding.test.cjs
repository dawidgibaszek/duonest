const { test } = require('node:test')
const assert = require('node:assert/strict')
const { origin, demoOnly, login } = require('./demoBrowser.cjs')

// Use the paired emulator fixture. Keep Last.fm credentials and external requests out of the tests.
async function openSetup(t) {
  const page = await login(t, { width: 390, height: 844 })
  await page.waitForURL(/\/(tabs\/nest|onboarding)$/)
  await page.goto(origin + '/onboarding')
  await page.locator('.setup-progress').waitFor()
  return page
}

async function move(page, number) {
  const progress = page.locator('.setup-progress span')
  const current = Number((await progress.innerText()).split(' ')[1])
  const direction = Math.sign(number - current)
  for (let i = current; i !== number; i += direction) {
    const buttons = page.locator('.setup-navigation button')
    await (direction > 0 ? buttons.last() : buttons.first()).click()
    await page.getByText(`Krok ${i + direction} z 6`, { exact: true }).waitFor()
  }
}

async function musicFixture(page, options = {}) {
  const calls = { exchanges: 0, services: [], manual: 0 }
  let connected = false
  let service = 'spotify'
  await page.route('**/api/lastfm/*', route => {
    const req = route.request()
    assert.ok(req.headers().authorization)
    switch (new URL(req.url()).pathname.split('/').pop()) {
      case 'status':
        return route.fulfill({ json: { connection: {
          connected, display_name: connected ? 'demo-login' : null, music_service: service
        } } })
      case 'start':
        return route.fulfill({ json: { authorization_url: 'https://www.last.fm/api/auth/?api_key=demo' } })
      case 'callback':
        assert.equal(req.postDataJSON().token, 'a'.repeat(32))
        calls.exchanges++
        connected = true
        return route.fulfill({ json: { success: true, username: 'demo-login' } })
      case 'connect':
        if (req.postDataJSON().username === 'missing') return route.fulfill({ status: 404 })
        assert.equal(req.postDataJSON().username, 'demo-login')
        calls.manual++
        connected = true
        return route.fulfill({ json: { success: true, username: 'demo-login' } })
      case 'service':
        calls.services.push(req.postDataJSON().service)
        if (options.failFirstSave && calls.services.length === 1) return route.fulfill({ status: 503 })
        service = req.postDataJSON().service
        return route.fulfill({ json: { success: true, service } })
      default:
        return route.abort()
    }
  })
  await page.route('https://www.last.fm/api/auth/**', route => {
    const callback = new URL(new URL(route.request().url()).searchParams.get('cb'))
    assert.equal(callback.origin, origin)
    assert.equal(callback.pathname, '/auth/lastfm/callback')
    assert.match(callback.searchParams.get('state'), /^[a-f0-9]{48}$/)
    if (options.wrongState) callback.searchParams.set('state', 'b'.repeat(48))
    callback.searchParams.set('token', 'a'.repeat(32))
    return route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(callback.href)})</script>` })
  })
  return calls
}

test('Last.fm returns to Music after a slow session restore and retries only the failed service save', demoOnly, async t => {
  const page = await openSetup(t)
  const calls = await musicFixture(page, { failFirstSave: true })
  await move(page, 3)
  await page.getByRole('button', { name: 'Apple Music' }).click()
  await page.route('**/api/account/sync', async route => {
    await new Promise(resolve => setTimeout(resolve, 8200))
    await route.fallback()
  }, { times: 1 })
  await page.getByRole('button', { name: 'Zaloguj przez Last.fm' }).click()
  await page.getByRole('button', { name: 'Ponów próbę' }).click()
  await page.waitForURL(origin + '/onboarding?music=connected')
  await page.locator('.setup-status').getByText(/demo-login/).waitFor()
  assert.equal(await page.locator('.setup-progress span').innerText(), 'Krok 3 z 6')
  assert.equal(await page.locator('.setup-platform[aria-pressed=true]').innerText(), 'Apple Music')
  assert.equal(calls.exchanges, 1)
  assert.deepEqual(calls.services, ['apple_music', 'apple_music'])
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('duonest_current_user'))?.nest_cards?.includes('music'))
  assert.equal(await page.evaluate(() => localStorage.getItem('duonest_lastfm_login') === null), true)
})

test('a mismatched Last.fm return cannot connect an account', demoOnly, async t => {
  const page = await openSetup(t)
  const calls = await musicFixture(page, { wrongState: true })
  await move(page, 3)
  await page.getByRole('button', { name: 'Zaloguj przez Last.fm' }).click()
  await page.getByText('Rozpocznij logowanie do Last.fm ponownie w DuoNest.').waitFor()
  assert.equal(calls.exchanges, 0)
  assert.deepEqual(calls.services, [])
})

test('setup validates the profile, saves tabs, connects manually and finishes without optional permissions', demoOnly, async t => {
  const page = await openSetup(t)
  const calls = await musicFixture(page)
  await move(page, 1)
  const name = page.getByLabel('Imię lub pseudonim')
  const original = await name.inputValue()
  await name.fill('')
  await name.press('Enter')
  await page.getByText('Podaj imię lub pseudonim.').waitFor()
  await name.fill(original)
  await move(page, 2)
  const archive = page.getByRole('button', { name: 'Archiwum rysunków', exact: true })
  const initial = await archive.getAttribute('aria-pressed')
  await archive.click()
  await move(page, 3)
  await move(page, 2)
  assert.notEqual(await archive.getAttribute('aria-pressed'), initial)
  await archive.click()
  await move(page, 3)
  await page.getByRole('button', { name: 'Tidal', exact: true }).click()
  await page.getByRole('button', { name: 'Wpisz login ręcznie' }).click()
  await page.getByLabel('Login Last.fm').fill('missing')
  await page.getByRole('button', { name: 'Połącz Last.fm' }).click()
  await page.getByText('Nie znaleziono takiego konta Last.fm. Sprawdź login.').waitFor()
  assert.equal(calls.services.length, 0)
  await page.getByLabel('Login Last.fm').fill(' demo-login ')
  await page.getByRole('button', { name: 'Połącz Last.fm' }).click()
  await page.locator('.setup-status').getByText(/demo-login/).waitFor()
  await move(page, 4)
  assert.equal(calls.manual, 1)
  assert.deepEqual(calls.services, ['tidal'])
  await move(page, 6)
  assert.equal(await page.locator('.setup-telemetry input:checked').count(), 0)
  await page.getByRole('button', { name: 'Zakończ bez zgody' }).click()
  await page.waitForURL(/\/tabs\/nest(?:\?|$)/)
  assert.ok(await page.evaluate(() => {
    const profile = JSON.parse(localStorage.getItem('duonest_current_user'))
    return profile.onboarding_stage === 'complete' && profile.onboarding_partnership_id === profile.partnership_id
  }))
})
