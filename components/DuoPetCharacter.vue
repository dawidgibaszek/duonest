<script setup lang="ts">
import type { Rive } from '@rive-app/canvas-lite'
import type { PetDirtPatch } from './DuoPetBath.vue'
import wasmUrl from '@rive-app/canvas-lite/rive.wasm?url'
import fallbackWasmUrl from '@rive-app/canvas-lite/rive_fallback.wasm?url'
import { isPetFurTone, PET_FUR_PALETTES } from '~/functions/src/petWardrobe'
import { DEFAULT_PET_SPECIES, PET_SPECIES, type PetSpecies } from '~/functions/src/petSpecies'
import type { PetWardrobeItem, PetWardrobeOutfit, PetWardrobeSlot } from '~/functions/src/petWardrobe'
import { preparePetWardrobeTexture, usePetWardrobeAssetUrl } from '~/utils/petWardrobeArt'

type Status = 'loading' | 'ready' | 'error'

const props = withDefaults(defineProps<{
  active: boolean
  species?: PetSpecies
  sleeping?: boolean
  dirt?: readonly PetDirtPatch[]
  bathReaction?: 'soap' | 'shower'
  still?: boolean
  outfitReady?: boolean
  outfit: Partial<PetWardrobeOutfit>
  items?: readonly PetWardrobeItem[]
}>(), { outfitReady: true, species: DEFAULT_PET_SPECIES })
const emit = defineEmits<{ status: [status: Status] }>()
const assetUrl = usePetWardrobeAssetUrl()
const definition = PET_SPECIES[props.species]
const rigUrl = assetUrl(definition.rigPath)
const canvas = ref<HTMLCanvasElement | null>(null)
const status = ref<Status>('loading')
const introReady = ref(false)
const hasRenderedOutfit = ref(false)
let player: Rive | undefined
let decodeImage: typeof import('@rive-app/canvas-lite')['decodeImage'] | undefined
let resizeObserver: ResizeObserver | undefined
let disposed = false
const idleMood = 0
const sleepingMood = 20
const bathMoods = { soap: -20, shower: -40 }
let moodBlend: { from: number; target: number; startedAt: number; duration: number } | undefined
let hasCustomExpression = false
let customExpressionOpacity: { value: number } | undefined
type FoodAim = { x: number; y: number; open: number }
let foodTarget: FoodAim | null = null
let foodBindings: Record<keyof FoodAim, { value: number }> | undefined
let lastAimFrame = 0
let foodAnimation: { elapsed: number; duration: number; from: number } | undefined
// Briar's exported clips run at 60 fps and blend back to idle over 140 ms.
const foodAnimationSeconds = { feed: 64 / 60 + 0.14, drink: 150 / 60 + 0.14 }
const foodExpressionReturnSeconds = 0.22

function easeExpression(progress: number) {
  const t = Math.min(1, Math.max(0, progress))
  return t * t * (3 - 2 * t)
}

function foodExpressionWeight() {
  const anticipation = easeExpression((foodBindings?.open.value ?? 0) / 0.4)
  if (!foodAnimation) return anticipation
  const { elapsed, duration, from } = foodAnimation
  const enter = from + (1 - from) * easeExpression(elapsed / 0.09)
  const exit = 1 - easeExpression((elapsed - duration) / foodExpressionReturnSeconds)
  return Math.max(anticipation, enter * exit)
}

function updateExpressionOpacity(mood: number) {
  if (!customExpressionOpacity) return
  const awake = 1 - Math.min(1, Math.max(0, mood / sleepingMood))
  const opacity = hasCustomExpression ? awake * (1 - foodExpressionWeight()) : 0
  if (customExpressionOpacity.value !== opacity) customExpressionOpacity.value = opacity
}

function aimAtFood(target: FoodAim | null) {
  foodTarget = target
  if (!lastAimFrame) lastAimFrame = performance.now()
}

function advanceFoodAim() {
  if (!lastAimFrame || !foodBindings) return
  const now = performance.now()
  const blend = 1 - Math.exp(-(now - lastAimFrame) / 70)
  const open = foodTarget?.open ?? 0
  let settled = true
  for (const key of ['x', 'y', 'open'] as const) {
    const target = key === 'open' ? open : (foodTarget?.[key] ?? 0) * open * (key === 'x' ? 9 : 6)
    const binding = foodBindings[key]
    const delta = target - binding.value
    if (Math.abs(delta) < .005) binding.value = target
    else {
      binding.value += delta * blend
      settled = false
    }
  }
  lastAimFrame = settled ? 0 : now
}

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
    texture: art ? await decode(await preparePetWardrobeTexture(rigUrl + key, art, assetUrl)) : null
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
      if (slot === 'pet_expression') {
        hasCustomExpression = Boolean(texture)
        updateExpressionOpacity(model.number('mood')!.value)
      }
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

