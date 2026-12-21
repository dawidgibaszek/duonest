import { computed, shallowReactive, type Ref } from 'vue'

// Keep previews separate from Firestore rows, persisted data and other writes.
// Dropping a failed preview reveals the latest snapshot, including partner edits.
export function createListPreview<T extends { id: string; partnership_id: string }>(
  source: Ref<T[]>, activePair: () => string | undefined
) {
  const pending = shallowReactive(new Map<string, Partial<T>>())
  const rows = computed(() => {
    if (!pending.size) return source.value
    return source.value.map(row => {
      const patch = pending.get(row.id)
      return patch && row.partnership_id === activePair() ? { ...row, ...patch } : row
    })
  })

  async function save(row: T, changes: Partial<T>, write: () => Promise<void>, persist: () => void) {
    const { id, partnership_id: pid } = row
    if (pending.has(id) || activePair() !== pid) return false
    const patch = { ...changes }
    pending.set(id, patch)
    const current = () => pending.get(id) === patch && activePair() === pid
    try {
      await write()
      if (!current()) return false
      source.value = source.value.map(item => item.id === id && item.partnership_id === pid ? { ...item, ...patch } : item)
      persist()
      return true
    } catch (error) {
      if (current()) throw error
      return false
    } finally {
      if (pending.get(id) === patch) pending.delete(id)
    }
  }

  return { rows, save, busy: (id: string) => pending.has(id), clear: () => pending.clear() }
}
