<template>
  <div v-if="renderKey" ref="surface" class="widget-pet-renderer" aria-hidden="true">
    <DuoPetCharacter :key="renderKey" ref="character" active :species="species" :wardrobe-motion="false"
      :sleeping="renderMood === sleepMood" :mood="renderMood" :outfit="outfit" :items="items" :dirt="dirt"
      @status="onStatus" />
  </div>
</template>

<script setup lang="ts">
import { Capacitor } from '@capacitor/core'
import DuoPetCharacter from '~/components/DuoPetCharacter.vue'
import { authUser, currentUser, isAuthLoading, isLoggingOut, partnership } from '~/composables/duo/state'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { calculatePetCare, getPetStatus, PET_STATUSES } from '~/functions/src/petCare'
import { resolvePetSpecies, PET_SPECIES } from '~/functions/src/petSpecies'
import { petDirtPatches, petDirtSpots } from '~/utils/petDirt'
import { DuoWidget, nativeWidgetSession } from '~/utils/iosWidgetAccess'
import { capturePetWidgetMotion, iosPetWidgetPoseKey } from '~/utils/petWidgetMotion'

const { isFeatureEnabled } = useDuoPersonalization()
const portraitOnly = Capacitor.getPlatform() === 'ios'
const installed = ref(false)
const checkedSession = ref<string>()
const saveLocally = computed(() => portraitOnly || installed.value)
const savedKey = ref('')
const savedSleepKey = ref('')
const failedKey = ref('')
const failedSleepKey = ref('')
const surface = ref<HTMLElement>()
const character = ref<InstanceType<typeof DuoPetCharacter>>()
const state = computed(() => partnership.value?.pet_care)
const accountKey = computed(() => {
  const uid = authUser.value?.id
  const pid = partnership.value?.id
  const profileId = currentUser.value.id
  if (isAuthLoading.value || isLoggingOut.value || !uid || !pid || !profileId) return null
  const key = `${uid}:${pid}:${profileId}`
  return nativeWidgetSession.value === key ? key : null
})
const petEnabled = computed(() => isFeatureEnabled('pet'))
const enabled = computed(() => !!accountKey.value && !!state.value && petEnabled.value)
const { outfit, items, ready, revision, catalogRevision } = useDuoPetWardrobe(enabled, ref(false))
const stats = computed(() => state.value && calculatePetCare(state.value, Date.now()).stats)
const sleeping = computed(() => Boolean(state.value?.sleeping))
const status = computed(() => stats.value ? getPetStatus(stats.value, sleeping.value) : PET_STATUSES.calm)
const species = computed(() => resolvePetSpecies(state.value?.species))
const dirtiness = computed(() => Math.round((100 - (stats.value?.hygiene ?? 100)) / 5) / 20)
const cycle = computed(() => `${partnership.value?.id ?? ''}:${state.value?.lastCleanAt ?? 0}`)
const dirt = computed(() => petDirtPatches(petDirtSpots(cycle.value, state.value?.cleanedDirt), dirtiness.value))
const sleepMood = PET_STATUSES.sleeping.mood
const published = ref<Record<string, string>>({})
const failedPublication = ref<Record<string, string>>({})
const appearanceKey = computed(() => {
  const id = partnership.value?.id
  const currentRevision = partnership.value?.pet_wardrobe_revision ?? 0
  return id && revision.value === currentRevision
    ? `${id}:${species.value}:${currentRevision}:${catalogRevision.value ?? ''}`
    : ''
})

function needsPublication(pose: string): string {
  const key = appearanceKey.value
  return key !== published.value[pose] && key !== failedPublication.value[pose] ? key : ''
}

function motionKey(mood: number) {
  if (!enabled.value || !ready.value || checkedSession.value !== accountKey.value) return ''
  const wardrobeRevision = partnership.value?.pet_wardrobe_revision ?? 0
  if (revision.value !== undefined && revision.value !== wardrobeRevision) return ''
  const pose = iosPetWidgetPoseKey(cycle.value, species.value, wardrobeRevision,
    outfit.value, items.value, mood, stats.value?.hygiene ?? 100)
  return portraitOnly ? pose : 'motion:' + pose
}

const sleepKey = computed(() => motionKey(sleepMood))
const pendingSleep = computed(() => sleepKey.value !== failedSleepKey.value &&
  ((saveLocally.value && sleepKey.value !== savedSleepKey.value) || needsPublication('asleep')) ? sleepKey.value : '')
