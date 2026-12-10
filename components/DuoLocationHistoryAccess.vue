<script setup lang="ts">
import { locationHistoryApi, type LocationHistoryStatus } from '~/composables/useDuoLocationHistory'
import { useDuoAvatars } from '~/composables/useDuoAvatars'
import { isMobileUiPreview } from '~/utils/mobileUiPreview'

const props = defineProps<{ enabled: boolean; previousHistoryOnly?: boolean; buttonClass?: string }>()
const { authUser, currentUser, currentUserAccentColor, partnership } = useDuoState()
const { ownAvatarImage } = useDuoAvatars()
const scope = computed(() => `${authUser.value?.id ?? ''}|${currentUser.value.id}|${partnership.value?.id ?? ''}`)
const person = computed(() => ({
  name: currentUser.value.name?.trim() || 'Ty',
  color: currentUserAccentColor.value,
  avatar: ownAvatarImage.value
}))
const visible = ref(false)
const opened = ref(false)
const titleId = useId()
watch([() => props.enabled, scope], ([enabled], _, onCleanup) => {
  let valid = true
  onCleanup(() => { valid = false })
  opened.value = false
  visible.value = false
  if (!enabled || !authUser.value) return
  void locationHistoryApi<LocationHistoryStatus>({ action: 'status' }).then(status => {
    if (!valid) return
    const hasHistory = Boolean(status.hasHistory || status.hasLegacyHistory)
    visible.value = props.previousHistoryOnly ? hasHistory : status.available || status.recording || hasHistory
  }).catch(() => {})
}, { immediate: true })
</script>

<template>
  <button v-if="visible || (enabled && isMobileUiPreview && !previousHistoryOnly)" type="button" :class="buttonClass" @click="opened = true">Historia podróży</button>
  <ion-modal :is-open="opened" class="history-access-modal" :aria-labelledby="titleId" @willDismiss="opened = false">
    <LazyDuoLocationHistory v-if="opened" :scope="scope" :title-id="titleId" :person="person" @close="opened = false" />
  </ion-modal>
</template>

<style scoped>
.history-access-modal { --width: 100%; --height: 100%; --max-width: none; --max-height: none; --border-radius: 0; --location-controls-safe-top: max(env(safe-area-inset-top), var(--ion-safe-area-top, 0px)); }
</style>
