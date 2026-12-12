<script setup lang="ts">
import type { Rive } from '@rive-app/canvas-lite'
import type { Artboard, CanvasRenderer } from '@rive-app/canvas-lite/rive_advanced.mjs'
import { PET_DIRT_SPOT_COUNT, PET_FOAM_SPOT_COUNT, type PetDirtPatch, type PetFoamPatch } from '~/utils/petDirt'
import { PET_STATUSES } from '~/functions/src/petCare'
import { wardrobeArtForSpecies, type PetFurColors } from '~/functions/src/petWardrobe'
import { DEFAULT_PET_SPECIES, PET_SPECIES, type PetSpecies } from '~/functions/src/petSpecies'
import type { PetWardrobeArt, PetWardrobeItem, PetWardrobeOutfit, PetWardrobeSlot } from '~/functions/src/petWardrobe'
import { preparePetWardrobeTexture, rasterizePetWardrobeArt, usePetWardrobeAssetUrl } from '~/utils/petWardrobeArt'
import { loadPetWardrobeGif, petWardrobeGifFrame, petWardrobeGifSource, type WardrobeGif } from '~/utils/petWardrobeGif'
import { loadPetRiveRuntime, petAppearanceFrames, rememberPetAppearance, usePetRive } from '~/utils/petRive'

type Status = 'loading' | 'ready' | 'error'

const props = withDefaults(defineProps<{
  active: boolean
  species?: PetSpecies
  sleeping?: boolean
  mood?: number
  dirt?: readonly PetDirtPatch[]
  foam?: readonly (PetFoamPatch | undefined)[]
  bathReaction?: 'soap' | 'shower'
  still?: boolean
  wardrobeMotion?: boolean
  outfitReady?: boolean
  cachePreview?: boolean
  hidePlaceholder?: boolean
  outfit: Partial<PetWardrobeOutfit>
  items?: readonly PetWardrobeItem[]
  furColors?: PetFurColors | null
}>(), { outfitReady: true, species: DEFAULT_PET_SPECIES, wardrobeMotion: true })
const emit = defineEmits<{ status: [status: Status] }>()
const assetUrl = usePetWardrobeAssetUrl()
const { loadPetRig, bundledPreviews, resolveFurColors } = usePetRive()
const definition = PET_SPECIES[props.species]
const characterRoot = ref<HTMLElement>()
const canvas = ref<HTMLCanvasElement | null>(null)
const stainMarks: (SVGGElement | null)[] = []
const visibleStains = computed(() => props.dirt?.flatMap((patch, id) => patch.opacity > 0 ? [{ id, patch }] : []) ?? [])
const status = ref<Status>('loading')
const modelReady = ref(false)
const hasRenderedOutfit = ref(false)
const frameAvailable = ref(false)
const showCanvas = computed(() => hasRenderedOutfit.value && props.outfitReady && frameAvailable.value)
let player: Rive | undefined
let decodeImage: typeof import('@rive-app/canvas-lite')['decodeImage'] | undefined
let resizeObserver: ResizeObserver | undefined
let disposed = false
let furBindings: { value: number }[] = []
const idleMood = PET_STATUSES.calm.mood
const sleepingMood = PET_STATUSES.sleeping.mood
// These clips in Briar Care loop after 180 frames at 60 fps. The others run for 240.
const threeSecondMoods = new Set<number>([
  PET_STATUSES.hydration.mood, PET_STATUSES.hygiene.mood, PET_STATUSES.critical.mood,
  PET_STATUSES.happy.mood, PET_STATUSES.needsCare.mood,
])
const bathMoods = { soap: -20, shower: -40 }
let moodBlend: { from: number; target: number; startedAt: number; duration: number } | undefined
let hasCustomExpression = false
let customExpressionOpacity: { value: number } | undefined
let moodProperty: { value: number } | undefined
type AimPoint = { x: number; y: number }
type FoodAim = AimPoint & { open: number }
type NumberBinding = { value: number }
let foodTarget: FoodAim | null = null
let foodBindings: Record<keyof FoodAim, NumberBinding> | undefined
let tickleTarget: AimPoint | null = null
let ballTarget: AimPoint | null = null
let ballReaction: Animation | undefined
let tickleBindings: Record<'tilt' | 'heartX' | 'heartY', NumberBinding> | undefined
let lastAimFrame = 0
let actionAnimation: { name: string; elapsed: number; duration: number; from: number } | undefined
// Clip lengths in frames at 60 fps, shared by the three care rigs.
const actionFrames: Record<string, number> = { celebrate: 90, feed: 64, drink: 150, wash: 180, play: 180, pet: 90, tickle: 56 }
const expressionReturnSeconds = 0.22

