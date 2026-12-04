import assert from 'node:assert/strict'
import { test } from 'node:test'
import { locationExpiry, visibleLocation } from '../utils/duoLocationWindow'

test('location reads use the server expiry for Firestore timestamps and epoch milliseconds', () => {
  const end = 1_800_000_000_000
  assert.equal(locationExpiry({ toMillis: () => end }), end)
  assert.equal(locationExpiry(end), end)
  for (const invalid of [null, undefined, true, String(end), 0, -1, Infinity, NaN, end + 0.1]) {
    assert.equal(locationExpiry(invalid), undefined)
  }
})

test('a map pin disappears exactly when its shared position expires', () => {
  const point = { expires_at: 20_000, captured_at: 19_500 }
  assert.equal(visibleLocation(point, 19_999), point)
  assert.equal(visibleLocation(point, 20_000), null)
  assert.equal(visibleLocation(point, 20_001), null)
  assert.equal(visibleLocation(null, 19_999), null)
})
