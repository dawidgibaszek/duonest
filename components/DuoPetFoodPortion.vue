<script setup lang="ts">
import { restaurantOutline } from 'ionicons/icons'
import type { PetFridge } from '~/functions/src/petFood'
import type { PetLiveItem, PetPoint } from '~/utils/petLive'

const props = defineProps<{
  item: PetFridge['items'][number]
  character: HTMLElement
  disabled: boolean
  consume: () => Promise<void>
  live?: PetLiveItem
}>()
const emit = defineEmits<{ aim: [target: { x: number; y: number; open: number } | null]; putBack: [] }>()
const scene = ref<HTMLElement>()
const button = ref<HTMLButtonElement>()
const home = { x: .46, y: .89 }
const position = ref<PetPoint>(home)
const remote = computed(() => {
  const frame = props.live?.remote
  if (frame?.item === props.item.id && (frame.phase === 'ready' || frame.phase === 'held' || frame.phase === 'serving')) return frame
  return null
})
const grab = shallowRef<{ live?: PetLiveItem; claim: Promise<boolean>; initialLease?: string; confirmed: boolean }>()
const submitting = ref(false)
const held = computed(() => Boolean(grab.value && !submitting.value))
const displayPosition = computed(() => grab.value ? position.value : remote.value ?? position.value)
let pointerId: number | undefined
let inFeedingZone = false
let offset = { x: 0, y: 0 }
let consuming = false

function freePointer() {
  const id = pointerId
  pointerId = undefined
  if (id !== undefined && button.value?.hasPointerCapture(id)) button.value.releasePointerCapture(id)
}

function putDown(releaseLease = true) {
  const attempt = grab.value
  grab.value = undefined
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
  const live = props.live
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
  const body = props.character.getBoundingClientRect()
  if (!body.width || !body.height) {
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

async function release() {
  const attempt = grab.value
  if (!attempt || submitting.value) return
  if (!inFeedingZone || props.disabled) {
    putDown()
    emit('putBack')
    return
  }
  submitting.value = true
  freePointer()
  try {
    if (!await attempt.claim || grab.value !== attempt) return
    if (props.disabled) {
      putDown()
      return
    }
    attempt.live?.move('held', position.value)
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
  if (event.detail !== 0 || props.disabled || submitting.value || pointerId !== undefined ||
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
watch(() => props.disabled, disabled => { if (disabled && held.value) putDown() })
onBeforeUnmount(() => putDown(!consuming))
</script>

<template>
  <div ref="scene" class="food-floor">
    <span id="pet-food-drag-help" hidden>Puść porcję na mordce zwierzaka. Na klawiaturze naciśnij Enter, aby ją podnieść, przesuń strzałkami i ponownie naciśnij Enter, aby ją puścić.</span>
    <button ref="button" type="button" class="food-portion dn-button-preview"
      :class="{ 'is-held': held, 'is-remote': remote && !grab }"
      :style="{ left: `${displayPosition.x * 100}%`, top: `${displayPosition.y * 100}%` }"
      :aria-label="remote?.phase === 'held' ? `Przejmij: ${item.label}` : item.label"
      aria-describedby="pet-food-drag-help" :aria-pressed="held"
      :aria-busy="submitting" :disabled="disabled || submitting || remote?.phase === 'serving'"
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
.food-portion.is-remote { transition: top 80ms linear, left 80ms linear; }
.food-portion[aria-busy="true"] { visibility: hidden; }
.food-portion:focus-visible { outline: 2px solid var(--dn-accent-ink); outline-offset: 2px; }
.food-portion img { width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
.food-portion ion-icon { font-size: 22px; pointer-events: none; }
@media (prefers-reduced-motion: reduce) {
  .food-portion.is-remote { transition: none; }
}
</style>
