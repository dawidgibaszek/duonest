import { translateAppError } from '~/utils/errorTranslator'
import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { authUser, partnership } from '~/composables/duo/state'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { petWardrobePrice, type PetWardrobeItem, type PetWardrobeOutfit, type PetWardrobeSlot, type PetWardrobeSnapshot } from '~/functions/src/petWardrobe'

// The tab and native widget render the same pet. Share only confirmed reads, never dressing drafts.
let lastRead: { scope: string; revision: number; catalog?: number; result: Promise<PetWardrobeSnapshot> } | undefined
let consumers = 0

export function useDuoPetWardrobe(active: Readonly<Ref<boolean>>, open: Readonly<Ref<boolean>>) {
  consumers++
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

  let seenCatalog: number | undefined
  async function refresh(reuse = false) {
    const id = partnership.value?.id
    if (!id || !scope.value || !active.value || saving.value || buying.value) return
    const version = ++readVersion
    const revision = partnership.value?.pet_wardrobe_revision ?? 0
    loadFailed.value = false
    if (!reuse || !lastRead || lastRead.scope !== scope.value || lastRead.revision !== revision ||
        (seenCatalog !== undefined && lastRead.catalog !== undefined && lastRead.catalog !== seenCatalog)) {
      lastRead = {
        scope: scope.value, revision, catalog: seenCatalog,
        result: getFirebaseBridge().callApi<PetWardrobeSnapshot>('/api/duo/mutate', {
          action: 'pet/wardrobe', id, assets: 'storage', rendering: 'catalog'
        })
      }
    }
    const read = lastRead
    try {
      const next = await read.result
      read.catalog = next.catalogRevision ?? 0
      if (version === readVersion) wardrobe.value = next
    } catch {
      if (lastRead === read) lastRead = undefined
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

  async function buy(cart: readonly PetWardrobeItem[]) {
    const id = partnership.value?.id
    if (!id || !scope.value || !wardrobe.value || buying.value || saving.value || !cart.length) return false
    const items = cart.map(item => ({ itemId: item.id, priceDiamonds: petWardrobePrice(item.priceDiamonds) }))
    const session = sessionVersion
    ++readVersion
    buying.value = true
    purchaseError.value = ''
    try {
      const { ownedIds: purchased } = await getFirebaseBridge().callApi<Pick<PetWardrobeSnapshot, 'ownedIds'>>('/api/duo/mutate', {
        action: 'pet/buy-accessory', id, ...(items.length === 1 ? items[0] : { items })
      })
      if (session !== sessionVersion || !wardrobe.value) return false
      wardrobe.value = { ...wardrobe.value, ownedIds: purchased }
      return true
    } catch (error) {
      if (session === sessionVersion) {
        purchaseError.value = translateAppError(error, 'Nie udało się zrealizować zakupu. Spróbuj ponownie.')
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
    lastRead = undefined
    seenCatalog = undefined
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
    if (!wardrobe.value || revision.value !== (partnership.value?.pet_wardrobe_revision ?? 0)) void refresh(true)
    const stop = getFirebaseBridge().observeDocument('pet_wardrobe_meta', 'catalog', row => {
      const next = typeof row?.revision === 'number' ? row.revision : 0
      const previous = seenCatalog
      seenCatalog = next
      if (next !== previous && (wardrobe.value
        ? next !== (catalogRevision.value ?? 0)
        : previous !== undefined || (lastRead?.catalog !== undefined && lastRead.catalog !== next))) void refresh(true)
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
    if ((next ?? 0) !== (previous ?? 0) && (next ?? 0) !== revision.value) void refresh(true)
  })
  onScopeDispose(() => {
    if (--consumers === 0) lastRead = undefined
    ++sessionVersion
    ++readVersion
  })

  return { items, outfit, previewOutfit, ownedIds, ready, revision, catalogRevision, loadFailed, saveFailed, saving, buying, purchaseError, refresh, equip, buy }
}
