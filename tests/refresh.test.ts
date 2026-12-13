import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ionRefresh } from '../utils/ionRefresh'
import { onVisibleOrOnline } from '../utils/onVisibleOrOnline'

test('resuming a visible page or reconnecting refreshes only while subscribed', t => {
  const page = Object.assign(new EventTarget(), { hidden: true })
  const windowTarget = new EventTarget()
  Object.assign(globalThis, { document: page, window: windowTarget })
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'window')
  })
  let calls = 0
  const stop = onVisibleOrOnline(() => { calls++ })
  windowTarget.dispatchEvent(new Event('online'))
  page.dispatchEvent(new Event('visibilitychange'))
  assert.equal(calls, 0)
  page.hidden = false
  page.dispatchEvent(new Event('visibilitychange'))
  windowTarget.dispatchEvent(new Event('online'))
  assert.equal(calls, 2)
  stop()
  page.dispatchEvent(new Event('visibilitychange'))
  windowTarget.dispatchEvent(new Event('online'))
  assert.equal(calls, 2)
})

test('pull to refresh completes exactly once on success and on failure', async () => {
  let completed = 0
  const event = { detail: { complete: () => { completed++ } } } as Parameters<ReturnType<typeof ionRefresh>>[0]
  await ionRefresh(async () => { assert.equal(completed, 0) })(event)
  assert.equal(completed, 1)
  await assert.rejects(ionRefresh(async () => { throw new Error('offline') })(event), /offline/)
  assert.equal(completed, 2)
})
