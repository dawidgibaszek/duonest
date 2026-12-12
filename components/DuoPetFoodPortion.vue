<script setup lang="ts">
import { usePetLiveItem } from '~/composables/useDuoPetLive'
import { restaurantOutline } from 'ionicons/icons'
import type { PetFridge } from '~/functions/src/petFood'
import type { PetLiveItem, PetPoint } from '~/utils/petLive'

const props = defineProps<{
  item: PetFridge['items'][number]
  character: HTMLElement
  fridge?: HTMLElement
  disabled: boolean
  preview: () => (() => void) | undefined
  consume: () => Promise<void>
  live?: PetLiveItem
}>()
const emit = defineEmits<{ aim: [target: { x: number; y: number; open: number } | null]; putBack: [] }>()
const scene = ref<HTMLElement>()
const sharedItem = usePetLiveItem(props, scene)
const button = ref<HTMLButtonElement>()
const home = { x: .46, y: .89 }
const position = ref<PetPoint>(home)
const remote = computed(() => {
  const frame = sharedItem.value?.remote
  if (frame?.item === props.item.id && (frame.phase === 'ready' || frame.phase === 'held' || frame.phase === 'serving')) return frame
  return null
})
const grab = shallowRef<{ live?: PetLiveItem; claim: Promise<boolean>; initialLease?: string; confirmed: boolean }>()
const submitting = ref(false)
const returnFlight = shallowRef<Animation>()
const held = computed(() => Boolean(grab.value && !submitting.value && !returnFlight.value))
const overFridge = ref(false)
const displayPosition = computed(() => grab.value ? position.value : remote.value ?? position.value)
let pointerId: number | undefined
let inFeedingZone = false
let offset = { x: 0, y: 0 }
let consuming = false
let endPreview: (() => void) | undefined

function freePointer() {
  const id = pointerId
  pointerId = undefined
  if (id !== undefined && button.value?.hasPointerCapture(id)) button.value.releasePointerCapture(id)
}

function putDown(releaseLease = true) {
  returnFlight.value?.cancel()
  returnFlight.value = undefined
  endPreview?.()
  endPreview = undefined
  const attempt = grab.value
  grab.value = undefined
  overFridge.value = false
  inFeedingZone = false
  emit('aim', null)
  freePointer()
  position.value = home
  if (releaseLease) attempt?.live?.release()
}

function beginGrab(x: number, y: number) {
  const bounds = scene.value?.getBoundingClientRect()
  if (!bounds?.width || !bounds.height) return false
  position.value = {
    x: Math.max(0, Math.min(1, (x - bounds.left) / bounds.width)),
    y: Math.max(0, Math.min(1, (y - bounds.top) / bounds.height))
  }
  const live = sharedItem.value
  const initialLease = remote.value?.lease
  const claim = live?.claim(props.item.id, position.value).catch(() => false) ?? Promise.resolve(true)
  const attempt = { live, claim, initialLease, confirmed: false }
  grab.value = attempt
  inFeedingZone = aimAt(x, y)
  void claim.then(accepted => {
    if (grab.value !== attempt) return
    if (!accepted) {
      putDown(false)
      return
    }
    attempt.confirmed = true
    live?.move('held', position.value)
  })
  return true
}

function lift(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || props.disabled || submitting.value || grab.value ||
      remote.value?.phase === 'serving' || !button.value) return
  const bounds = button.value.getBoundingClientRect()
  const x = bounds.left + bounds.width / 2
  const y = bounds.top + bounds.height / 2
  if (!beginGrab(x, y)) return
  offset = { x: event.clientX - x, y: event.clientY - y }
  pointerId = event.pointerId
  button.value.setPointerCapture(event.pointerId)
}

