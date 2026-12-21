import { computed, shallowRef, ref } from 'vue'
import { shoppingOutboxStorageKey as storageKey } from '~/utils/shoppingOutboxStorage'
import { applyShoppingChanges, remainingCategoryChanges, shoppingCategoryCollection, type ShoppingCategoryRecord, type ShoppingChange } from '~/utils/shoppingList'
import { getFirebaseBridge } from '../useFirebaseBridge'
import { authUser, currentUser, isLoggingOut, partnership, shoppingCategoryState, shoppingItems } from './state'

type CategoryChange = { id: string; record: ShoppingCategoryRecord }

function applyCategoryChange(records: Map<string, ShoppingCategoryRecord>, change: CategoryChange) {
  const previous = records.get(change.id)
  records.set(change.id, change.id.startsWith('c_') && previous && 'category' in previous && 'category' in change.record
    ? { ...previous, ...change.record }
    : change.record)
}
import { newDocumentId, saveToStorage } from './utils'

interface ShoppingOperation {
  id: string
  changes: ShoppingChange[]
  notice?: { action: 'SHOPPING_ADD' | 'SHOPPING_TOGGLE'; data: object }
  categoryChange?: CategoryChange
}

const scope = computed(() => {
  const uid = authUser.value?.id
  const profile = currentUser.value
  const pid = partnership.value?.id
  if (!uid || profile.auth_user_id !== uid || !profile.id || !pid ||
      profile.partnership_id !== pid || isLoggingOut.value) return null
  return { uid, pid, key: JSON.stringify([uid, pid, profile.id]) }
})

const queue = shallowRef<{ key: string; entries: ShoppingOperation[] }>()
const pending = computed(() => queue.value?.key === scope.value?.key ? queue.value?.entries ?? [] : [])
const pendingIds = computed(() => new Set(pending.value.flatMap(entry => entry.changes.map(change => change.id))))
const items = computed(() => pending.value.length
  ? applyShoppingChanges(shoppingItems.value, pending.value.flatMap(entry => entry.changes))
  : shoppingItems.value)
const categoryRecords = computed(() => {
  const confirmed = shoppingCategoryState.value
  const records = new Map(confirmed?.pairId === scope.value?.pid ? confirmed?.records : undefined)
  for (const { categoryChange } of pending.value) {
    if (categoryChange) applyCategoryChange(records, categoryChange)
  }
  return records
})
const isOffline = ref(false)
const syncing = new Set<string>()
let canSync = false
let retryTimer: ReturnType<typeof setTimeout> | undefined
let nextRetry = 2000

function read(key: string): ShoppingOperation[] {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey(key)) ?? '[]')
    return Array.isArray(data) ? data : []
  } catch {
    return []
  }
}

function write(key: string, entries: ShoppingOperation[]) {
  if (entries.length) localStorage.setItem(storageKey(key), JSON.stringify(entries))
  else localStorage.removeItem(storageKey(key))
  if (scope.value?.key === key) queue.value = { key, entries }
}

function terminalFailure(error: unknown) {
  const code = (error as { code?: string })?.code?.split('/').pop()
  return ['permission-denied', 'not-found', 'invalid-argument', 'failed-precondition'].includes(code ?? '')
}

export function useShoppingOutbox(options: {
  warn: (message: string) => void
  notify: (action: string, payload: object) => void
}) {
  async function flush() {
    const current = scope.value
    if (!current || !canSync || syncing.has(current.key)) return
    const { key, uid, pid } = current
    const bridge = getFirebaseBridge()
    const stillCurrent = () => scope.value?.key === key && bridge.auth.currentUser?.uid === uid
    syncing.add(key)
    try {
      while (canSync && stillCurrent()) {
        const [operation] = read(key)
        if (!operation) break
        const categoryChange = operation.categoryChange
        let accepted: boolean
        try {
          const commit = () => bridge.commitSharedBatch('shopping_items', categoryChange ? [...operation.changes, {
            id: categoryChange.id, collection: shoppingCategoryCollection(pid), insert: categoryChange.record,
            merge: categoryChange.id.startsWith('c_')
          }] : operation.changes)
          try {
            await commit()
          } catch (error) {
            const record = categoryChange?.record
            if (!record || !('category' in record) || !record.deleted || !operation.changes.length ||
                !terminalFailure(error) || !stillCurrent()) throw error
            // A missing product rejects the entire atomic batch. Retry only when the set changed.
            const snapshot = await bridge.from('shopping_items', true).eq('partnership_id', pid).executeFetch()
            if (snapshot.error) throw snapshot.error
            if (!stillCurrent()) return
            const remaining = remainingCategoryChanges(operation.changes, snapshot.data, record.category)
            if (remaining.length === operation.changes.length) throw error
            operation.changes = remaining
            await commit()
          }
          accepted = true
        } catch (error) {
          if (!terminalFailure(error)) {
            if (canSync && stillCurrent()) {
              retryTimer = setTimeout(() => { void flush() }, nextRetry)
              nextRetry = Math.min(nextRetry * 2, 30_000)
            }
            break
          }
          accepted = false
        }
        try {
          const remaining = read(key).filter(entry => entry.id !== operation.id)
          if (accepted && stillCurrent()) {
            if (operation.changes.length) {
              shoppingItems.value = applyShoppingChanges(shoppingItems.value, operation.changes)
              saveToStorage('duonest_shopping', shoppingItems.value)
            }
            if (categoryChange) {
              const confirmed = shoppingCategoryState.value
              const records = new Map(confirmed?.pairId === pid ? confirmed.records : undefined)
              applyCategoryChange(records, categoryChange)
              shoppingCategoryState.value = { pairId: pid, records }
            }
          }
          write(key, remaining)
          nextRetry = 2000
          if (!stillCurrent()) break
          if (!accepted) {
            options.warn('Nie udało się zsynchronizować jednej ze zmian. Sprawdź listę zakupów.')
          } else if (operation.notice && !remaining.some(entry =>
            entry.changes.some(change => operation.changes.some(previous => previous.id === change.id)))) {
            options.notify(operation.notice.action, operation.notice.data)
          }
        } catch {
          if (stillCurrent()) options.warn('Pamięć listy zakupów jest chwilowo niedostępna.')
          break
        }
      }
    } finally {
      syncing.delete(key)
    }
  }

  function setShoppingConnection(offline: boolean, ready: boolean) {
    isOffline.value = offline
    canSync = ready && !offline
    clearTimeout(retryTimer)
    nextRetry = 2000
    const key = scope.value?.key
    if (shoppingCategoryState.value?.pairId !== scope.value?.pid) shoppingCategoryState.value = undefined
    queue.value = key ? { key, entries: read(key) } : undefined
    if (canSync) void flush()
  }

  function enqueue(changes: ShoppingChange[], notice?: ShoppingOperation['notice'], categoryChange?: CategoryChange) {
    const current = scope.value
    if (!current || (!changes.length && !categoryChange)) return false
    const { key } = current
    try {
      write(key, [...read(key), { id: newDocumentId('shop_change_'), changes, notice, categoryChange }])
    } catch {
      options.warn('Nie zapisano zmiany. Sprawdź dostęp do pamięci urządzenia.')
      return false
    }
    void flush()
    return true
  }

  return { scope, items, categoryRecords, pendingIds, pendingCount: computed(() => pending.value.length), isOffline, setShoppingConnection, enqueue }
}
