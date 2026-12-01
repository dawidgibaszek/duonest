const assert = require('node:assert/strict')
const { test } = require('node:test')
const { actionUrl, requestPasswordReset, sendVerificationEmail } = require('../lib/authEmails.js')
const { forwardEmailAction, returnFromLastFm } = require('../lib/webHandoffs.js')

function assertTextContrast(foreground, background) {
  function luminance(hex) {
    const [r, g, b] = hex.slice(1).match(/../g).map(pair => {
      const channel = parseInt(pair, 16) / 255
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const [dark, light] = [foreground, background].map(luminance).sort((a, b) => a - b)
  const contrast = (light + 0.05) / (dark + 0.05)
  assert.ok(contrast >= 4.5, `${foreground} on ${background}: ${contrast.toFixed(2)}:1`)
}

function checkEmailColors(html) {
  // Read the table cell behind the link, as Outlook paints the CTA from bgcolor.
  const swatch = /<td bgcolor="(#[\da-f]{6})"[^>]*>\s*<a\b[^>]*style="[^"]*?;color:(#[\da-f]{6});/i.exec(html)
  assert.ok(swatch, 'expected a table-backed CTA with an explicit text color')
  assert.equal(swatch[1], '#fbd3e7')
  assertTextContrast(swatch[2], swatch[1])
  assert.match(html, /<table\b[^>]*bgcolor="#fff1f7"/)
  assert.match(html, /<td bgcolor="#fce1ee"/)
}

function response() {
  return {
    statusCode: 200,
    body: null,
    set() { return this },
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; return this },
    redirect(location) { this.location = location; return this },
    type() { return this },
    send(body) { this.body = body; return this }
  }
}

function database() {
  const documents = new Map()
  return {
    collection() { return { doc(id) { return { id } } } },
    runTransaction(callback) {
      return callback({
        async get(ref) { return { get(field) { return documents.get(ref.id)?.[field] } } },
        set(ref, value) { documents.set(ref.id, value) }
      })
    }
  }
}

test('Firebase action codes lead to the app handler', () => {
  const firebaseLink = 'https://duonest-38dc2.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=abc123&apiKey=public'
  assert.equal(actionUrl(firebaseLink, 'verifyEmail'), 'https://duonestapp.pl/auth/action?mode=verifyEmail&oobCode=abc123')
  assert.throws(() => actionUrl(firebaseLink, 'resetPassword'))
})

test('Hosting forwards email actions to the managed Auth handler without a mobile bundle', () => {
  const res = response()
  forwardEmailAction({ path: '/auth/action', query: { mode: 'verifyEmail', oobCode: 'a+b' } }, res)
  const url = new URL(res.location)
  assert.equal(url.origin + url.pathname, 'https://duonest-38dc2.firebaseapp.com/__/auth/action')
  assert.equal(url.searchParams.get('mode'), 'verifyEmail')
  assert.equal(url.searchParams.get('oobCode'), 'a+b')

  const legacy = response()
  forwardEmailAction({ path: '/reset-password', query: { oobCode: 'reset' } }, legacy)
  assert.equal(new URL(legacy.location).searchParams.get('mode'), 'resetPassword')
  assert.equal(forwardEmailAction({ path: '/verified', query: {} }, response()).location, '/')
})

test('Last.fm exposes only a validated native app handoff', () => {
  const query = { native: '1', state: 'a'.repeat(48), token: 'b'.repeat(32) }
  const { body } = returnFromLastFm({ query }, response())
  const cta = /\ba\s*\{[^}]*background:\s*(#[\da-f]{6});\s*color:\s*(#[\da-f]{6})/i.exec(body)
  const pressed = /a:active\s*\{[^}]*background:\s*(#[\da-f]{6})/i.exec(body)
  assert.ok(cta && pressed, 'expected styled normal and pressed links')
  assertTextContrast(cta[2], cta[1])
  assertTextContrast(cta[2], pressed[1])
  assert.ok(body.includes(`href="com.belka.duonest://lastfm/callback?state=${query.state}&amp;token=${query.token}"`))
  assert.equal(returnFromLastFm({ query: { ...query, token: '"onclick="' } }, response()).location, '/')
})

test('verification email uses the local template and applies a cooldown', async () => {
  const originalFetch = global.fetch
  const originalKey = process.env.RESEND_API_KEY
  const sent = []
  process.env.RESEND_API_KEY = 'test-key'
  global.fetch = async (_url, options) => {
    sent.push(JSON.parse(options.body))
    return { ok: true }
  }
  try {
    const auth = {
      async getUser() { return { email: 'person@example.com', emailVerified: false, disabled: false } },
      async generateEmailVerificationLink() {
        return 'https://duonest-38dc2.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=verify123'
      }
    }
    const db = database()
    const first = response()
    await sendVerificationEmail(auth, db, 'user-1', first)
    assert.equal(first.statusCode, 200)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].from, 'DuoNest <noreply@duonestapp.pl>')
    checkEmailColors(sent[0].html)
    assert.match(sent[0].html, /https:\/\/duonestapp\.pl\/auth\/action\?mode=verifyEmail&amp;oobCode=verify123/)
    assert.doesNotMatch(sent[0].html, /%LINK%|%EMAIL%/)
    const second = response()
    await sendVerificationEmail(auth, db, 'user-1', second)
    assert.equal(second.statusCode, 429)
    assert.equal(sent.length, 1)
  } finally {
    global.fetch = originalFetch
    if (originalKey === undefined) delete process.env.RESEND_API_KEY
    else process.env.RESEND_API_KEY = originalKey
  }
})

test('password reset hides whether the account exists', async () => {
  const originalFetch = global.fetch
  const originalKey = process.env.RESEND_API_KEY
  const sent = []
  process.env.RESEND_API_KEY = 'test-key'
  global.fetch = async (_url, options) => {
    sent.push(JSON.parse(options.body))
    return { ok: true }
  }
  try {
    const auth = {
      async getUserByEmail(email) {
        if (email === 'missing@example.com') throw Object.assign(new Error('Not found'), { code: 'auth/user-not-found' })
        return { email, disabled: false }
      },
      async generatePasswordResetLink() {
        return 'https://duonest-38dc2.firebaseapp.com/__/auth/action?mode=resetPassword&oobCode=reset123'
      }
    }
    const db = database()
    const missing = response()
    await requestPasswordReset(auth, db, { body: { email: 'missing@example.com' } }, missing)
    const existing = response()
    await requestPasswordReset(auth, db, { body: { email: 'person@example.com' } }, existing)
    assert.deepEqual(missing.body, existing.body)
    assert.equal(sent.length, 1)
    checkEmailColors(sent[0].html)
    assert.match(sent[0].html, /duonestapp\.pl\/auth\/action\?mode=resetPassword/)
  } finally {
    global.fetch = originalFetch
    if (originalKey === undefined) delete process.env.RESEND_API_KEY
    else process.env.RESEND_API_KEY = originalKey
  }
})
