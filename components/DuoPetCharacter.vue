<script setup lang="ts">
import type { Rive } from '@rive-app/canvas-lite'
import wasmUrl from '@rive-app/canvas-lite/rive.wasm?url'
import fallbackWasmUrl from '@rive-app/canvas-lite/rive_fallback.wasm?url'
import { isPetFurTone, PET_FUR_PALETTES, PET_WARDROBE_RIG_PATH } from '~/functions/src/petWardrobe'
import type { PetWardrobeArt, PetWardrobeItem, PetWardrobeOutfit, PetWardrobeSlot } from '~/functions/src/petWardrobe'
import { rasterizePetWardrobeArt, usePetWardrobeAssetUrl } from '~/utils/petWardrobeArt'

type Status = 'loading' | 'ready' | 'error'

const props = defineProps<{
  active: boolean
  still?: boolean
  outfit: Partial<PetWardrobeOutfit>
  items?: readonly PetWardrobeItem[]
}>()
const emit = defineEmits<{ status: [status: Status] }>()
const assetUrl = usePetWardrobeAssetUrl()
const bunnyUrl = assetUrl(PET_WARDROBE_RIG_PATH)
const canvas = ref<HTMLCanvasElement | null>(null)
const status = ref<Status>('loading')
const sleeping = ref(false)
let player: Rive | undefined
let decodeImage: typeof import('@rive-app/canvas-lite')['decodeImage'] | undefined
let resizeObserver: ResizeObserver | undefined
let disposed = false
let sleepTimer: ReturnType<typeof setTimeout> | undefined
let actionEndsAt = 0
const idleMood = 0
const sleepingMood = 20
const sleepCycleMs = 4000
const actionDurationMs: Record<string, number> = { pet: 1650, feed: 2650, drink: 2650, wash: 3150, play: 3150 }

const imageSlots = {
  pet_fur: 'furImage', clothes: 'clothesImage', pet_neckwear: 'neckwearImage',
  pet_eyewear: 'eyewearImage', pet_headwear: 'headwearImage', pet_face: 'faceImage', pet_expression: 'expressionImage',
  pet_left_shoe: 'leftShoeImage', pet_right_shoe: 'rightShoeImage',
  pet_left_held_item: 'leftHeldItemImage', pet_right_held_item: 'rightHeldItemImage'
} satisfies Record<PetWardrobeSlot, string>
const slots = Object.keys(imageSlots) as PetWardrobeSlot[]
const imageUpdates = new Map<PetWardrobeSlot, { timer: ReturnType<typeof setTimeout> }>()
const furTone = computed(() => props.items?.find(item => item.slot === 'pet_fur' && item.id === props.outfit.pet_fur)?.furTone)

function slotArt(slot: PetWardrobeSlot) {
  return props.items?.find(item => item.slot === slot && item.id === props.outfit[slot])?.art
}

function setStatus(value: Status) {
  status.value = value
  emit('status', value)
}

function applyWardrobe() {
  const viewModel = player?.viewModelInstance
  if (!viewModel) return false
  const choices = {
    wearHat: false,
    wearCap: false,
    wearChain: false,
    wearShades: false
  }
  for (const [name, value] of Object.entries(choices)) {
    const property = viewModel.boolean(name)
    if (!property) return false
    if (property.value !== value) property.value = value
  }
  const palette = viewModel.number('furPalette')
  if (!palette) return false
  palette.value = isPetFurTone(furTone.value) ? PET_FUR_PALETTES[furTone.value].index : 0
  return true
}

function updateSlot(slot: PetWardrobeSlot, art?: PetWardrobeArt) {
  const pending = imageUpdates.get(slot)
  if (pending) clearTimeout(pending.timer)
  imageUpdates.delete(slot)
  const model = player?.viewModelInstance
  const property = model?.image(imageSlots[slot])
  const decode = decodeImage
  if (!property || !decode || !props.active || status.value !== 'ready') return
  const customExpression = slot === 'pet_expression' ? model?.boolean('useCustomExpression') : undefined
  const setTexture = (texture: typeof property.value) => {
    property.value = texture
    if (customExpression) customExpression.value = Boolean(texture)
  }
  if (!art) {
    setTexture(null)
    return
  }

  const update = { timer: setTimeout(async () => {
    try {
      const texture = await decode(await rasterizePetWardrobeArt(art, assetUrl))
      try {
        if (imageUpdates.get(slot) === update) setTexture(texture)
      } finally {
        texture.unref()
      }
    } catch {
      if (imageUpdates.get(slot) === update) setTexture(null)
    }
  }, 45) }
  imageUpdates.set(slot, update)
}

function wake() {
  if (sleepTimer !== undefined) clearTimeout(sleepTimer)
  sleepTimer = undefined
  if (!sleeping.value) return
  sleeping.value = false
  const mood = player?.viewModelInstance?.number('mood')
  if (mood) mood.value = idleMood
}

