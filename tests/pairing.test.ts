import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pairingInput } from '../utils/pairing'
import { withDeadline } from '../utils/asyncDeadline'

test('manual entry accepts the displayed code, spaces and an older client prefix', () => {
  for (const raw of ['8K4P2QZ', ' 8k4 p2qz ', 'dn-8K4P2QZ', 'DN8K4P2QZ']) {
    assert.equal(pairingInput(raw), '8K4P2QZ')
  }
  assert.equal(pairingInput('DN23ABC'), 'DN23ABC')
})

test('malformed codes cannot consume pairing attempts', () => {
  for (const raw of ['', 'A@B.COM', 'ABCD', 'ABCDEFGH', 'DN-1234', 'AB01IOZ', 'https://example.test/8K4P2QZ']) {
    assert.equal(pairingInput(raw), '')
  }
})

test('a stalled token or header lookup times out and cannot send a late request', async () => {
  let signal: AbortSignal | undefined
  await assert.rejects(withDeadline(10, async request => {
    signal = request
    return new Promise<never>(() => {})
  }), { name: 'TimeoutError' })
  assert.ok(signal?.aborted)
})

test('completed requests retain the response and clear the deadline', async () => {
  const controller = new AbortController()
  assert.equal(await withDeadline(10, async () => 'ok', controller), 'ok')
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(controller.signal.aborted, false)
})