function easeExpression(progress: number) {
  const t = Math.min(1, Math.max(0, progress))
  return t * t * (3 - 2 * t)
}

function animatedExpressionWeight() {
  const anticipation = easeExpression((foodBindings?.open.value ?? 0) / 0.4)
  if (!actionAnimation) return anticipation
  const { elapsed, duration, from } = actionAnimation
  const enter = from + (1 - from) * easeExpression(elapsed / 0.09)
  const exit = 1 - easeExpression((elapsed - duration) / expressionReturnSeconds)
  return Math.max(anticipation, enter * exit)
}

function updateExpressionOpacity(mood: number) {
  if (!customExpressionOpacity) return
  const calm = 1 - easeExpression(Math.abs(mood - idleMood) / (sleepingMood - idleMood))
  const opacity = hasCustomExpression ? calm * (1 - animatedExpressionWeight()) : 0
  if (customExpressionOpacity.value !== opacity) customExpressionOpacity.value = opacity
}

function aimAtFood(target: FoodAim | null) {
  foodTarget = target
  if (!lastAimFrame) lastAimFrame = performance.now()
}

function aimAtTickle(target: AimPoint | null) {
  if (!target && !tickleTarget) return
  tickleTarget = target
  if (!lastAimFrame) lastAimFrame = performance.now()
}

function aimAtBall(target: AimPoint | null) {
  if (target && reducedMotion?.matches) return
  if (!target && !ballTarget) return
  ballTarget = target
  if (!lastAimFrame) lastAimFrame = performance.now()
}

const ballMotion = {
  rabbit: { hop: 9, tilt: 8, duration: 390 },
  cat: { hop: 3, tilt: 12, duration: 290 },
  dog: { hop: 6, tilt: 9, duration: 350 },
}

function batAtBall({ x, y, strength }: AimPoint & { strength: number }) {
  if (!props.active || props.sleeping || status.value !== 'ready' || reducedMotion?.matches) return
  const { hop, tilt, duration } = ballMotion[props.species]
  const reach = 2 + strength * 3
  const lift = hop * (.55 + strength * .45) + Math.max(0, -.55 - y) * 6
  ballReaction?.cancel()
  ballReaction = characterRoot.value?.animate([
    { transform: 'none' },
    { transform: `translate(${x * reach}%, ${-lift}%) rotate(${x * tilt}deg)`, offset: .24 },
    { transform: 'translateY(1.5%) scaleY(.97)', offset: .74 },
    { transform: 'none' },
  ], { duration, easing: 'ease-out' })
}

function resetBallReaction() {
  aimAtBall(null)
  ballReaction?.cancel()
  ballReaction = undefined
}

function advanceAim() {
  if (!lastAimFrame) return
  const now = performance.now()
  const blend = 1 - Math.exp(-(now - lastAimFrame) / 70)
  const open = foodTarget?.open ?? 0
  const { x, y } = ballTarget ?? tickleTarget ?? { x: 0, y: 0 }
  let settled = true
  function move(binding: NumberBinding, target: number) {
    const delta = target - binding.value
    if (Math.abs(delta) < .005) binding.value = target
    else {
      binding.value += delta * blend
      settled = false
    }
  }
  if (foodBindings) {
    move(foodBindings.open, open)
    move(foodBindings.x, (foodTarget?.x ?? 0) * open * 9 + x * 14)
    move(foodBindings.y, (foodTarget?.y ?? 0) * open * 6 + y * 10)
  }
  if (tickleBindings) move(tickleBindings.tilt, x * 0.22)
  lastAimFrame = settled ? 0 : now
}