const pendingAwake = computed(() => {
  if (sleeping.value) return ''
  const key = motionKey(status.value.mood)
  return key !== failedKey.value && ((saveLocally.value && key !== savedKey.value) || needsPublication('awake')) ? key : ''
})
const renderMood = computed(() => pendingAwake.value ? status.value.mood : sleepMood)
const renderKey = computed(() => pendingAwake.value || pendingSleep.value)
let recording = ''

watch(accountKey, async (key, _, onCleanup) => {
  checkedSession.value = undefined
  installed.value = false
  if (!key) return
  let current = true
  onCleanup(() => { current = false })
  const result = await DuoWidget.hasPetWidget().catch(() => null)
  if (!current) return
  savedKey.value = result?.motionKey ?? ''
  savedSleepKey.value = result?.sleepMotionKey ?? ''
  installed.value = Boolean(result?.installed)
  for (const pose of ['awake', 'asleep']) {
    try { published.value[pose] = localStorage.getItem(`duonest.petWidgetPortrait.${pose}`) ?? '' } catch {}
  }
  checkedSession.value = key
}, { immediate: true })

watch([installed, accountKey, state, petEnabled], ([hasWidget, session, pet, enabled]) => {
  const id = partnership.value?.id
  if (!hasWidget || !session || !id || pet || !enabled) return
  void getFirebaseBridge().callApi('/api/duo/mutate', { action: 'pet/read', id }).catch(() => {})
})

async function onStatus(rendererStatus: 'loading' | 'ready' | 'error') {
  const key = renderKey.value
  if (!key) return
  const animation = renderMood.value
  const preparingSleep = animation === sleepMood
  const failed = preparingSleep ? failedSleepKey : failedKey
  if (rendererStatus === 'error') failed.value = key
  if (rendererStatus !== 'ready' || recording === key) return
  const session = accountKey.value
  const uid = authUser.value?.id
  const profileId = currentUser.value.id
  const nest = partnership.value
  if (!session || !uid || !profileId || !nest) return
  recording = key
  const owner = { uid, profileId, partnershipId: nest.id }
  const current = () => session === accountKey.value && key === renderKey.value
  const visible = () => current() && !document.hidden
  try {
    await nextTick()
    const source = surface.value?.querySelector('canvas')
    if (!source?.width || !visible()) return
    const stains = () => surface.value?.querySelector<SVGSVGElement>('.pet-stains')
    const pose = preparingSleep ? 'asleep' : 'awake'
    const publication = needsPublication(pose)
    const local = saveLocally.value && key !== (preparingSleep ? savedSleepKey.value : savedKey.value)
    let portrait: string[] | undefined
    if (portraitOnly || publication) {
      portrait = await capturePetWidgetMotion(source, undefined, stains, visible, true)
      if (!visible()) return
    }
    if (publication) {
      const currentRevision = revision.value
      const image = portrait?.[0]
      if (image && appearanceKey.value === publication) {
        void getFirebaseBridge().callApi<{ saved: boolean }>('/api/widget/pet/portrait', {
          partnershipId: nest.id, revision: currentRevision, catalogRevision: catalogRevision.value,
          species: species.value, sleeping: preparingSleep, image
        }).then(({ saved }) => {
          if (appearanceKey.value !== publication) return
          if (!saved) {
            failedPublication.value[pose] = publication
            return
          }
          published.value[pose] = publication
          try { localStorage.setItem(`duonest.petWidgetPortrait.${pose}`, publication) } catch {}
        }).catch(() => {
          if (appearanceKey.value === publication) failedPublication.value[pose] = publication
        })
      } else {
        failedPublication.value[pose] = publication
      }
    }
    if (!local) return
    // WidgetKit uses the dressed frame Rive has already painted.
    const motion = portraitOnly ? undefined : character.value?.widgetStepper()
    if (!portraitOnly && !motion) return
    if (!portraitOnly && !preparingSleep) {
      await DuoWidget.setPet({
        ...owner, pet: { name: nest.pet_name?.trim() || PET_SPECIES[species.value].label,
          mood: status.value.label, animation, sleeping: false,
          species: species.value, revision: nest.pet_wardrobe_revision ?? 0 }
      })
    }
    const frames = portraitOnly ? portrait ?? [] : await capturePetWidgetMotion(source, motion, stains, visible)
    if (portraitOnly && !frames.length && visible()) failed.value = key
    for (let offset = 0; offset < frames.length; offset += 12) {
      if (!current()) return
      const result = await DuoWidget.setPetPortrait({
        ...owner, frames: frames.slice(offset, offset + 12), animation, motionKey: key, offset, total: frames.length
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
