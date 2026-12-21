const assert = require('node:assert/strict')
const { test } = require('node:test')
const dns = require('node:dns/promises')
const { fetchPublicUrl, readLimitedResponseText } = require('../lib/safeExternalFetch')

test('reads mixed-width UTF-8 characters split across chunks within the byte limit', async () => {
  const bytes = new TextEncoder().encode('Żółć')
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, 3))
      controller.enqueue(bytes.slice(3))
      controller.close()
    }
  }))
  assert.equal(await readLimitedResponseText(response, bytes.length), 'Żółć')
})

test('cancels the response when decoded bytes exceed the limit without a content length', async () => {
  let canceled = false
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(8))
      controller.enqueue(new Uint8Array(8))
    },
    cancel() {
      canceled = true
    }
  }))
  await assert.rejects(readLimitedResponseText(response, 12), /przekracza dozwolony rozmiar/)
  assert.equal(canceled, true)
})

test('includes DNS lookup in the request deadline', async t => {
  const lookup = t.mock.method(dns, 'lookup', () => new Promise(() => {}))
  await assert.rejects(fetchPublicUrl('https://publisher.example', { timeoutMs: 20 }), { name: 'TimeoutError' })
  assert.equal(lookup.mock.callCount(), 1)
})
