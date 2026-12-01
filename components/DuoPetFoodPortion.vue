<script setup lang="ts">
import { restaurantOutline } from 'ionicons/icons'
import type { PetFridge } from '~/functions/src/petFood'

const props = defineProps<{
  item: PetFridge['items'][number]
  character: HTMLElement
  disabled: boolean
  consume: () => Promise<void>
}>()
const emit = defineEmits<{ aim: [target: { x: number; y: number; open: number } | null]; putBack: [] }>()
const scene = ref<HTMLElement>()
const button = ref<HTMLButtonElement>()
const home = { x: .46, y: .89 }
const position = ref(home)
const held = ref(false)
const submitting = ref(false)
let pointerId: number | undefined
let atMouth = false
let offset = { x: 0, y: 0 }

function putDown() {
  atMouth = false
  emit('aim', null)
  held.value = false
  const id = pointerId
  pointerId = undefined
  if (id !== undefined && button.value?.hasPointerCapture(id)) button.value.releasePointerCapture(id)
  position.value = home
}

function lift(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || props.disabled || submitting.value || !button.value) return
  const bounds = button.value.getBoundingClientRect()
  offset = { x: event.clientX - bounds.left - bounds.width / 2, y: event.clientY - bounds.top - bounds.height / 2 }
  pointerId = event.pointerId
  held.value = true
  button.value.setPointerCapture(event.pointerId)
}

function move(x: number, y: number) {
  const bounds = scene.value?.getBoundingClientRect()
  if (!bounds || !button.value || props.disabled || submitting.value) return
  const half = button.value.offsetWidth / 2
  x = Math.min(bounds.right - half, Math.max(bounds.left + half, x))
  y = Math.min(bounds.bottom - half, Math.max(bounds.top + half, y))
  position.value = { x: (x - bounds.left) / bounds.width, y: (y - bounds.top) / bounds.height }

  const body = props.character.getBoundingClientRect()
  if (!body.width || !body.height) return putDown()
  const dx = ((x - body.left) / body.width - .5) / .09
  const dy = ((y - body.top) / body.height - .62) / .09
  const distance = Math.hypot(dx, dy)
  atMouth = distance <= 1
  const open = Math.min(1, Math.max(0, 2 - distance))
  emit('aim', open ? { x: dx / Math.max(1, distance), y: dy / Math.max(1, distance), open } : null)
}

async function release() {
  const feed = atMouth && held.value && !props.disabled && !submitting.value
  putDown()
  if (!feed) {
    emit('putBack')
    return
  }
  submitting.value = true
  try {
    await props.consume()
  } finally {
    submitting.value = false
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
  if (event.detail !== 0 || props.disabled || submitting.value || pointerId !== undefined) return
  if (held.value) void release()
  else held.value = true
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
  }
  if (!direction || !button.value) return
  event.preventDefault()
  const bounds = button.value.getBoundingClientRect()
  move(bounds.left + bounds.width / 2 + direction[0] * 8, bounds.top + bounds.height / 2 + direction[1] * 8)
}

watch(() => props.disabled, disabled => { if (disabled && held.value) putDown() })
onBeforeUnmount(putDown)
</script>

<template>
  <div ref="scene" class="food-floor">
    <span id="pet-food-drag-help" hidden>Puść porcję przy pyszczku. Na klawiaturze naciśnij Enter, aby ją podnieść, przesuń strzałkami i ponownie naciśnij Enter, aby ją puścić.</span>
    <button ref="button" type="button" class="food-portion dn-button-preview"
      :class="{ 'is-held': held }" :style="{ left: `${position.x * 100}%`, top: `${position.y * 100}%` }"
      :aria-label="item.label" aria-describedby="pet-food-drag-help" :aria-pressed="held"
      :aria-busy="submitting" :disabled="disabled || submitting"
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
.food-portion[aria-busy="true"] { visibility: hidden; }
.food-portion:focus-visible { outline: 2px solid var(--dn-accent-ink); outline-offset: 2px; }
.food-portion img { width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
.food-portion ion-icon { font-size: 22px; pointer-events: none; }
</style>
