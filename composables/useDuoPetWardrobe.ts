import { translateAppError } from '~/utils/errorTranslator'
import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { authUser, partnership } from '~/composables/duo/state'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { petWardrobePrice, type PetWardrobeItem, type PetWardrobeOutfit, type PetWardrobeSlot, type PetWardrobeSnapshot } from '~/functions/src/petWardrobe'

export function useDuoPetWardrobe(active: Readonly<Ref<boolean>>, open: Readonly<Ref<boolean>>) {
  const wardrobe = shallowRef<PetWardrobeSnapshot>()
  const loadFailed = ref(false)
  const saveFailed = ref(false)
  const saving = ref(false)
  const buying = ref(false)
  const purchaseError = ref('')
  const pending = shallowRef<Partial<PetWardrobeOutfit>>({})
  const scope = computed(() => authUser.value?.id && partnership.value?.id
    ? `${authUser.value.id}/${partnership.value.id}`
    : null)
  let readVersion = 0
  let sessionVersion = 0

  async function refresh() {
    const id = partnership.value?.id
    if (!id || !scope.value || !active.value || saving.value || buying.value) return
    const version = ++readVersion
    loadFailed.value = false
    try {
      const next = await getFirebaseBridge().callApi<PetWardrobeSnapshot>('/api/duo/mutate', {
        action: 'pet/wardrobe', id, assets: 'storage', rendering: 'catalog'
      })
      if (version === readVersion) wardrobe.value = next
    } catch {
      if (version === readVersion) loadFailed.value = true
    }
  }

  const ownedIds = computed(() => new Set(wardrobe.value?.ownedIds))
  const outfit = computed<Partial<PetWardrobeOutfit>>(() => wardrobe.value?.outfit ?? {})
  const previewOutfit = computed(() => ({ ...outfit.value, ...pending.value }))
  const ready = computed(() => Boolean(wardrobe.value))
  const items = computed(() => wardrobe.value?.items ?? [])
  const revision = computed(() => wardrobe.value?.revision)
  const catalogRevision = computed(() => wardrobe.value?.catalogRevision)

  async function equip(slot: PetWardrobeSlot, itemId: string | null) {
    const id = partnership.value?.id
    if (!id || !scope.value || !wardrobe.value || buying.value || (previewOutfit.value[slot] ?? null) === itemId) return
    if (itemId !== null && (!ownedIds.value.has(itemId) ||
      !items.value.some(item => item.id === itemId && item.slot === slot && item.active))) return
    pending.value = { ...pending.value, [slot]: itemId }
    saveFailed.value = false
    if (saving.value) return

    const session = sessionVersion
    ++readVersion
    saving.value = true
    try {
      while (session === sessionVersion) {
        const change = (Object.entries(pending.value) as [PetWardrobeSlot, string | null][])[0]
        if (!change || !wardrobe.value) break
        const [nextSlot, nextItem] = change
        try {
          if (outfit.value[nextSlot] !== nextItem) {
            const { outfit: next } = await getFirebaseBridge().callApi<{ outfit: PetWardrobeOutfit }>('/api/duo/mutate', {
              action: 'pet/equip', id, slot: nextSlot, itemId: nextItem
            })
            if (session !== sessionVersion) return
            wardrobe.value = { ...wardrobe.value, outfit: next }
          }
        } catch {
          if (session !== sessionVersion) return
          if (pending.value[nextSlot] === nextItem) saveFailed.value = true
        }
        if (pending.value[nextSlot] === nextItem) {
          const remaining = { ...pending.value }
          delete remaining[nextSlot]
          pending.value = remaining
        }
      }
    } finally {
      if (session === sessionVersion) {
        saving.value = false
        void refresh()
      }
    }
  }

  async function buy(item: PetWardrobeItem) {
    const id = partnership.value?.id
    if (!id || !scope.value || !wardrobe.value || buying.value || saving.value || ownedIds.value.has(item.id)) return false
    const session = sessionVersion
    ++readVersion
    buying.value = true
    purchaseError.value = ''
    try {
      const { ownedIds: purchased } = await getFirebaseBridge().callApi<Pick<PetWardrobeSnapshot, 'ownedIds'>>('/api/duo/mutate', {
        action: 'pet/buy-accessory', id, itemId: item.id, priceDiamonds: petWardrobePrice(item.priceDiamonds)
      })
      if (session !== sessionVersion || !wardrobe.value) return false
      wardrobe.value = { ...wardrobe.value, ownedIds: purchased }
      return true
    } catch (error) {
      if (session === sessionVersion) {
        purchaseError.value = translateAppError(error, 'Nie udało się kupić dodatku. Spróbuj ponownie.')
      }
      return false
    } finally {
      if (session === sessionVersion) {
        buying.value = false
        void refresh()
      }
    }
  }

  watch(scope, () => {
    ++sessionVersion
    ++readVersion
    wardrobe.value = undefined
    loadFailed.value = false
    saveFailed.value = false
    saving.value = false
    buying.value = false
    purchaseError.value = ''
    pending.value = {}
  }, { flush: 'sync' })
  watch([scope, active], ([account, shown], _, onCleanup) => {
    if (!import.meta.client || !account || !shown) return
    if (!wardrobe.value || revision.value !== (partnership.value?.pet_wardrobe_revision ?? 0)) void refresh()
    let seenCatalog: number | undefined
    const stop = getFirebaseBridge().observeDocument('pet_wardrobe_meta', 'catalog', row => {
      const next = typeof row?.revision === 'number' ? row.revision : 0
      if (next !== seenCatalog && (wardrobe.value
        ? next !== (catalogRevision.value ?? 0)
        : seenCatalog !== undefined)) void refresh()
      seenCatalog = next
    })
    const onVisible = () => { if (!document.hidden) void refresh() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onVisible)
    onCleanup(() => {
      stop()
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onVisible)
    })
  }, { immediate: true })
  watch(open, shown => {
    if (!shown) return
    saveFailed.value = false
    purchaseError.value = ''
    if (loadFailed.value) void refresh()
  })
  watch(() => partnership.value?.pet_wardrobe_revision, (next, previous) => {
    if ((next ?? 0) !== (previous ?? 0) && (next ?? 0) !== revision.value) void refresh()
  })
  onScopeDispose(() => {
    ++sessionVersion
    ++readVersion
  })

  return { items, outfit, previewOutfit, ownedIds, ready, revision, catalogRevision, loadFailed, saveFailed, saving, buying, purchaseError, refresh, equip, buy }
}