function positionTickleHeart(target: AimPoint | null) {
  if (!tickleBindings) return
  // Offset from the start of the heart's rising path to just above the touch in the 512px artboard.
  tickleBindings.heartX.value = target ? -145 + target.x * 159 : 0
  tickleBindings.heartY.value = target ? 40 + target.y * 159 : 0
}

const imageSlots = {
  pet_fur: 'furImage', clothes: 'clothesImage', pet_neckwear: 'neckwearImage',
  pet_eyewear: 'eyewearImage', pet_headwear: 'headwearImage', pet_face: 'faceImage', pet_expression: 'expressionImage',
  pet_left_shoe: 'leftShoeImage', pet_right_shoe: 'rightShoeImage',
  pet_left_held_item: 'leftHeldItemImage', pet_right_held_item: 'rightHeldItemImage'
} satisfies Record<PetWardrobeSlot, string>
const slots = Object.keys(imageSlots) as PetWardrobeSlot[]
const applied = new Map<PetWardrobeSlot, string>()
const gifSlots = new Map<PetWardrobeSlot, {
  art: PetWardrobeArt
  source: string
  animation?: WardrobeGif
  loading: boolean
  startedAt: number
  requestedAt: number
  frame: number
  pending: boolean
  encoded: Map<number, Uint8Array>
}>()
let reducedMotion: MediaQueryList | undefined
let paintedKey: string | undefined
let nextPaint: { key: string; frames: number } | undefined
const wardrobe = computed(() => {
  return slots.map(slot => {
    const item = props.items?.find(item => item.slot === slot && item.id === props.outfit[slot])
    const art = item && wardrobeArtForSpecies(item, props.species)
    return { slot, art, key: art ? JSON.stringify(art) : '' }
  })
})
const coat = computed(() => props.items?.find(item => item.slot === 'pet_fur' && item.id === props.outfit.pet_fur))
const wardrobeKey = computed(() => JSON.stringify([
  wardrobe.value.map(({ key }) => key), coat.value?.furPalettePath, coat.value?.furTone, props.furColors
]))
const appearanceKey = computed(() => `${props.species}:${props.sleeping ? 'sleep' : 'awake'}:${wardrobeKey.value}`)
const placeholder = computed(() => (props.cachePreview && props.outfitReady && petAppearanceFrames.get(appearanceKey.value)) ||
  bundledPreviews[props.species])

function advanceWardrobeGifs() {
  const model = player?.viewModelInstance
  const decode = decodeImage
  if (!model || !decode || !gifSlots.size || props.still || !props.wardrobeMotion || !props.active ||
      status.value !== 'ready' || document.hidden || reducedMotion?.matches) return

  const now = performance.now()
  for (const [slot, entry] of gifSlots) {
    if (!entry.animation) {
      if (entry.loading) continue
      entry.loading = true
      void loadPetWardrobeGif(entry.source).then(animation => {
        entry.animation = animation
        entry.startedAt = performance.now()
      }).catch(() => {
        if (gifSlots.get(slot) === entry) gifSlots.delete(slot)
      })
      continue
    }

    const index = petWardrobeGifFrame(entry.animation, now - entry.startedAt, entry.art.gifSpeed ?? 1)
    if (entry.pending || index === entry.frame || now - entry.requestedAt < 50) continue
    const target = model.image(imageSlots[slot])
    if (!target) continue
    const frame = entry.animation.frames[index].pixels
    entry.pending = true
    entry.requestedAt = now
    void (async () => {
      const bytes = entry.encoded.get(index) ?? await rasterizePetWardrobeArt(entry.art, assetUrl, frame)
      if (disposed || gifSlots.get(slot) !== entry) return
      entry.encoded.set(index, bytes)
      const texture = await decode(bytes)
      try {
        if (!disposed && props.active && !props.still && !reducedMotion?.matches && gifSlots.get(slot) === entry) {
          target.value = texture
          entry.frame = index
        }
      } finally {
        texture.unref()
      }
    })().catch(() => {
      if (gifSlots.get(slot) === entry) gifSlots.delete(slot)
    }).finally(() => { entry.pending = false })
  }
}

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
  const bindings = Array.from({ length: 31 }, (_, index) => viewModel.color(`furColor${index}`))
  if (bindings.some(binding => !binding)) return false
  furBindings = bindings.filter(binding => binding !== null)
  return true
}

