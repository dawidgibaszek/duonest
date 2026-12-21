import type { DuoActions } from './useRealtimeSync'
import { computed } from 'vue'
import { trackDuoEvent } from '~/composables/useDuoAnalytics'
import {
  compareShoppingPosition, normalizeShoppingText, positionShoppingItem, shoppingCategoryFor, shoppingCategoryOrder,
  shoppingCategoryOrderId, shoppingDefinitionKey, shoppingDepartments, shoppingProductKey, uncategorizedShopping
} from '~/utils/shoppingList'
import { currentUser } from './state'
import { newDocumentId } from './utils'
import { useShoppingOutbox } from './useShoppingOutbox'
import type { ShoppingItem } from '~/types/duo'

const mergeShoppingQuantities = (current: string | null | undefined, incoming: string): string | null => {
  const currentValue = current?.trim() || ''
  const incomingValue = incoming.trim()
  if (!currentValue && !incomingValue) return '2'
  if (!currentValue) return incomingValue || null
  if (!incomingValue) return currentValue

  const parse = (value: string) => {
    const match = value.match(/^(\d+(?:[.,]\d+)?)\s*(.*)$/)
    if (!match) return null
    const amount = Number(match[1].replace(',', '.'))
    return Number.isFinite(amount) ? { amount, unit: match[2].trim() } : null
  }

  const currentQuantity = parse(currentValue)
  const incomingQuantity = parse(incomingValue)
  if (!currentQuantity || !incomingQuantity) return null
  if (currentQuantity.unit.toLocaleLowerCase('pl-PL') !== incomingQuantity.unit.toLocaleLowerCase('pl-PL')) return null

  const amount = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 3 })
    .format(currentQuantity.amount + incomingQuantity.amount)
  return currentQuantity.unit ? `${amount} ${currentQuantity.unit}` : amount
}