function aimAt(x: number, y: number) {
  const fridge = props.fridge?.getBoundingClientRect()
  overFridge.value = !!fridge && x >= fridge.left && x <= fridge.right && y >= fridge.top && y <= fridge.bottom
  const body = props.character.getBoundingClientRect()
  if (overFridge.value || !body.width || !body.height) {
    emit('aim', null)
    return false
  }
  const faceX = (x - body.left) / body.width - .5
  const faceY = (y - body.top) / body.height
  const faceDistance = Math.hypot(faceX / .28, (faceY - .545) / .195)

  const mouthX = faceX / .09
  const mouthY = (faceY - .62) / .09
  const aimScale = Math.max(1, Math.hypot(mouthX, mouthY))
  const open = Math.min(1, Math.max(0, 3 - 2 * faceDistance))
  emit('aim', open ? { x: mouthX / aimScale, y: mouthY / aimScale, open } : null)
  return faceDistance <= 1
}

function move(x: number, y: number) {
  const bounds = scene.value?.getBoundingClientRect()
  const attempt = grab.value
  if (!attempt || !bounds?.width || !bounds.height || !button.value || props.disabled || submitting.value) return
  const half = button.value.offsetWidth / 2
  x = Math.min(bounds.right - half, Math.max(bounds.left + half, x))
  y = Math.min(bounds.bottom - half, Math.max(bounds.top + half, y))
  position.value = { x: (x - bounds.left) / bounds.width, y: (y - bounds.top) / bounds.height }
  inFeedingZone = aimAt(x, y)
  if (attempt.confirmed) attempt.live?.move('held', position.value)
}

function flyToFridge() {
  const food = button.value
  const floor = scene.value?.getBoundingClientRect()
  const target = props.fridge?.getBoundingClientRect()
  if (!food || !floor?.width || !target?.width) return
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (reduced) return food.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 130, fill: 'forwards' })

  // The final pointer position may still be waiting for Vue's next paint.
  const dx = target.left + target.width / 2 - (floor.left + position.value.x * floor.width)
  // Aim for the lower door so a throw across the floor stays below the mouth.
  const dy = target.top + target.height * .69 - (floor.top + position.value.y * floor.height)
  const distance = Math.hypot(dx, dy)
  const lift = Math.min(72, distance * .3, floor.height * .11)
  const frames = Array.from({ length: 21 }, (_, i) => {
    const t = i / 20
    const arc = 4 * t * (1 - t)
    const y = dy * t - lift * arc
    const scale = 1 + .06 * arc - .88 * t ** 4
    return {
      transform: `translate(-50%, -50%) translate(${dx * t}px, ${y}px) rotate(${Math.sign(dx) * 16 * arc}deg) scale(${scale})`,
      opacity: Math.min(1, (1 - t) * 5)
    }
  })
  return food.animate(frames, {
    duration: Math.min(520, 285 + distance * .45), easing: 'cubic-bezier(.28, .08, .55, .91)', fill: 'forwards'
  })
}

async function release() {
  const attempt = grab.value
  if (!attempt || submitting.value || returnFlight.value) return
  if (!inFeedingZone || props.disabled) {
    const flight = !props.disabled && !overFridge.value && flyToFridge()
    if (flight) {
      returnFlight.value = flight
      freePointer()
      emit('aim', null)
      await Promise.all([flight.finished, attempt.claim]).catch(() => {})
      if (grab.value !== attempt || !attempt.confirmed) return
      // Keep the last frame hidden until the shared room acknowledges the return.
      await attempt.live?.release()
      if (grab.value !== attempt) return
      putDown(false)
    } else putDown()
    emit('putBack')
    return
  }
  submitting.value = true
  freePointer()
  try {
    emit('aim', null)
    endPreview = props.preview()
    if (!await attempt.claim || grab.value !== attempt) return
    if (props.disabled) {
      putDown()
      return
    }
    consuming = true
    await props.consume()
  } finally {
    consuming = false
    submitting.value = false
    if (grab.value === attempt) putDown(false)
  }
}

function drag(event: PointerEvent) {
  if (pointerId !== event.pointerId) return
  move(event.clientX - offset.x, event.clientY - offset.y)
}

function end(event: PointerEvent) {
  if (pointerId !== event.pointerId) return
  if (event.type !== 'pointerup') return putDown()
  drag(event)
  void release()
}