watch([modelReady, () => props.outfitReady, () => props.active, wardrobeKey], async ([loaded, ready, active, key], _, onCleanup) => {
  nextPaint = undefined
  if (!ready) {
    hasRenderedOutfit.value = false
    setStatus('loading')
  }
  const model = player?.viewModelInstance
  const decode = decodeImage
  if (!loaded || !ready || !active || !model || !decode) return
  if (paintedKey === key && hasRenderedOutfit.value && status.value === 'ready') return

  setStatus('loading')
  let current = true
  onCleanup(() => { current = false })
  const choices = wardrobe.value
  const changes = choices.filter(choice => applied.get(choice.slot) !== choice.key)
  const [prepared, colors] = await Promise.all([
    Promise.allSettled(changes.map(async ({ slot, key, art }) => ({
      slot, key, art,
      texture: art ? await decode(await preparePetWardrobeTexture(props.species + key, art, assetUrl)) : null
    }))),
    resolveFurColors(coat.value?.furPalettePath, coat.value?.furTone, props.furColors).catch(() => undefined)
  ])
  const textures = prepared.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
  try {
    if (!current || disposed || !props.active || !props.outfitReady || key !== wardrobeKey.value) return
    if (!colors || prepared.some(result => result.status === 'rejected')) {
      setStatus('error')
      return
    }
    for (const { slot, key, art, texture } of textures) {
      model.image(imageSlots[slot])!.value = texture
      const source = art && petWardrobeGifSource(art, assetUrl)
      if (art && source) {
        gifSlots.set(slot, {
          art, source, loading: false, startedAt: 0, requestedAt: -Infinity,
          frame: 0, pending: false, encoded: new Map()
        })
      } else {
        gifSlots.delete(slot)
      }
      if (slot === 'pet_expression') {
        hasCustomExpression = Boolean(texture)
        updateExpressionOpacity(model.number('mood')!.value)
      }
      applied.set(slot, key)
    }
    furBindings.forEach((binding, index) => { binding.value = colors[index]! })
    nextPaint = { key, frames: 0 }
    player?.startRendering()
  } catch {
    setStatus('error')
  } finally {
    for (const { texture } of textures) texture?.unref()
  }
}, { flush: 'post' })

watch([modelReady, () => props.sleeping, () => props.bathReaction, () => props.mood], ([loaded, sleeping, bathReaction, statusMood]) => {
  if (!loaded) return
  const mood = player?.viewModelInstance?.number('mood')
  if (!mood) return
  const target = sleeping ? sleepingMood : bathReaction ? bathMoods[bathReaction] : statusMood ?? idleMood
  const from = mood.value
  moodBlend = undefined
  if (props.still || status.value !== 'ready' || !props.active || from > sleepingMood || target > sleepingMood ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    mood.value = target
    updateExpressionOpacity(target)
    return
  }
  if (from === target) return
  const duration = target === sleepingMood ? 1100 : from > idleMood ? 650 : 160
  moodBlend = { from, target, startedAt: performance.now(), duration }
})

const dirtBindings: {
  x: { value: number }; y: { value: number }
  localX: { value: number }; localY: { value: number }
}[] = []
const foamBindings: { opacity: { value: number }; angle?: { value: number }; x?: { value: number }; y?: { value: number } }[] = []

