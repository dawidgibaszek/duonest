<template>
  <div v-if="renderKey" ref="surface" class="widget-pet-renderer" aria-hidden="true">
    <DuoPetCharacter :key="renderKey" ref="character" active :species="species"
      :sleeping="renderMood === sleepMood" :mood="renderMood" :outfit="outfit" :items="items" :dirt="dirt"
      @status="onStatus" />
  </div>
</template>

<script setup lang="ts">
import { Capacitor } from '@capacitor/core'
import DuoPetCharacter from '~/components/DuoPetCharacter.vue'
import { authUser, currentUser, isAuthLoading, isLoggingOut, partnership } from '~/composables/duo/state'
import { calculatePetCare, getPetStatus, PET_STATUSES } from '~/functions/src/petCare'
import { resolvePetSpecies, PET_SPECIES } from '~/functions/src/petSpecies'
import { petDirtPatches, petDirtSpots } from '~/utils/petDirt'
import { DuoWidget } from '~/utils/iosWidgetAccess'
import { capturePetWidgetMotion } from '~/utils/petWidgetMotion'

const { isFeatureEnabled } = useDuoPersonalization()
const portraitOnly = Capacitor.getPlatform() === 'ios'
const installed = ref(false)
const savedKey = ref('')
const savedSleepKey = ref('')
const failedKey = ref('')
const failedSleepKey = ref('')
const surface = ref<HTMLElement>()
const character = ref<InstanceType<typeof DuoPetCharacter>>()
const state = computed(() => partnership.value?.pet_care)
const enabled = computed(() => installed.value && !isAuthLoading.value && !isLoggingOut.value &&
  !!authUser.value?.id && !!currentUser.value.id && !!state.value && isFeatureEnabled('pet'))
const { outfit, items, ready } = useDuoPetWardrobe(enabled, ref(false))
const stats = computed(() => state.value && calculatePetCare(state.value, Date.now()).stats)
const sleeping = computed(() => Boolean(state.value?.sleeping))
const status = computed(() => stats.value ? getPetStatus(stats.value, sleeping.value) : PET_STATUSES.calm)
const species = computed(() => resolvePetSpecies(state.value?.species))
const dirtiness = computed(() => Math.round((100 - (stats.value?.hygiene ?? 100)) / 5) / 20)
const cycle = computed(() => `${partnership.value?.id ?? ''}:${state.value?.lastCleanAt ?? 0}`)
const dirt = computed(() => petDirtPatches(petDirtSpots(cycle.value), dirtiness.value))
const sleepMood = PET_STATUSES.sleeping.mood

function motionKey(mood: number) {
  if (!enabled.value || !ready.value) return ''
  const equipped = Object.entries(outfit.value).sort(([a], [b]) => a.localeCompare(b))
  return JSON.stringify([portraitOnly ? 'rive-ios-v1' : 'rive-care-v5', cycle.value, species.value, partnership.value?.pet_wardrobe_revision ?? 0,
    equipped, mood, dirtiness.value])
}

const sleepKey = computed(() => motionKey(sleepMood))
const pendingSleep = computed(() => sleepKey.value !== savedSleepKey.value && sleepKey.value !== failedSleepKey.value ? sleepKey.value : '')
const pendingAwake = computed(() => {
  if (sleeping.value) return ''
  const key = motionKey(status.value.mood)
  return key !== savedKey.value && key !== failedKey.value ? key : ''
})
const renderMood = computed(() => pendingAwake.value ? status.value.mood : sleepMood)
const renderKey = computed(() => pendingAwake.value || pendingSleep.value)
let recording = ''

watch(() => partnership.value?.id, async (_, __, onCleanup) => {
  installed.value = false
  let current = true
  onCleanup(() => { current = false })
  const result = await DuoWidget.hasPetWidget().catch(() => null)
  if (!current) return
  savedKey.value = result?.motionKey ?? ''
  savedSleepKey.value = result?.sleepMotionKey ?? ''
  installed.value = Boolean(result?.installed)
}, { immediate: true })

async function onStatus(rendererStatus: 'loading' | 'ready' | 'error') {
  const key = renderKey.value
  if (!key) return
  const animation = renderMood.value
  const preparingSleep = animation === sleepMood
  const failed = preparingSleep ? failedSleepKey : failedKey
  if (rendererStatus === 'error') failed.value = key
  if (rendererStatus !== 'ready' || recording === key) return
  const uid = authUser.value?.id
  const profileId = currentUser.value.id
  const nest = partnership.value
  if (!uid || !profileId || !nest) return
  recording = key
  const account = { uid, profileId, partnershipId: nest.id }
  const current = () => key === renderKey.value
  const visible = () => current() && !document.hidden
  try {
    await nextTick()
    const source = surface.value?.querySelector('canvas')
    if (!source?.width || !visible()) return
    const motion = character.value?.widgetStepper()
    if (!motion) return
    if (!preparingSleep) {
      await DuoWidget.setPet({
        ...account, pet: { name: nest.pet_name?.trim() || PET_SPECIES[species.value].label,
          mood: status.value.label, animation, sleeping: false }
      })
    }
    const frames = await capturePetWidgetMotion(source, motion,
      () => surface.value?.querySelector<SVGSVGElement>('.pet-stains'),
      visible, portraitOnly)
    for (let offset = 0; offset < frames.length; offset += 12) {
      if (!current()) return
      const result = await DuoWidget.setPetPortrait({
        ...account, frames: frames.slice(offset, offset + 12), animation, motionKey: key, offset, total: frames.length
      })
      if (!result.saved) {
        if (current()) failed.value = key
        return
      }
    }
    if (frames.length && current()) (preparingSleep ? savedSleepKey : savedKey).value = key
  } catch {
    if (current()) failed.value = key
  } finally {
    if (recording === key) recording = ''
  }
}
</script>

<style scoped>
.widget-pet-renderer {
  position: fixed;
  inset: 0 auto auto -1000px;
  width: 320px;
  height: 320px;
  visibility: hidden;
  pointer-events: none;
}
</style>
