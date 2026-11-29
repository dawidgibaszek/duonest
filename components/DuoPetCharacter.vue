<script setup lang="ts">
import type { Rive } from '@rive-app/canvas-lite'
import wasmUrl from '@rive-app/canvas-lite/rive.wasm?url'
import fallbackWasmUrl from '@rive-app/canvas-lite/rive_fallback.wasm?url'
import { isPetFurTone, PET_FUR_PALETTES, PET_WARDROBE_RIG_PATH } from '~/functions/src/petWardrobe'
import type { PetWardrobeItem, PetWardrobeOutfit, PetWardrobeSlot } from '~/functions/src/petWardrobe'
import { preparePetWardrobeTexture, usePetWardrobeAssetUrl } from '~/utils/petWardrobeArt'

type Status = 'loading' | 'ready' | 'error'

const props = withDefaults(defineProps<{
  active: boolean
  still?: boolean
  outfitReady?: boolean
  outfit: Partial<PetWardrobeOutfit>
  items?: readonly PetWardrobeItem[]
}>(), { outfitReady: true })
const emit = defineEmits<{ status: [status: Status] }>()
const assetUrl = usePetWardrobeAssetUrl()
const bunnyUrl = assetUrl(PET_WARDROBE_RIG_PATH)
const canvas = ref<HTMLCanvasElement | null>(null)
const status = ref<Status>('loading')
const introReady = ref(false)
const hasRenderedOutfit = ref(false)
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
const applied = new Map<PetWardrobeSlot, string>()
let paintedKey: string | undefined
let nextPaint: { key: string; frames: number } | undefined
const wardrobe = computed(() => {
  return slots.map(slot => {
    const item = props.items?.find(item => item.slot === slot && item.id === props.outfit[slot])
    const art = item?.art
    const palette = isPetFurTone(item?.furTone) ? PET_FUR_PALETTES[item.furTone].index : 0
    return { slot, art, palette, key: art ? JSON.stringify(art) : '' }
  })
})
const wardrobeKey = computed(() => JSON.stringify(wardrobe.value.map(({ key, palette }) => [key, palette])))

function setStatus(value: Status) {
  if (status.value === value) return
  status.value = value
  emit('status', value)
}

function initializeWardrobe() {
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
  palette.value = 0
  return true
}

watch([introReady, () => props.outfitReady, () => props.active, wardrobeKey], async ([intro, ready, active, key], _, onCleanup) => {
  nextPaint = undefined
  if (!ready) {
    hasRenderedOutfit.value = false
    setStatus('loading')
  }
  const model = player?.viewModelInstance
  const decode = decodeImage
  if (!intro || !ready || !active || !model || !decode) return
  if (paintedKey === key && hasRenderedOutfit.value && status.value === 'ready') return

  setStatus('loading')
  let current = true
  onCleanup(() => { current = false })
  const choices = wardrobe.value
  const changes = choices.filter(choice => applied.get(choice.slot) !== choice.key)
  const prepared = await Promise.allSettled(changes.map(async ({ slot, key, art }) => ({
    slot, key,
    texture: art ? await decode(await preparePetWardrobeTexture(bunnyUrl + key, art, assetUrl)) : null
  })))
  const textures = prepared.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
  try {
    if (!current || disposed || !props.active || !props.outfitReady || key !== wardrobeKey.value) return
    if (prepared.some(result => result.status === 'rejected')) {
      setStatus('error')
      return
    }
    for (const { slot, key, texture } of textures) {
      model.image(imageSlots[slot])!.value = texture
      if (slot === 'pet_expression') model.boolean('useCustomExpression')!.value = Boolean(texture)
      applied.set(slot, key)
    }
    model.number('furPalette')!.value = choices.find(choice => choice.slot === 'pet_fur')?.palette ?? 0
    nextPaint = { key, frames: 0 }
    player?.startRendering()
  } catch {
    setStatus('error')
  } finally {
    for (const { texture } of textures) texture?.unref()
  }
}, { flush: 'post' })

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

watch([canvas, () => props.active], async ([surface, active]) => {
  if (player) {
    if (!active) {
      wake()
      player.stopRendering()
    } else if (status.value !== 'error' && !(props.still && hasRenderedOutfit.value)) {
      player.startRendering()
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
          !slots.every(slot => player?.viewModelInstance?.image(imageSlots[slot])) || !initializeWardrobe()) {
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
        if (introReady.value) {
          if (props.active && props.outfitReady && nextPaint?.key === wardrobeKey.value && ++nextPaint.frames >= 2) {
            paintedKey = nextPaint.key
            nextPaint = undefined
            hasRenderedOutfit.value = true
            setStatus('ready')
            if (props.still) player?.stopRendering()
          }
          return
        }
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
        if (frameHasBunny && previousFrameHadBunny) introReady.value = true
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
  player?.cleanup()
  player = undefined
})
</script>

<template>
  <div class="pet-character" :class="{ 'is-ready': hasRenderedOutfit && outfitReady, 'is-sleeping': sleeping }" aria-hidden="true">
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
