import type { ShoppingItem } from '~/types/duo'

export const uncategorizedShopping = 'Bez kategorii'

export const shoppingDepartments = [
  { name: 'Warzywa i owoce', key: 'groceries', tone: 'mint' },
  { name: 'Pieczywo', key: 'groceries', tone: 'honey' },
  { name: 'Nabiał i jajka', key: 'groceries', tone: 'sky' },
  { name: 'Mięso i ryby', key: 'groceries', tone: 'rose' },
  { name: 'Spożywcze', key: 'groceries', tone: 'mint' },
  { name: 'Mrożonki', key: 'groceries', tone: 'sky' },
  { name: 'Napoje', key: 'drinks', tone: 'sky' },
  { name: 'Przekąski', key: 'snacks', tone: 'honey' },
  { name: 'Dom & Chemia', key: 'home', tone: 'lilac' },
  { name: 'Kosmetyki', key: 'cosmetics', tone: 'rose' },
  { name: 'Inne', key: 'other', tone: 'peach' },
  { name: uncategorizedShopping, key: 'other', tone: 'peach' }
] as const

export function normalizeShoppingText(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pl-PL')
    .normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/ł/g, 'l')
}

export function shoppingProductKey(title: string) {
  const name = normalizeShoppingText(title)
  // The prefix also keeps Firebase's reserved and dot-only IDs out of the path.
  const bytes = new TextEncoder().encode(name)
  return bytes.length ? `p_${btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}` : ''
}

export function shoppingDefinitionKey(name: string) {
  const productKey = shoppingProductKey(name)
  return productKey ? `c_${productKey.slice(2)}` : ''
}

export function shoppingCategoryCollection(pid: string) {
  return `partnerships/${pid}/shopping_categories`
}

export const shoppingCategoryOrderId = 'layout'
export type ShoppingCategoryRecord = { category: string; display_name?: string; deleted?: boolean } | { order: string[] }

export function shoppingCategoryOrder(names: string[], saved: unknown) {
  const remaining = new Set(names)
  if (!Array.isArray(saved)) return [...remaining]
  return [...saved.filter((name): name is string => typeof name === 'string' && remaining.delete(name)), ...remaining]
}

const shoppingPosition = (item: ShoppingItem) => item.sort_position ?? -(Date.parse(item.created_at) || 0)

export function compareShoppingPosition(a: ShoppingItem, b: ShoppingItem) {
  return shoppingPosition(a) - shoppingPosition(b) || a.id.localeCompare(b.id)
}

export function positionShoppingItem(items: ShoppingItem[], item: ShoppingItem, index: number, category: string): ShoppingChange[] {
  const previous = items[index - 1]
  const next = items[index]
  const low = previous ? shoppingPosition(previous) : next ? shoppingPosition(next) - 1024 : 0
  const high = next ? shoppingPosition(next) : low + 1024
  const position = low + (high - low) / 2
  const placed = (sort_position: number) => ({ id: item.id, updates: { category, sort_position } })
  if (position > low && position < high) return [placed(position)]

  // Two legacy entries can share a timestamp. Spread the tied entries enough to insert between them.
  let start = index - 1
  let end = index
  while (start > 0 && shoppingPosition(items[start - 1]!) === low) start--
  while (end + 1 < items.length && shoppingPosition(items[end + 1]!) === high) end++
  const outerLow = items[start - 1] ? shoppingPosition(items[start - 1]!) : low - 1024
  const outerHigh = items[end + 1] ? shoppingPosition(items[end + 1]!) : high + 1024
  const tied = [...items.slice(start, index), item, ...items.slice(index, end + 1)]
  const step = (outerHigh - outerLow) / (tied.length + 1)
  return tied.map((row, offset) => row.id === item.id ? placed(outerLow + (offset + 1) * step) : {
    id: row.id, updates: { sort_position: outerLow + (offset + 1) * step }
  })
}

export function shoppingCategoryFor(title: string, remembered: ReadonlyMap<string, string>, items: ShoppingItem[]) {
  const key = shoppingProductKey(title)
  if (!key) return uncategorizedShopping
  const saved = remembered.get(key)
  if (saved) return saved
  return items.find(item => item.category && item.category !== uncategorizedShopping &&
    shoppingProductKey(item.title) === key)?.category ?? uncategorizedShopping
}

const measurement = '(?:kg|dag|mg|g|ml|dl|l|szt\\.?|opak\\.?|puszk[aię]|butelk[aię]|pęczk(?:a|i)?|bochenk(?:a|i)?)'
const measuredQuantity = `\\d+(?:[.,]\\d+)?\\s*${measurement}`
const endingQuantity = new RegExp(`^(.+?)\\s+((?:[x×]\\s*)?\\d+(?:[.,]\\d+)?(?:\\s*${measurement})?)$`, 'iu')
const beginningQuantity = new RegExp(`^(${measuredQuantity}|[x×]\\s*\\d+(?:[.,]\\d+)?)\\s+(.+)$`, 'iu')

export function parseShoppingEntry(value: string) {
  const clean = value.trim().replace(/\s+/g, ' ')
  const suffix = clean.match(endingQuantity)
  const prefix = suffix ? null : clean.match(beginningQuantity)
  // Keep product names such as Woda B12 and Mleko 2% intact.
  const title = (suffix?.[1] ?? prefix?.[2] ?? clean).slice(0, 100)
  const quantity = (suffix?.[2] ?? prefix?.[1] ?? '').replace(/^[x×]\s*/iu, '').slice(0, 30)
  return { title, quantity }
}

export type ShoppingChange = { id: string; insert?: ShoppingItem; updates?: Partial<ShoppingItem> }

// A queued removal may outlive products deleted or moved by the other person.
export function remainingCategoryChanges(changes: ShoppingChange[], rows: Pick<ShoppingItem, 'id' | 'category'>[], category: string) {
  const remaining = new Set(rows.filter(row => row.category === category).map(row => row.id))
  return changes.filter(change => remaining.has(change.id))
}

export function applyShoppingChanges(items: ShoppingItem[], changes: ShoppingChange[]) {
  const rows = new Map(items.map(item => [item.id, item]))
  for (const { id, insert, updates } of changes) {
    if (insert) rows.set(id, insert)
    else if (!updates) rows.delete(id)
    else {
      const current = rows.get(id)
      if (current) rows.set(id, { ...current, ...updates })
    }
  }
  return [...rows.values()].sort((a, b) => b.created_at.localeCompare(a.created_at))
}