watchEffect(() => {
  if (!modelReady.value) return
  dirtBindings.forEach((binding, id) => {
    const patch = props.dirt?.[id]
    if (patch) {
      if (binding.localX.value !== patch.localX) binding.localX.value = patch.localX
      if (binding.localY.value !== patch.localY) binding.localY.value = patch.localY
    }
  })
  foamBindings.forEach(({ opacity, angle }, id) => {
    const patch = props.foam?.[id]
    const amount = patch?.amount ?? 0
    if (opacity.value !== amount) opacity.value = amount
    if (patch && angle && angle.value !== patch.angle) angle.value = patch.angle
  })
})

function foamPosition(id: number) {
  if (id < PET_DIRT_SPOT_COUNT) return dirtPosition(id)
  const binding = foamBindings[id]
  if (binding?.x && binding.y) {
    return { x: binding.x.value / 512, y: binding.y.value / 512 }
  }
}

function dirtPosition(id: number) {
  const binding = dirtBindings[id]
  if (binding) return { x: binding.x.value / 512, y: binding.y.value / 512 }
}

function placeStains() {
  for (const { patch, id } of visibleStains.value) {
    const mark = stainMarks[id]
    if (!mark) continue
    const point = dirtPosition(id)
    const x = point ? point.x * 512 : 256 + patch.localX
    const y = point ? point.y * 512 : (id < 4 ? 312 : 420) + patch.localY
    const transform = `translate(${Math.round(x)} ${Math.round(y)})`
    if (mark.getAttribute('transform') !== transform) mark.setAttribute('transform', transform)
  }
}

function trigger(name: string) {
  if (status.value !== 'ready') return
  const model = player?.viewModelInstance
  if (!model) return
  const animation = model.trigger(name)
  if (!animation) return
  if (name === 'tickle') positionTickleHeart(tickleTarget)
  else if (actionAnimation?.name === 'tickle') positionTickleHeart(null)
  if (actionFrames[name]) {
    actionAnimation = { name, elapsed: 0, duration: actionFrames[name] / 60 + 0.14, from: animatedExpressionWeight() }
  }
  animation.trigger()
}

function widgetStepper() {
  const rive = player
  if (!rive || !moodProperty || status.value !== 'ready') return
  const runtime = rive as unknown as {
    artboard: Artboard
    renderer: CanvasRenderer
    alignRenderer(): void
    advanceAndReportChanges(seconds: number): boolean
    runtime: {
      resolveAnimationFrame(): void
    }
  }
  const { artboard, renderer } = runtime
  const mood = props.sleeping ? sleepingMood : props.mood ?? idleMood
  rive.stopRendering()
  moodBlend = undefined
  moodProperty.value = mood
  updateExpressionOpacity(mood)
  return {
    seconds: threeSecondMoods.has(mood) ? 3 : 4,
    draw(elapsed: number) {
      if (disposed) return false
      runtime.advanceAndReportChanges(elapsed)
      renderer.clear()
      renderer.save()
      runtime.alignRenderer()
      artboard.draw(renderer)
      renderer.restore()
      renderer.flush()
      runtime.runtime.resolveAnimationFrame()
      return true
    },
  }
}

function hasRenderedWidgetMood(mood: number) {
  return status.value === 'ready' && !moodBlend && !tickleTarget && !lastAimFrame &&
    actionAnimation?.name !== 'tickle' && moodProperty?.value === mood
}

defineExpose({ trigger, foamPosition, aimAtFood, aimAtTickle, aimAtBall, batAtBall, resetBallReaction, widgetStepper, hasRenderedWidgetMood })