export function useShopping(options: DuoActions) {
  const outbox = useShoppingOutbox({
    warn: message => options.triggerToast(message, { type: 'warning' }),
    notify: options.broadcastToPartner
  })

  const deletedCategories = computed(() => new Set([...outbox.categoryRecords.value].flatMap(([id, record]) =>
    id.startsWith('c_') && 'category' in record && record.deleted && record.category !== uncategorizedShopping
      ? [record.category] : [])))
  // A partner can still submit an offline edit referencing a removed category.
  const pairItems = computed(() => outbox.items.value.filter(item => item.partnership_id === outbox.scope.value?.pid)
    .map(item => deletedCategories.value.has(item.category) ? { ...item, category: uncategorizedShopping, sort_position: null } : item))
  const rememberedCategories = computed(() => new Map([...outbox.categoryRecords.value].flatMap(([id, record]) =>
    id.startsWith('p_') && 'category' in record && !deletedCategories.value.has(record.category) ? [[id, record.category] as const] : [])))
  const definedShoppingCategories = computed(() => [...outbox.categoryRecords.value].flatMap(([id, record]) =>
    id.startsWith('c_') && 'category' in record && !record.deleted ? [record.category] : []).sort((a, b) => a.localeCompare(b, 'pl')))
  const shoppingCategories = computed(() => {
    const layout = outbox.categoryRecords.value.get(shoppingCategoryOrderId)
    return shoppingCategoryOrder([
      ...shoppingDepartments.map(category => category.name).filter(name => !deletedCategories.value.has(name)),
      ...definedShoppingCategories.value,
      ...pairItems.value.map(item => item.category).filter(Boolean)
    ], layout && 'order' in layout ? layout.order : undefined)
  })

  const shoppingCategoryLabel = (category: string) => {
    const record = outbox.categoryRecords.value.get(shoppingDefinitionKey(category))
    return record && 'category' in record ? record.display_name || category : category
  }

  const suggestedShoppingCategory = (title: string) => shoppingCategoryFor(title, rememberedCategories.value, pairItems.value)

  const addShoppingItem = (title: string, quantity = '') => {
    const current = outbox.scope.value
    const cleanTitle = title.trim().replace(/\s+/g, ' ').slice(0, 100)
    if (!cleanTitle || !current) return null
    const cleanCategory = suggestedShoppingCategory(cleanTitle)
    const cleanQty = quantity.trim().slice(0, 30)
    const key = shoppingProductKey(cleanTitle)
    const duplicate = outbox.items.value.find(item => item.partnership_id === current.pid && !item.is_completed &&
      (item.category || uncategorizedShopping) === cleanCategory && key && shoppingProductKey(item.title) === key)
    if (duplicate) {
      const merged = mergeShoppingQuantities(duplicate.quantity, cleanQty)
      if (merged !== null && merged.length <= 30) {
        if (merged !== (duplicate.quantity || '') && !outbox.enqueue([{
          id: duplicate.id, updates: { quantity: merged, updated_at: new Date().toISOString() }
        }])) return null
        trackDuoEvent('duo_shopping_added')
        options.triggerToast('Połączono produkty', { type: 'shopping' })
        return duplicate.id
      }
    }
    const item: ShoppingItem = {
      id: newDocumentId('shop_'),
      partnership_id: current.pid,
      title: cleanTitle,
      category: cleanCategory,
      quantity: cleanQty || null,
      is_completed: false,
      added_by: currentUser.value.id,
      created_at: new Date().toISOString()
    }
    if (!outbox.enqueue([{ id: item.id, insert: item }], { action: 'SHOPPING_ADD', data: item })) return null
    trackDuoEvent('duo_shopping_added')
    return item.id
  }

  const toggleShoppingItem = (id: string, completed?: boolean, expectedUpdate?: string) => {
    const item = outbox.items.value.find(row => row.id === id && row.partnership_id === outbox.scope.value?.pid)
    if (!item || (expectedUpdate && item.updated_at !== expectedUpdate)) return false
    const is_completed = completed ?? !item.is_completed
    if (item.is_completed === is_completed) return false
    return outbox.enqueue([{
      id, updates: {
        is_completed, completed_by: is_completed ? currentUser.value.id : null, updated_at: new Date().toISOString()
      }
    }], { action: 'SHOPPING_TOGGLE', data: { id, is_completed, title: item.title } })
  }

  const clearCompletedShopping = (ids: string[]) => {
    const visible = new Set(ids)
    const changes = outbox.items.value.filter(item => item.partnership_id === outbox.scope.value?.pid &&
      item.is_completed && visible.has(item.id)).map(({ id }) => ({ id }))
    return outbox.enqueue(changes)
  }

  const deleteShoppingItem = (id: string) => outbox.items.value.some(item =>
    item.id === id && item.partnership_id === outbox.scope.value?.pid) && outbox.enqueue([{ id }])

  const updateShoppingItem = (id: string, updates: Pick<ShoppingItem, 'title' | 'quantity' | 'category'>, categoryChosen = false) => {
    const item = outbox.items.value.find(row => row.id === id && row.partnership_id === outbox.scope.value?.pid)
    if (!item) return false
    const key = shoppingProductKey(updates.title)
    const remember = categoryChosen || (key !== shoppingProductKey(item.title) && updates.category !== uncategorizedShopping)
    const preference = key && remember ? { id: key, record: { category: updates.category } } : undefined
    const changes: Partial<ShoppingItem> = { ...updates, updated_at: new Date().toISOString() }
    if (updates.category !== item.category) changes.sort_position = null
    return outbox.enqueue([{ id, updates: changes }], undefined, preference)
  }

  const addShoppingCategory = (value: string) => {
    const name = value.trim().replace(/\s+/g, ' ').slice(0, 60)
    const id = shoppingDefinitionKey(name)
    if (!id) return false
    const normalized = normalizeShoppingText(name)
    const existing = shoppingCategories.value.find(category => normalizeShoppingText(category) === normalized ||
      normalizeShoppingText(shoppingCategoryLabel(category)) === normalized)
    if (normalizeShoppingText(name) === 'wszystkie' || (existing && definedShoppingCategories.value.includes(existing))) {
      options.triggerToast('Taka kategoria już istnieje.', { type: 'warning' })
      return false
    }
    const previous = outbox.categoryRecords.value.get(id)
    if (previous && 'category' in previous && previous.deleted) {
      return outbox.enqueue([], undefined, { id, record: { category: previous.category, display_name: name, deleted: false } })
    }
    const category = existing ?? name
    return outbox.enqueue([], undefined, { id: shoppingDefinitionKey(category), record: { category } })
  }

  const deleteShoppingCategory = (category: string) => {
    if (category === uncategorizedShopping || !shoppingCategories.value.includes(category)) return false
    const updated_at = new Date().toISOString()
    const changes = pairItems.value.filter(item => item.category === category).map(item => ({
      id: item.id, updates: { category: uncategorizedShopping, sort_position: null, updated_at }
    }))
    return outbox.enqueue(changes, undefined, { id: shoppingDefinitionKey(category), record: { category, deleted: true } })
  }

  const renameShoppingCategory = (category: string, value: string) => {
    const display_name = value.trim().replace(/\s+/g, ' ').slice(0, 60)
    const normalized = normalizeShoppingText(display_name)
    const id = shoppingDefinitionKey(category)
    if (!normalized || !id || !shoppingCategories.value.includes(category)) return false
    if (display_name === shoppingCategoryLabel(category)) return true
    const taken = shoppingCategories.value.some(other => other !== category &&
      (normalizeShoppingText(other) === normalized || normalizeShoppingText(shoppingCategoryLabel(other)) === normalized))
    if (normalized === 'wszystkie' || taken) {
      options.triggerToast('Taka kategoria już istnieje.', { type: 'warning' })
      return false
    }
    return outbox.enqueue([], undefined, { id, record: { category, display_name } })
  }

  const moveShoppingCategory = (name: string, target: string, after: boolean) => {
    const order = shoppingCategories.value.filter(category => category !== name)
    const index = order.indexOf(target)
    if (index < 0 || !shoppingCategories.value.includes(name)) return false
    order.splice(index + Number(after), 0, name)
    if (order.every((category, position) => category === shoppingCategories.value[position])) return false
    return outbox.enqueue([], undefined, { id: shoppingCategoryOrderId, record: { order } })
  }

  const moveShoppingItem = (id: string, category: string, target?: string, after = false) => {
    const item = pairItems.value.find(row => row.id === id && !row.is_completed)
    if (!item || target === id || !shoppingCategories.value.includes(category)) return false
    const section = pairItems.value.filter(row => !row.is_completed && (row.category || uncategorizedShopping) === category)
      .sort(compareShoppingPosition)
    const oldIndex = section.findIndex(row => row.id === id)
    const otherItems = section.filter(row => row.id !== id)
    const targetIndex = target ? otherItems.findIndex(row => row.id === target) : -1
    if (target && targetIndex < 0) return false
    const index = target ? targetIndex + Number(after) : otherItems.length
    if (oldIndex === index) return false
    const key = shoppingProductKey(item.title)
    const preference = key && category !== (item.category || uncategorizedShopping) ? { id: key, record: { category } } : undefined
    return outbox.enqueue(positionShoppingItem(otherItems, item, index, category), undefined, preference)
  }

  return {
    items: pairItems,
    pendingIds: outbox.pendingIds,
    pendingCount: outbox.pendingCount,
    isOffline: outbox.isOffline,
    setShoppingConnection: outbox.setShoppingConnection,
    suggestedShoppingCategory,
    shoppingCategories,
    definedShoppingCategories,
    shoppingCategoryLabel,
    addShoppingCategory,
    deleteShoppingCategory,
    renameShoppingCategory,
    moveShoppingCategory,
    moveShoppingItem,
    addShoppingItem,
    toggleShoppingItem,
    deleteShoppingItem,
    clearCompletedShopping,
    updateShoppingItem
  }
}
