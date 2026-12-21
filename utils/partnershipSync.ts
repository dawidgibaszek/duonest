import type { Partnership } from '../types/duo'

// Each confirmed write and listener replaces its list. A refresh started before
// that replacement must not restore the old rows, including in offline storage.
export async function refreshList<T>(
  list: { value: T[] }, read: () => Promise<T[] | null>, isCurrent: () => boolean, persist: () => void
) {
  const previous = list.value
  const rows = await read()
  if (!rows || !isCurrent() || list.value !== previous) return
  list.value = rows
  persist()
}

// HTTP confirmations and the Firestore stream can arrive in either order.
// Inventory, care and points advance independently within the same pair.
export function mergePartnership(current: Partnership | null, incoming: Partnership): Partnership {
  if (!current || current.id !== incoming.id) return incoming
  const next = { ...current, ...incoming }
  if ((current.pet_inventory_revision ?? 0) > (incoming.pet_inventory_revision ?? 0)) {
    next.pet_inventory_revision = current.pet_inventory_revision
    next.pet_wallet = current.pet_wallet
    next.pet_food_stock = current.pet_food_stock
  }
  if (current.pet_care && (!incoming.pet_care || current.pet_care.revision > incoming.pet_care.revision)) {
    next.pet_care = current.pet_care
    next.pet_name = current.pet_name
  }
  // Reactivating a milestone does not refund its cost.
  if (current.reward_points_spent && incoming.reward_points_spent) {
    const spent = { ...incoming.reward_points_spent }
    for (const [id, value] of Object.entries(current.reward_points_spent)) {
      spent[id] = Math.max(value, spent[id] ?? 0)
    }
    next.reward_points_spent = spent
  }
  return next
}
