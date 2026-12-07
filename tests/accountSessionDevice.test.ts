import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeAccountSessionDevice } from '../utils/duoAccountSessionDevice'

const iPhoneUA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
const androidUA = 'Mozilla/5.0 (Linux; Android 15; Pixel 7 Build/AP3A) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36'

test('a desktop platform wins over a mobile User-Agent in device emulation', () => {
  const laptop = { userAgent: iPhoneUA, platform: 'Win32', vendor: 'Google Inc.', maxTouchPoints: 1 }
  assert.deepEqual(describeAccountSessionDevice(laptop, 'web'), {
    name: 'Przeglądarka · Windows', kind: 'computer'
  })
  assert.deepEqual(describeAccountSessionDevice({
    ...laptop,
    userAgent: androidUA,
    platform: '',
    userAgentData: { platform: 'Windows', brands: [{ brand: 'Google Chrome' }] }
  }, 'web'), { name: 'Google Chrome · Windows', kind: 'computer' })
})

test('keeps recognized mobile devices and distinguishes iPad desktop browsing from macOS', () => {
  const apple = { userAgent: iPhoneUA, platform: 'iPhone', vendor: 'Apple Computer, Inc.', maxTouchPoints: 5 }
  assert.deepEqual(describeAccountSessionDevice(apple, 'web'), { name: 'iPhone', kind: 'phone' })
  const mac = { ...apple, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Safari/605.1.15', platform: 'MacIntel' }
  assert.deepEqual(describeAccountSessionDevice(mac, 'web'), { name: 'iPad', kind: 'tablet' })
  assert.deepEqual(describeAccountSessionDevice({ ...mac, maxTouchPoints: 0 }, 'web'), { name: 'Safari · macOS', kind: 'computer' })
  const android = { userAgent: androidUA, platform: 'Linux armv8l', vendor: 'Google Inc.', maxTouchPoints: 5 }
  assert.deepEqual(describeAccountSessionDevice(android, 'web'), { name: 'Pixel 7', kind: 'phone' })
})