watch([introReady, () => props.sleeping, () => props.bathReaction], ([intro, sleeping, bathReaction]) => {
  if (!intro) return
  const mood = player?.viewModelInstance?.number('mood')
  if (!mood) return
  const target = sleeping ? sleepingMood : bathReaction ? bathMoods[bathReaction] : idleMood
  moodBlend = undefined
  if (status.value !== 'ready' || !props.active || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    mood.value = target
    updateExpressionOpacity(target)
    return
  }
  const from = mood.value
  if (from === target) return
  const duration = target === sleepingMood ? 1100 : from > idleMood ? 650 : 160
  moodBlend = { from, target, startedAt: performance.now(), duration }
})

const dirtBindings: {
  opacity: { value: number }; x: { value: number }; y: { value: number }
  localX: { value: number }; localY: { value: number }
}[] = []

watchEffect(() => {
  if (!introReady.value) return
  dirtBindings.forEach((binding, id) => {
    const patch = props.dirt?.[id]
    if (patch) {
      binding.localX.value = patch.localX
      binding.localY.value = patch.localY
    }
    binding.opacity.value = patch?.opacity ?? 0
  })
})

function dirtPosition(id: number) {
  const binding = dirtBindings[id]
  if (binding) return { x: binding.x.value / 512, y: binding.y.value / 512 }
}

function trigger(name: string) {
  if (status.value !== 'ready') return
  const model = player?.viewModelInstance
  if (!model) return
  const animation = model.trigger(name)
  if (!animation) return
  if (name === 'feed' || name === 'drink') {
    foodAnimation = { elapsed: 0, duration: foodAnimationSeconds[name], from: foodExpressionWeight() }
  }
  animation.trigger()
}

defineExpose({ trigger, dirtPosition, aimAtFood })

watch([canvas, () => props.active], async ([surface, active]) => {
  if (player) {
    if (!active) {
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
      src: rigUrl,
      canvas: surface,
      artboard: definition.artboard,
      stateMachine: definition.stateMachine,
      autoBind: true,
      autoplay: true,
      shouldDisableRiveListeners: true,
      layout: new Layout({ fit: Fit.Contain, alignment: Alignment.Center }),
      onLoad: () => {
        if (!player || disposed) return
        const mood = player.viewModelInstance?.number('mood')
        customExpressionOpacity = player.viewModelInstance?.number('customExpressionOpacity') ?? undefined
        if (!mood || !customExpressionOpacity ||
          !slots.every(slot => player?.viewModelInstance?.image(imageSlots[slot])) || !initializeWardrobe()) {
          setStatus('error')
          player.stopRendering()
          return
        }
        mood.value = idleMood
        const model = player.viewModelInstance!
        const x = model.number('foodAimX')
        const y = model.number('foodAimY')
        const open = model.number('foodMouth')
        if (x && y && open) foodBindings = { x, y, open }
        for (let id = 0; id < 6; id++) {
          const opacity = model.number(`dirt${id}`)
          const x = model.number(`dirt${id}X`)
          const y = model.number(`dirt${id}Y`)
          const localX = model.number(`dirt${id}LocalX`)
          const localY = model.number(`dirt${id}LocalY`)
          if (opacity && x && y && localX && localY) dirtBindings[id] = { opacity, x, y, localX, localY }
        }
        player.resizeDrawingSurfaceToCanvas()
        resizeObserver = new ResizeObserver(() => player?.resizeDrawingSurfaceToCanvas())
        resizeObserver.observe(surface)
        if (!props.active) player.stopRendering()
      },
      onAdvance: ({ data }) => {
        advanceFoodAim()
        if (foodAnimation && typeof data === 'number') {
          foodAnimation.elapsed += data
          if (foodAnimation.elapsed >= foodAnimation.duration + foodExpressionReturnSeconds) foodAnimation = undefined
        }
        const mood = player?.viewModelInstance?.number('mood')
        if (moodBlend) {
          const progress = Math.min(1, (performance.now() - moodBlend.startedAt) / moodBlend.duration)
          const eased = progress * progress * (3 - 2 * progress)
          if (mood) mood.value = moodBlend.from + (moodBlend.target - moodBlend.from) * eased
          if (progress === 1) moodBlend = undefined
        }
        if (mood) updateExpressionOpacity(mood.value)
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
  resizeObserver?.disconnect()
  player?.cleanup()
  player = undefined
})
</script>

<template>
  <div class="pet-character" :class="{ 'is-ready': hasRenderedOutfit && outfitReady }" aria-hidden="true">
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