function keyboardToggle(event: MouseEvent) {
  if (event.detail !== 0 || props.disabled || submitting.value || returnFlight.value || pointerId !== undefined ||
      remote.value?.phase === 'serving' || !button.value) return
  if (held.value) {
    void release()
    return
  }
  const bounds = button.value.getBoundingClientRect()
  beginGrab(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)
}

function keyboardMove(event: KeyboardEvent) {
  const directions: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]
  }
  const direction = directions[event.key]
  if (direction) event.stopPropagation()
  if (!held.value || pointerId !== undefined) return
  if (event.key === 'Escape') {
    event.stopPropagation()
    putDown()
    emit('putBack')
    return
  }
  if (!direction || !button.value) return
  event.preventDefault()
  const bounds = button.value.getBoundingClientRect()
  move(bounds.left + bounds.width / 2 + direction[0] * 8, bounds.top + bounds.height / 2 + direction[1] * 8)
}

watch([remote, scene], ([frame, floor]) => {
  const attempt = grab.value
  if (attempt) {
    if (!frame || frame.phase === 'ready' || (!attempt.confirmed && frame.lease === attempt.initialLease)) return
    putDown(false)
  }
  const bounds = floor?.getBoundingClientRect()
  if (bounds?.width && bounds.height && frame && frame.phase !== 'ready') {
    aimAt(bounds.left + frame.x * bounds.width, bounds.top + frame.y * bounds.height)
  } else emit('aim', null)
}, { flush: 'post', immediate: true })
watch(() => props.disabled, disabled => { if (disabled && (held.value || returnFlight.value)) putDown() })
onBeforeUnmount(() => putDown(!consuming))
</script>

<template>
  <div ref="scene" class="food-floor">
    <span id="pet-food-drag-help" hidden>Puść porcję na mordce zwierzaka, aby go nakarmić, lub na lodówce, aby ją odłożyć. Na klawiaturze naciśnij Enter, aby ją podnieść, przesuń strzałkami i ponownie naciśnij Enter, aby ją puścić.</span>
    <button ref="button" type="button" class="food-portion dn-button-preview"
      :class="{ 'is-held': held, 'is-remote': remote && !grab, 'over-fridge': held && overFridge }"
      :style="{ left: `${displayPosition.x * 100}%`, top: `${displayPosition.y * 100}%` }"
      :aria-label="remote?.phase === 'held' ? `Przejmij: ${item.label}` : item.label"
      aria-describedby="pet-food-drag-help" :aria-pressed="held"
      :aria-busy="submitting" :disabled="disabled || submitting || !!returnFlight || remote?.phase === 'serving'"
      @pointerdown.stop="lift" @pointermove.stop="drag" @pointerup.stop="end"
      @pointercancel.stop="end" @lostpointercapture="end" @click.stop="keyboardToggle" @keydown="keyboardMove"
      @blur="held && pointerId === undefined && putDown()">
      <img v-if="item.image" :src="item.image" alt="" draggable="false">
      <ion-icon v-else :icon="restaurantOutline" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.food-floor { position: absolute; inset: 0; z-index: 3; pointer-events: none; }
.food-portion {
  position: absolute; display: grid; place-items: center; width: clamp(44px, 13%, 64px); aspect-ratio: 1;
  transform: translate(-50%, -50%); padding: 0; border: 0; border-radius: 50%;
  background: transparent; color: var(--dn-cream-ink); box-shadow: none;
  pointer-events: auto; touch-action: none; user-select: none;
}
.food-portion:not(:disabled) { cursor: grab; }
.food-portion.is-held:not(:disabled) { cursor: grabbing; }
.food-portion.over-fridge {
  background: var(--dn-cream);
  box-shadow: 0 0 0 2px var(--dn-cream-ink);
}
.food-portion.is-remote { transition: top 80ms linear, left 80ms linear; }
.food-portion[aria-busy="true"] { visibility: hidden; }
.food-portion:focus-visible { outline: 2px solid var(--dn-accent-ink); outline-offset: 2px; }
.food-portion img { width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
.food-portion ion-icon { font-size: 22px; pointer-events: none; }
@media (prefers-reduced-motion: reduce) {
  .food-portion.is-remote { transition: none; }
}
</style>
