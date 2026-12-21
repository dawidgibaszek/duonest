import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  applyShoppingChanges, compareShoppingPosition, normalizeShoppingText, parseShoppingEntry, positionShoppingItem,
  remainingCategoryChanges, shoppingCategoryFor, shoppingCategoryOrder, shoppingProductKey
} from '../utils/shoppingList'

test('retry removing a category skips missing products and preserves a partner’s move', () => {
  const changes = ['deleted', 'moved', 'kept'].map(id => ({ id, updates: { category: 'Bez kategorii' } }))
  const fresh = [{ id: 'moved', category: 'Dom' }, { id: 'kept', category: 'Targ' }]
  assert.deepEqual(remainingCategoryChanges(changes, fresh, 'Targ'), [changes[2]])
  assert.deepEqual(remainingCategoryChanges(changes, [], 'Targ'), [])
})

test('quick entry separates the quantity while preserving numbers in product names', () => {
  assert.deepEqual(parseShoppingEntry('  mleko 2 l '), { title: 'mleko', quantity: '2 l' })
  assert.deepEqual(parseShoppingEntry('500 g pomidorów'), { title: 'pomidorów', quantity: '500 g' })
  assert.deepEqual(parseShoppingEntry('bułki ×4'), { title: 'bułki', quantity: '4' })
  assert.deepEqual(parseShoppingEntry('mleko 3,2%'), { title: 'mleko 3,2%', quantity: '' })
  assert.equal(parseShoppingEntry('woda B12').title, 'woda B12')
})

test('shared preferences override previous purchases and unfamiliar names have no category', () => {
  const purchase = {
    id: 'five', title: 'Łosoś wędzony', partnership_id: 'pair', category: 'Spożywcze',
    is_completed: true, created_at: '2026-03-01T10:00:00Z'
  }
  const saved = new Map([[shoppingProductKey(purchase.title), 'Mięso i ryby']])
  assert.equal(shoppingCategoryFor('losos wedzony', saved, [purchase]), 'Mięso i ryby')
  assert.equal(shoppingCategoryFor('ŁOSOŚ WĘDZONY', saved, []), 'Mięso i ryby')
  assert.equal(shoppingCategoryFor('losos wedzony', new Map(), [purchase]), 'Spożywcze')
  assert.equal(shoppingCategoryFor('Łosoś świeży', saved, [purchase]), 'Bez kategorii')
  assert.equal(shoppingCategoryFor('mleko', saved, []), 'Bez kategorii')
  saved.set(shoppingProductKey(purchase.title), 'Bez kategorii')
  assert.equal(shoppingCategoryFor(purchase.title, saved, [purchase]), 'Bez kategorii')
  assert.match(shoppingProductKey('Pasta sól / pieprz'), /^p_[A-Za-z0-9_-]+$/)
  assert.equal(normalizeShoppingText(' ŁOSOŚ   wędzony   '), 'losos wedzony')
})

test('pending changes apply in order, keep unrelated rows and can be replayed safely', () => {
  const milk = {
    id: 'milk', title: 'Mleko', partnership_id: 'pair', category: 'Nabiał i jajka',
    is_completed: false, created_at: '2026-03-01T10:00:00Z'
  }
  const loaf = { ...milk, id: 'loaf', title: 'Chleb', category: 'Pieczywo' }
  const changes = [
    { id: milk.id, insert: milk },
    { id: milk.id, updates: { is_completed: true } },
    { id: milk.id, updates: { is_completed: false, quantity: '2 l' } }
  ]
  const projected = applyShoppingChanges([loaf], changes)
  assert.equal(projected.length, 2)
  assert.deepEqual(projected.find(item => item.id === milk.id), { ...milk, quantity: '2 l' })
  assert.deepEqual(applyShoppingChanges(projected, changes), projected)
  assert.deepEqual(applyShoppingChanges(projected, [{ id: milk.id }]), [loaf])
})

test('moving an item between legacy rows with identical timestamps preserves the requested order', () => {
  const base = { partnership_id: 'pair', category: 'Targ', is_completed: false, created_at: '2026-03-01T10:00:00Z' }
  const first = { ...base, id: 'a', title: 'A' }
  const last = { ...base, id: 'c', title: 'C' }
  const moving = { ...base, id: 'b', title: 'B', category: 'Inne' }
  const changes = positionShoppingItem([first, last], moving, 1, 'Targ')
  const sorted = applyShoppingChanges([first, moving, last], changes).sort(compareShoppingPosition)
  assert.deepEqual(sorted.map(item => item.id), ['a', 'b', 'c'])
  assert.ok(sorted.every(item => item.category === 'Targ'))
  assert.deepEqual(shoppingCategoryOrder(['Targ', 'Kosmetyki', 'Inne'], ['Inne', 'Stara', 'Inne', 'Targ']), ['Inne', 'Targ', 'Kosmetyki'])
})
