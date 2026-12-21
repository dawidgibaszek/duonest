import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Partnership } from '../types/duo'
import { mergePartnership, refreshList } from '../utils/partnershipSync'

const initial: Partnership = {
  id: 'pair', partner1_id: 'a', partner2_id: 'b', nest_name: 'Home', nest_level: 1, created_at: '',
  pet_wallet: { coins: 40, diamonds: 5 }
}
const bought = {
  ...initial, pet_inventory_revision: 1, pet_wallet: { coins: 31, diamonds: 5 }, pet_food_stock: { fruit: 3 }
}

test('a late pair snapshot cannot undo a purchase, but still updates unrelated fields', () => {
  const pair = mergePartnership(initial, bought)
  const stale = mergePartnership(pair, { ...initial, nest_name: 'New', pet_food_stock: {} })
  assert.equal(stale.nest_name, 'New')
  assert.deepEqual(stale.pet_food_stock, { fruit: 3 })
  assert.equal(stale.pet_wallet?.coins, 31)
  assert.equal(stale.pet_inventory_revision, 1)
  assert.deepEqual(mergePartnership(pair, bought), pair)
})

test('feeding and game rewards survive an older HTTP response and pair changes clear stock', () => {
  const fed = { ...bought, pet_food_stock: {}, pet_inventory_revision: 2 }
  const rewarded = { ...fed, pet_wallet: { coins: 38, diamonds: 6 }, pet_inventory_revision: 3 }
  const latest = mergePartnership(fed, rewarded)
  assert.deepEqual(mergePartnership(latest, bought), rewarded)
  const other = { ...initial, id: 'other' }
  assert.deepEqual(mergePartnership(latest, other), other)
})

test('reordered confirmations do not refund previously spent points', () => {
  const claimed = { ...initial, reward_points_spent: { a: 10, b: 2 } }
  const next = mergePartnership(claimed, { ...initial, reward_points_spent: { a: 7 } })
  assert.deepEqual(next.reward_points_spent, { a: 10, b: 2 })
})

test('a slow request does not block another list or overwrite a later mutation', async () => {
  const slow = { value: ['first'] }
  const fast = { value: [] as string[] }
  const saved: string[][] = []
  let finish!: (rows: string[]) => void
  const pending = refreshList(slow, () => new Promise<string[]>(resolve => { finish = resolve }),
    () => true, () => saved.push(slow.value))
  await refreshList(fast, async () => ['ready'], () => true, () => saved.push(fast.value))
  assert.deepEqual(fast.value, ['ready'])
  slow.value = ['confirmation']
  finish(['stale'])
  await pending
  assert.deepEqual(slow.value, ['confirmation'])
  await refreshList(fast, async () => ['old account'], () => false, () => saved.push(fast.value))
  assert.deepEqual(saved, [['ready']])
  assert.deepEqual(fast.value, ['ready'])
})