function trigger(name: string) {
  const viewModel = player?.viewModelInstance
  if (!viewModel || status.value !== 'ready') return
  wake()
  if (name === 'sleep') {
    const mood = viewModel.number('mood')
    if (!mood) return
    // The Rive source blends the Sleeping loop at mood 20.
    mood.value = sleepingMood
    sleeping.value = true
    const remainingActionMs = Math.max(0, actionEndsAt - performance.now())
    sleepTimer = setTimeout(wake, remainingActionMs + sleepCycleMs)
    return
  }
  const action = viewModel.trigger(name)
  if (action) {
    action.trigger()
    actionEndsAt = performance.now() + (actionDurationMs[name] ?? 0)
  }
}

defineExpose({ trigger })

watch(furTone, applyWardrobe)
for (const slot of slots) watch(() => slotArt(slot), art => updateSlot(slot, art), { deep: true })

watch([canvas, () => props.active], async ([surface, active]) => {
  if (player) {
    if (status.value !== 'error') {
      if (active && !(props.still && status.value === 'ready')) {
        player.startRendering()
        for (const slot of slots) updateSlot(slot, slotArt(slot))
      }
      else {
        wake()
        for (const slot of slots) updateSlot(slot)
        player.stopRendering()
      }
    }
    return
  }
  if (!surface || !active) return

  try {
    const { Alignment, Fit, Layout, Rive, RuntimeLoader, decodeImage: decode } = await import('@rive-app/canvas-lite')
    if (disposed || player || !props.active || canvas.value !== surface) return

    decodeImage = decode
    setStatus('loading')
    RuntimeLoader.setWasmUrl(wasmUrl)
    RuntimeLoader.setWasmFallbackUrl(fallbackWasmUrl)
    let nextFrameCheck = 0
    let previousFrameHadBunny = false
    player = new Rive({
      src: bunnyUrl,
      canvas: surface,
      artboard: 'Briar',
      stateMachine: 'Briar Care',
      autoBind: true,
      autoplay: true,
      shouldDisableRiveListeners: true,
      layout: new Layout({ fit: Fit.Contain, alignment: Alignment.Center }),
      onLoad: () => {
        if (!player || disposed) return
        const mood = player.viewModelInstance?.number('mood')
        if (!mood || !player.viewModelInstance?.boolean('useCustomExpression') ||
          !slots.every(slot => player?.viewModelInstance?.image(imageSlots[slot])) || !applyWardrobe()) {
          setStatus('error')
          player.stopRendering()
          return
        }
        mood.value = idleMood
        player.resizeDrawingSurfaceToCanvas()
        resizeObserver = new ResizeObserver(() => player?.resizeDrawingSurfaceToCanvas())
        resizeObserver.observe(surface)
        if (!props.active) player.stopRendering()
      },
      onAdvance: () => {
        if (status.value !== 'loading' || !surface.width || !surface.height) return
        const now = performance.now()
        if (now < nextFrameCheck) return
        nextFrameCheck = now + 50

        // The Rive intro can have color in the center, but the bunny has clear space on both sides.
        const { width, height } = surface
        const row = surface.getContext('2d')?.getImageData(0, Math.floor(height * 0.6), width, 1).data
        if (!row) return
        const leftAlpha = row[Math.floor(width * 0.15) * 4 + 3]
        const rightAlpha = row[Math.floor(width * 0.85) * 4 + 3]
        const center = Math.floor(width / 2) * 4
        const frameHasBunny = leftAlpha === 0 && rightAlpha === 0 && row[center + 3] === 255 &&
          row[center] + row[center + 1] + row[center + 2] > 0
        if (frameHasBunny && previousFrameHadBunny) {
          setStatus('ready')
          for (const slot of slots) updateSlot(slot, slotArt(slot))
          if (props.still) player?.stopRendering()
        }
        previousFrameHadBunny = frameHasBunny
      },
      onLoadError: () => { if (!disposed) setStatus('error') }
    })
  } catch {
    if (!disposed) setStatus('error')
  }
}, { flush: 'post' })

onBeforeUnmount(() => {
  disposed = true
  wake()
  resizeObserver?.disconnect()
  for (const { timer } of imageUpdates.values()) clearTimeout(timer)
  imageUpdates.clear()
  player?.cleanup()
  player = undefined
})
</script>

<template>
  <div class="pet-character" :class="{ 'is-ready': status === 'ready', 'is-sleeping': sleeping }" aria-hidden="true">
    <canvas ref="canvas" />
  </div>
</template>

<style scoped>
.pet-character { position: relative; width: 100%; aspect-ratio: 1; opacity: 0; pointer-events: none; transition: opacity 180ms ease-out; }
.pet-character.is-ready { opacity: 1; }
.pet-character canvas { position: absolute; inset: 0; display: block; width: 100%; height: 100%; }
@media (prefers-reduced-motion: reduce) {
  .pet-character { transition: none; }
}
</style>
