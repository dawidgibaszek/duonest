import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keyboardScrollDelta, keyboardViewport } from '../utils/keyboardViewport'

const phone = { restingHeight: 844, layoutHeight: 844, keyboardHeight: null, visual: null }

test('an overlay and a resized WebView leave the same space for the form', () => {
  const expected = { top: 0, height: 484 }
  const visual = { offsetTop: 0, height: 484, scale: 1 }
  assert.deepEqual(keyboardViewport({ ...phone, keyboardHeight: 360 }), expected)
  assert.deepEqual(keyboardViewport({ ...phone, visual }), expected)
  assert.deepEqual(keyboardViewport({ ...phone, layoutHeight: 484 }), expected)
  assert.deepEqual(keyboardViewport({ ...phone, layoutHeight: 484, keyboardHeight: 360, visual }), expected)
})

test('a panned viewport stays anchored above the keyboard and respects height changes', () => {
  const visual = { offsetTop: 42, height: 484, scale: 1 }
  assert.deepEqual(keyboardViewport({ ...phone, visual, keyboardHeight: 360 }), { top: 42, height: 484 })
  assert.deepEqual(keyboardViewport({ ...phone, visual, keyboardHeight: 400 }), { top: 42, height: 444 })
})

test('closing the keyboard, browser chrome and pinch zoom leave the layout alone', () => {
  assert.equal(keyboardViewport(phone), null)
  assert.equal(keyboardViewport({ ...phone, layoutHeight: 800 }), null)
  assert.equal(keyboardViewport({ ...phone, visual: { offsetTop: 10, height: 422, scale: 2 } }), null)
})

test('scrolling in either direction stops once the field is visible', () => {
  const field = { top: 503, bottom: 567, height: 64 }
  assert.equal(keyboardScrollDelta(field, 122, 412), 167)
  assert.equal(keyboardScrollDelta(field, 515, 760), -24)
  assert.equal(keyboardScrollDelta(field, 122, 579), 0)
  assert.equal(keyboardScrollDelta(field, 108, 175), 393.5)
})
