const assert = require('node:assert/strict')
const { test } = require('node:test')
const { getIosUpdateUrl } = require('../lib/appVersion')

test('iOS update without a store destination points to DuoNest', () => {
  assert.equal(getIosUpdateUrl(''), 'https://duonestapp.pl/')
  assert.equal(getIosUpdateUrl('https://apps.apple.com.example.test/app/id123456789'), 'https://duonestapp.pl/')
})

test('iOS update supports explicitly configured App Store and TestFlight destinations', () => {
  const store = 'https://apps.apple.com/pl/app/duonest/id123456789'
  const beta = 'https://testflight.apple.com/join/abcdEF12'
  assert.equal(getIosUpdateUrl(store), store)
  assert.equal(getIosUpdateUrl(beta), beta)
})
