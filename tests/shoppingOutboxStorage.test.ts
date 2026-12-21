import assert from 'node:assert/strict'
import { test } from 'node:test'
import { purgeShoppingOutboxes, shoppingOutboxStorageKey } from '../utils/shoppingOutboxStorage'

const key = (uid: string, pid: string, profileId: string) => shoppingOutboxStorageKey(JSON.stringify([uid, pid, profileId]))

function localStorageFixture(initialKeys: string[]) {
  const keys = new Set(initialKeys)
  return {
    keys,
    get length() { return keys.size },
    key(index: number) { return [...keys][index] ?? null },
    removeItem(value: string) { keys.delete(value) }
  }
}

test('confirmed membership keeps only the current shopping outbox for its user', () => {
  const current = key('alice', 'new pair', 'profile')
  const otherAccount = key('bob', 'old pair', 'partner')
  const malformed = 'duonest_shopping_outbox:%xz'
  const storage = localStorageFixture([
    'duonest_settings', key('alice', 'old pair', 'profile'), current,
    key('alice', 'new pair', 'legacy profile'), otherAccount, malformed
  ])
  purgeShoppingOutboxes('alice', { keepPartnershipId: 'new pair', keepProfileId: 'profile' }, storage)
  assert.deepEqual([...storage.keys], ['duonest_settings', current, otherAccount, malformed])
})

test('disconnect removes all local outboxes for that account and pair, preserving a newer pair', () => {
  const current = key('alice', 'new pair', 'profile')
  const otherAccount = key('bob', 'old pair', 'partner')
  const storage = localStorageFixture([
    key('alice', 'old pair', 'profile'), key('alice', 'old pair', 'legacy profile'), current, otherAccount
  ])
  purgeShoppingOutboxes('alice', { onlyPartnershipId: 'old pair' }, storage)
  assert.deepEqual([...storage.keys], [current, otherAccount])

  purgeShoppingOutboxes('alice', undefined, storage)
  assert.deepEqual([...storage.keys], [otherAccount])
})

test('unavailable storage does not prevent clearing the active session', () => {
  const storage = {
    get length(): number { throw new Error('Storage unavailable') },
    key: () => null,
    removeItem: () => {}
  }
  assert.doesNotThrow(() => purgeShoppingOutboxes('alice', undefined, storage))
})
