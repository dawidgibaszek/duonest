import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { authUser, partnership } from '~/composables/duo/state'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import type { PetWardrobeItem, PetWardrobeOutfit, PetWardrobeSnapshot } from '~/functions/src/petWardrobe'

export function useDuoPetWardrobe(active: Ref<boolean>, open: Ref<boolean>) {
  const wardrobe = shallowRef<PetWardrobeSnapshot>()
  const loading = ref(false)
  const loadFailed = ref(false)
  const saveFailed = ref(false)
  const saving = ref<string>()
  const scope = computed(() => authUser.value?.id && partnership.value?.id
    ? `${authUser.value.id}/${partnership.value.id}`
    : null)
  let readVersion = 0
  let sessionVersion = 0

  async function refresh() {
    const id = partnership.value?.id
    if (!id || !scope.value || !active.value || saving.value) return
    const version = ++readVersion
    loading.value = true
    loadFailed.value = false
    try {
      const next = await getFirebaseBridge().callApi<PetWardrobeSnapshot>('/api/duo/mutate', {
        action: 'pet/wardrobe', id, assets: 'storage', rendering: 'catalog'
      })
      if (version === readVersion) wardrobe.value = next
    } catch {
      if (version === readVersion) loadFailed.value = true
    } finally {
      if (version === readVersion) loading.value = false
    }
  }

  const ownedIds = computed(() => new Set(wardrobe.value?.ownedIds))
  const outfit = computed<Partial<PetWardrobeOutfit>>(() => wardrobe.value?.outfit ?? {})
  const items = computed(() => wardrobe.value?.items ?? [])

  async function equip(item: PetWardrobeItem) {
    const id = partnership.value?.id
    if (!id || !scope.value || saving.value || !item.active || !ownedIds.value.has(item.id)) return
    const session = sessionVersion
    ++readVersion
    loading.value = false
    saving.value = item.id
    saveFailed.value = false
    try {
      const { outfit: next } = await getFirebaseBridge().callApi<{ outfit: PetWardrobeOutfit }>('/api/duo/mutate', {
        action: 'pet/equip',
        id,
        slot: item.slot,
        itemId: outfit.value[item.slot] === item.id ? null : item.id
      })
      if (session === sessionVersion && wardrobe.value) wardrobe.value = { ...wardrobe.value, outfit: next }
    } catch {
      if (session === sessionVersion) saveFailed.value = true
    } finally {
      if (session === sessionVersion) {
        saving.value = undefined
        void refresh()
      }
    }
  }

  watch(scope, () => {
    ++sessionVersion
    ++readVersion
    wardrobe.value = undefined
    loading.value = false
    loadFailed.value = false
    saveFailed.value = false
    saving.value = undefined
  }, { flush: 'sync' })
  watch([scope, active], ([account, shown], _, onCleanup) => {
    if (!import.meta.client || !account || !shown) return
    void refresh()
    let revision: unknown
    let initial = true
    const stop = getFirebaseBridge().observeDocument('pet_wardrobe_meta', 'catalog', row => {
      const next = row?.revision
      if (!initial && next !== revision) void refresh()
      initial = false
      revision = next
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
    void refresh()
  })
  watch(() => partnership.value?.pet_wardrobe_revision, (next, previous) => {
    if (next && next !== previous) void refresh()
  })
  onScopeDispose(() => {
    ++sessionVersion
    ++readVersion
  })

  return { items, outfit, ownedIds, loading, loadFailed, saveFailed, saving, refresh, equip }
}