watch([canvas, () => props.active, () => props.still], async ([surface, active]) => {
  if (player) {
    if (!active || (props.still && frameAvailable.value && hasRenderedOutfit.value && status.value === 'ready')) {
      player.stopRendering()
    } else if (status.value !== 'error') {
      player.startRendering()
    }
    return
  }
  if (!surface || !active) return

  try {
    const [{ Alignment, Fit, Layout, Rive, decodeImage: decode }, riveFile] =
      await Promise.all([loadPetRiveRuntime(), loadPetRig(props.species)])
    if (disposed || player || !props.active || canvas.value !== surface) return

    decodeImage = decode
    reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    setStatus('loading')
    const probe = document.createElement('canvas')
    probe.width = probe.height = 8
    const pixels = probe.getContext('2d', { willReadFrequently: true })
    if (!pixels) { setStatus('error'); return }
    let nextProbe = 0
    player = new Rive({
      riveFile,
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
        moodProperty = mood
        const model = player.viewModelInstance!
        const x = model.number('foodAimX')
        const y = model.number('foodAimY')
        const open = model.number('foodMouth')
        if (x && y && open) foodBindings = { x, y, open }
        const tilt = model.number('tickleTilt')
        const heartX = model.number('tickleHeartX')
        const heartY = model.number('tickleHeartY')
        if (tilt && heartX && heartY) tickleBindings = { tilt, heartX, heartY }
        for (let id = 0; id < PET_DIRT_SPOT_COUNT; id++) {
          const opacity = model.number(`dirt${id}`)
          const x = model.number(`dirt${id}X`)
          const y = model.number(`dirt${id}Y`)
          const localX = model.number(`dirt${id}LocalX`)
          const localY = model.number(`dirt${id}LocalY`)
          if (opacity && x && y && localX && localY) {
            // Keep the bone anchors. The visible marks are drawn above the outfit.
            opacity.value = 0
            dirtBindings[id] = { x, y, localX, localY }
          }
        }
        for (let id = 0; id < PET_FOAM_SPOT_COUNT; id++) {
          const opacity = model.number(`foam${id}`)
          if (!opacity) continue
          const x = id >= PET_DIRT_SPOT_COUNT ? model.number(`foam${id}X`) ?? undefined : undefined
          const y = id >= PET_DIRT_SPOT_COUNT ? model.number(`foam${id}Y`) ?? undefined : undefined
          foamBindings[id] = { opacity, angle: model.number(`foamAngle${id}`) ?? undefined, x, y }
        }
        let lastWidth = 0
        let lastHeight = 0
        let lastRatio = 0
        const resize = () => {
          const width = surface.clientWidth
          const height = surface.clientHeight
          if (!width || !height) return
          const ratio = Math.min(window.devicePixelRatio || 1, 2, 512 / width)
          if (width === lastWidth && height === lastHeight && ratio === lastRatio) return
          lastWidth = width
          lastHeight = height
          lastRatio = ratio
          const redraw = frameAvailable.value && props.active && !props.still && !!document.timeline?.currentTime
          // Rive redraws synchronously on resize when no animation frame is queued.
          if (redraw) player?.stopRendering()
          else if (props.cachePreview) frameAvailable.value = false
          player?.resizeDrawingSurfaceToCanvas(ratio)
          if (redraw || (props.cachePreview && props.active && props.still && status.value === 'ready')) player?.startRendering()
        }
        resizeObserver = new ResizeObserver(resize)
        resizeObserver.observe(surface)
        resize()
        modelReady.value = true
        if (!props.active) player.stopRendering()
      },
      onAdvance: ({ data }) => {
        advanceAim()
        if (actionAnimation && typeof data === 'number') {
          actionAnimation.elapsed += data
          if (actionAnimation.elapsed >= actionAnimation.duration + expressionReturnSeconds) {
            if (actionAnimation.name === 'tickle') positionTickleHeart(null)
            actionAnimation = undefined
          }
        }
        const mood = moodProperty
        if (moodBlend) {
          const progress = Math.min(1, (performance.now() - moodBlend.startedAt) / moodBlend.duration)
          const eased = progress * progress * (3 - 2 * progress)
          if (mood) mood.value = moodBlend.from + (moodBlend.target - moodBlend.from) * eased
          if (progress === 1) moodBlend = undefined
        }
        if (mood && hasCustomExpression) updateExpressionOpacity(mood.value)
        if (!modelReady.value) return
        advanceWardrobeGifs()
        placeStains()
        if (!frameAvailable.value && props.active && surface.width && surface.height && performance.now() >= nextProbe) {
          nextProbe = performance.now() + 100
          pixels.clearRect(0, 0, 8, 8)
          pixels.drawImage(surface, 0, 0, 8, 8)
          const sample = pixels.getImageData(0, 0, 8, 8).data
          // Rive can start with an opaque splash. The pet is drawn on a transparent surface.
          frameAvailable.value = [3, 31, 227, 255].every(index => sample[index]! < 10) &&
            sample.some((alpha, index) => index % 4 === 3 && alpha > 180)
          if (frameAvailable.value && props.still && !nextPaint && status.value === 'ready') player?.stopRendering()
        }
        if (frameAvailable.value && props.active && props.outfitReady &&
            nextPaint?.key === wardrobeKey.value && ++nextPaint.frames >= 2) {
          paintedKey = nextPaint.key
          nextPaint = undefined
          hasRenderedOutfit.value = true
          setStatus('ready')
          if (props.still) player?.stopRendering()
        }
      },
      onLoadError: () => { if (!disposed) setStatus('error') }
    })
  } catch {
    if (!disposed) setStatus('error')
  }
}, { flush: 'post' })

