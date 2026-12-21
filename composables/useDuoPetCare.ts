import { onVisibleOrOnline } from '~/utils/onVisibleOrOnline'
import { translateAppError } from '~/utils/errorTranslator'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import { App } from '@capacitor/app'
import { Capacitor, type PluginListenerHandle } from '@capacitor/core'
import { applyPartnershipChange, authUser, partnership } from '~/composables/duo/state'
import { newDocumentId } from '~/composables/duo/utils'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { calculatePetCare, PET_ACTIONS, PET_LIMITS, type PetActionType, type PetBathProgress, type PetCareResult, type PetCareState, type PetCareView, type PetSettingsUpdate } from '~/functions/src/petCare'
import { resolvePetSpecies } from '~/functions/src/petSpecies'
import { PET_FOOD_STAT_KEYS, petFoodStatValue, type PetFoodEffects, type PetInventory } from '~/functions/src/petFood'

type CareOptions = { foodId?: string; bath?: PetBathProgress; strokes?: number }
type CareRequest = CareOptions & { kind: PetActionType; requestId: string }
type CareActionGroup = Exclude<PetActionType, 'rest' | 'wake'> | 'sleep'

export function useDuoPetCare(active: Ref<boolean>) {
  const snapshot = shallowRef<PetCareState>()
  const now = ref(0)
  const loading = ref(false)
  const syncError = ref(false)
  const busyAction = ref<PetActionType>()
  const failures = ref<Partial<Record<CareActionGroup, { message: string; retry?: CareRequest }>>>({})
  const lampError = computed(() => failures.value.sleep?.message)
  const cleanError = computed(() => failures.value.clean?.message)
  const foodError = computed(() => failures.value.food?.message)
  const tickleError = computed(() => failures.value.tickle?.message)
  const stats = computed(() => snapshot.value && calculatePetCare(snapshot.value, now.value).stats)
  const pendingFood = shallowRef<{ revision: number; effects: PetFoodEffects }>()
  const displayedStats = computed(() => {
    const confirmed = stats.value
    const preview = pendingFood.value
    // The pair listener may deliver the saved meal before the HTTP response.
    if (!confirmed || !preview || preview.revision !== snapshot.value?.revision) return confirmed
    const projected = { ...confirmed }
    for (const key of PET_FOOD_STAT_KEYS) {
      projected[key] = petFoodStatValue(key, confirmed[key], preview.effects[key] ?? 0)
    }
    return projected
  })
  const sharedState = computed(() => snapshot.value ?? partnership.value?.pet_care)
  const sleeping = computed(() => Boolean(sharedState.value?.sleeping))
  const species = computed(() => resolvePetSpecies(sharedState.value?.species))
  const lastCleanAt = computed(() => sharedState.value?.lastCleanAt)
  const cleanedDirt = computed(() => sharedState.value?.cleanedDirt)
  const scope = computed(() => authUser.value?.id && partnership.value?.id && `${authUser.value.id}/${partnership.value.id}`)
  let generation = 0
  let clock: { serverNow: number; at: number } | undefined
  let nativeListener: PluginListenerHandle | undefined
  let disposed = false
  let tickleQueue = Promise.resolve()

  function clearFoodError() {
    // Keep the request ID for an unconfirmed meal, even when the fridge reopens.
    if (failures.value.food) failures.value.food.message = ''
  }

  function previewFood(foodId: string, effects: PetFoodEffects) {
    // A timed-out request may already have been applied. Its receipt decides the retry.
    if (!snapshot.value || failures.value.food?.retry?.foodId === foodId) return
    const preview = { revision: snapshot.value.revision, effects }
    pendingFood.value = preview
    return () => {
      if (pendingFood.value === preview) pendingFood.value = undefined
    }
  }

  function serverTime(at = performance.now()) {
    return clock ? clock.serverNow + at - clock.at : 0
  }

  function useSnapshot(next?: PetCareState) {
    const current = snapshot.value
    if (next && (!current || (next.revision ?? 0) > (current.revision ?? 0) ||
        ((next.revision ?? 0) === (current.revision ?? 0) && next.lastCalculatedAt > current.lastCalculatedAt))) {
      snapshot.value = next
    }
  }

  function accept(id: string, view: PetCareView & { inventory?: PetInventory; pet_name?: string | null }) {
    const at = performance.now()
    now.value = Math.max(view.serverNow, serverTime(at))
    clock = { serverNow: now.value, at }
    useSnapshot(view.state)
    applyPartnershipChange(id, {
      ...view.inventory, pet_care: view.state,
      ...('pet_name' in view && { pet_name: view.pet_name })
    })
    useSnapshot(partnership.value?.pet_care)
  }

  async function refresh() {
    const id = partnership.value?.id
    if (!id || !scope.value || !active.value || loading.value) return
    const session = generation
    loading.value = true
    syncError.value = false
    try {
      const view = await getFirebaseBridge().callApi<PetCareView>('/api/duo/mutate', { action: 'pet/read', id })
      if (session === generation) accept(id, view)
    } catch {
      if (session === generation) syncError.value = true
    } finally {
      if (session === generation) loading.value = false
    }
  }

  async function savePetSettings(updates: PetSettingsUpdate) {
    const id = partnership.value?.id
    if (!id || !scope.value || !active.value) return false
    const session = generation
    const view = await getFirebaseBridge().callApi<PetCareView>('/api/duo/mutate', { action: 'pet/update', id, ...updates })
    if (session !== generation) return false
    accept(id, view)
    return true
  }

  async function performCare(kind: PetActionType, options: CareOptions = {}) {
    const { foodId, strokes } = options
    const id = partnership.value?.id
    if (!id || !scope.value || !active.value || busyAction.value) return
    const changesSleep = kind === 'rest' || kind === 'wake'
    const group = changesSleep ? 'sleep' : kind
    const pending = failures.value[group]?.retry
    const retry = pending?.kind === kind && pending.foodId === foodId && pending.strokes === strokes ? pending : undefined
    const current = stats.value
    if ((kind === 'food' && !foodId) || ((kind === 'food' || kind === 'tickle') && sleeping.value)) return
    if (!retry && (!current || (!changesSleep && kind !== 'food' && current[PET_ACTIONS[kind].need] >= PET_LIMITS.full))) return

    const session = generation
    const request = retry ?? { kind, requestId: newDocumentId('pet_'), ...options }
    busyAction.value = kind
    delete failures.value[group]
    try {
      const result = await getFirebaseBridge().callApi<PetCareResult>('/api/duo/mutate', { action: 'pet/care', id, ...request })
      if (session !== generation) return
      accept(id, result)
      syncError.value = false
      return result
    } catch (error) {
      if (session !== generation) return
      const status = (error as { status?: number })?.status
      failures.value[group] = {
        retry: !status || status >= 500 || status === 429 ? request : undefined,
        message: kind === 'wake' ? 'Nie udało się obudzić zwierzaka. Spróbuj ponownie.'
          : changesSleep
          ? 'Nie udało się potwierdzić zmiany światła. Spróbuj ponownie.'
          : kind === 'food'
          ? translateAppError(error, 'Nie udało się podać jedzenia. Spróbuj ponownie.')
          : kind === 'tickle'
          ? 'Nie udało się zapisać punktów szczęścia.'
          : 'Nie udało się zapisać mycia. Podnieś i odłóż słuchawkę prysznicową, aby spróbować ponownie.'
      }
    } finally {
      if (session === generation) {
        if (kind === 'food') pendingFood.value = undefined
        busyAction.value = undefined
      }
    }
  }

  function saveTickles(strokes: number) {
    const session = generation
    const currentSpecies = species.value
    tickleQueue = tickleQueue.then(async () => {
      if (session === generation && currentSpecies === species.value) await performCare('tickle', { strokes })
    })
  }

  watch(scope, () => {
    generation++
    snapshot.value = undefined
    pendingFood.value = undefined
    clock = undefined
    loading.value = false
    syncError.value = false
    busyAction.value = undefined
    failures.value = {}
  }, { flush: 'sync' })

  watch(() => partnership.value?.pet_care, next => {
    if (clock) useSnapshot(next)
  })

  let stopRefresh: (() => void) | undefined

  onMounted(() => {
    watch([active, scope], ([shown, account], _, onCleanup) => {
      if (!shown || !account) return
      now.value = serverTime()
      // The pair listener keeps revisions current between quick tab switches.
      if (!clock || !snapshot.value || syncError.value || performance.now() - clock.at >= 30_000) void refresh()
      const timer = window.setInterval(() => { if (!document.hidden) now.value = serverTime() }, 1000)
      onCleanup(() => window.clearInterval(timer))
    }, { immediate: true })
    stopRefresh = onVisibleOrOnline(refresh)
    if (Capacitor.isNativePlatform()) {
      void App.addListener('appStateChange', ({ isActive }) => { if (isActive) void refresh() }).then(handle => {
        if (disposed) void handle.remove()
        else nativeListener = handle
      }).catch(() => {})
    }
  })

  onBeforeUnmount(() => {
    generation++
    disposed = true
    stopRefresh?.()
    void nativeListener?.remove()
  })

  return {
    stats, displayedStats, previewFood, clearFoodError, sleeping, species, lastCleanAt, cleanedDirt, loading, syncError, busyAction,
    lampError, cleanError, foodError, tickleError, refresh, performCare, saveTickles, savePetSettings
  }
}