watch(status, (state, _, onCleanup) => {
  if (state !== 'ready' || !props.cachePreview || props.bathReaction) return
  const key = appearanceKey.value
  const frame = requestAnimationFrame(() => {
    const surface = canvas.value
    if (!surface || !showCanvas.value || key !== appearanceKey.value || paintedKey !== wardrobeKey.value) return
    try { rememberPetAppearance(key, surface) } catch { /* The bundled image remains available. */ }
  })
  onCleanup(() => cancelAnimationFrame(frame))
}, { flush: 'post' })

onBeforeUnmount(() => {
  disposed = true
  resetBallReaction()
  gifSlots.clear()
  resizeObserver?.disconnect()
  player?.cleanup()
  player = undefined
})
</script>

<template>
  <div ref="characterRoot" class="pet-character" :class="{ 'is-ready': showCanvas }" aria-hidden="true">
    <Transition v-if="!hidePlaceholder" name="pet-placeholder">
      <img v-if="!showCanvas" :src="placeholder" class="pet-placeholder" alt="" draggable="false" />
    </Transition>
    <canvas ref="canvas" />
    <svg v-if="visibleStains.length" class="pet-stains" viewBox="0 0 512 512" aria-hidden="true">
      <g v-for="{ patch, id } in visibleStains" :key="id" :ref="el => { stainMarks[id] = el as SVGGElement | null }"
        :opacity="patch.opacity">
        <g :transform="`rotate(${id * 47})`" fill="#76563e">
          <ellipse rx="12" ry="7" opacity=".78" />
          <ellipse cx="7" cy="-4" rx="6" ry="4" />
          <circle cx="-11" cy="5" r="3" />
        </g>
      </g>
    </svg>
  </div>
</template>

<style scoped>
.pet-character { position: relative; width: 100%; aspect-ratio: 1; transform-origin: 50% 83%; pointer-events: none; }
.pet-placeholder, .pet-character canvas { position: absolute; inset: 0; display: block; width: 100%; height: 100%; }
.pet-placeholder { z-index: 1; object-fit: contain; }
.pet-placeholder-leave-active { transition: opacity 120ms ease-out; }
.pet-placeholder-leave-to { opacity: 0; }
.pet-character:not(.is-ready) canvas, .pet-character:not(.is-ready) .pet-stains { opacity: 0; visibility: hidden; }
.pet-stains { position: absolute; z-index: 2; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.pet-stains > g:not([transform]) { visibility: hidden; }
:global(.dn-pet-loading) { animation: pet-loading-visible 0s 240ms both; }
@keyframes pet-loading-visible {
  from { opacity: 0; }
  to { opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .pet-placeholder-leave-active { transition: none; }
}
</style>
