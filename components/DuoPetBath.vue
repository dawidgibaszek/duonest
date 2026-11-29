<script lang="ts">
export interface PetDirtPatch { localX: number; localY: number; opacity: number }
</script>

<script setup lang="ts">
import { sparklesOutline } from 'ionicons/icons'
import { PET_LIMITS } from '~/functions/src/petCare'

const props = defineProps<{
  character: HTMLElement
  dirtPosition: (id: number) => Point | undefined
  bathroom: boolean
  ready: boolean
  disabled: boolean
  hygiene: number
  cycle: string
}>()
const emit = defineEmits<{ reaction: [tool?: BathTool]; clean: []; dirt: [patches: PetDirtPatch[]] }>()

type Point = { x: number; y: number }
type BathTool = 'soap' | 'shower'
type Drop = Point & { vx: number; vy: number; life: number; splashed: boolean }
// Local coordinates on the head (first four) and torso bones of the 512px artboard.
const bodyZones = [
  [-79, -5, -85, -46], [5, 79, -85, -46],
  [-97, -38, -23, 14], [38, 97, -23, 14],
  [-47, -6, -41, -20], [6, 47, -41, -20]
]
const home = { soap: { x: .79, y: .845 }, shower: { x: .23, y: .845 } }
const tools = [
  { id: 'soap', label: 'Mydło' },
  { id: 'shower', label: 'Słuchawka prysznicowa' }
] as const
const scrubRadius = .09
const scrubDistance = .29
const foamGridSize = 7
const bath = ref<HTMLElement | null>(null)
const water = ref<HTMLCanvasElement | null>(null)
const positions = reactive<Record<BathTool, Point>>({ ...home })
const held = ref<BathTool>()
const rubbed = ref<Record<number, number>>({})
type Suds = Point & { id: number; amount: number; angle: number }
const lather = reactive(new Map<number, Suds>())
// A small alpha mask from the displayed Rive pose keeps soap off the transparent background.
let silhouette: Uint8ClampedArray | undefined
const maskSize = 64

function captureSilhouette() {
  const source = props.character.querySelector('canvas')
  if (!source?.width || !source.height) return
  const mask = document.createElement('canvas')
  mask.width = mask.height = maskSize
  const context = mask.getContext('2d')
  if (!context) return
  context.drawImage(source, 0, 0, maskSize, maskSize)
  silhouette = context.getImageData(0, 0, maskSize, maskSize).data
}
let activeButton: HTMLButtonElement | undefined
let pointer: { id: number; offset: Point } | undefined
let reaction: BathTool | undefined
let reactionTimer: ReturnType<typeof setTimeout> | undefined
let drops: Drop[] = []
let frame = 0
let previousFrame = 0
let nozzle = 0
let dropCount = 0

const spots = computed(() => {
  let seed = 0
  for (const character of props.cycle) seed = Math.imul(seed, 31) + character.charCodeAt(0)
  const random = () => {
    seed = Math.imul(seed, 1664525) + 1013904223 | 0
    return (seed >>> 0) / 2 ** 32
  }
  return bodyZones.map(([left, right, top, bottom], id) => {
    const localX = left + random() * (right - left)
    const localY = top + random() * (bottom - top)
    return { id, localX, localY, order: random(),
      x: (256 + localX) / 512, y: ((id < 4 ? 312 : 420) + localY) / 512 }
  }).sort((a, b) => a.order - b.order)
})
const dirtiness = computed(() => (PET_LIMITS.full - Math.round(props.hygiene)) / PET_LIMITS.full)
const stains = computed(() => spots.value.slice(0, Math.ceil(dirtiness.value * spots.value.length)))
const foam = computed(() => Array.from(lather.values()))
const lathered = computed(() => stains.value.length > 0 && stains.value.every(spot => (rubbed.value[spot.id] ?? 0) >= scrubDistance))
const finished = computed(() => lathered.value && !foam.value.length)
const bathHint = computed(() => {
  if (finished.value && held.value === 'shower') return 'Odłóż słuchawkę, aby zakończyć kąpiel.'
  if (lathered.value && foam.value.length) return 'Przeciągnij słuchawkę nad pianę, aby ją spłukać.'
  if (!held.value && foam.value.length && !lathered.value && stains.value.length) {
    return 'Przesuń mydłem po pozostałych plamach.'
  }
  if (!held.value && !foam.value.length && props.ready && !props.disabled) {
    return 'Nałóż mydło, następnie spłucz.'
  }
  return ''
})

function positionStyle(point: Point) {
  return { left: `${point.x * 100}%`, top: `${point.y * 100}%` }
}

function stainOpacity(id: number) {
  const progress = props.bathroom ? (rubbed.value[id] ?? 0) : 0
  return (.36 + .52 * dirtiness.value) * (1 - progress / scrubDistance)
}

watchEffect(() => {
  const patches: PetDirtPatch[] = []
  for (const spot of spots.value) {
    patches[spot.id] = { localX: spot.localX, localY: spot.localY,
      opacity: stains.value.includes(spot) ? stainOpacity(spot.id) : 0 }
  }
  emit('dirt', patches)
})

function clearReaction() {
  clearTimeout(reactionTimer)
  if (!reaction) return
  reaction = undefined
  emit('reaction')
}

function reactToContact(tool: BathTool) {
  if (reaction !== tool) {
    reaction = tool
    emit('reaction', tool)
  }
  clearTimeout(reactionTimer)
  reactionTimer = setTimeout(clearReaction, 180)
}

function moveTool(target: Point, room: DOMRect) {
  const button = activeButton
  const tool = held.value
  if (!button || !tool) return
  const halfWidth = (button.offsetWidth / 2 + 4) / room.width
  const halfHeight = button.offsetHeight / (2 * room.height)
  const previous = positions[tool]
  const next = {
    x: Math.min(1 - halfWidth, Math.max(halfWidth, target.x)),
    y: Math.min(1 - halfHeight, Math.max(halfHeight, target.y))
  }
  positions[tool] = next
  if (tool === 'soap') rubSoap(previous, next, room)
}

function rubSoap(previous: Point, next: Point, room: DOMRect) {
  const body = props.character.getBoundingClientRect()
  if (!body.width) return
  const onBody = (point: Point) => ({
    x: (room.left + point.x * room.width - body.left) / body.width,
    y: (room.top + point.y * room.height - body.top) / body.height
  })
  const from = onBody(previous)
  const to = onBody(next)
  const distance = Math.hypot(to.x - from.x, to.y - from.y)
  if (!distance) return

  // Sample the whole stroke, including fast swipes, but keep only one tuft per cell.
  const steps = Math.ceil(distance * 40)
  const stepDistance = distance / steps
  const dirtySpots = stains.value.filter(spot => (rubbed.value[spot.id] ?? 0) < scrubDistance)
    .map(spot => ({ id: spot.id, position: props.dirtPosition(spot.id) ?? spot }))
  let hitPet = false
  for (let step = 0; step < steps; step++) {
    const progress = (step + .5) / steps
    const x = from.x + (to.x - from.x) * progress
    const y = from.y + (to.y - from.y) * progress
    if (x < 0 || x >= 1 || y < 0 || y >= 1) continue
    for (const { id, position } of dirtySpots) {
      if (Math.hypot(x - position.x, y - position.y) > scrubRadius) continue
      rubbed.value[id] = Math.min(scrubDistance, (rubbed.value[id] ?? 0) + stepDistance)
      hitPet = true
    }
    const pixel = Math.floor(y * maskSize) * maskSize + Math.floor(x * maskSize)
    if (!silhouette || silhouette[pixel * 4 + 3] < 100) continue
    const id = Math.floor(y * foamGridSize) * foamGridSize + Math.floor(x * foamGridSize)
    const patch = lather.get(id)
    const amount = Math.min(1, (patch?.amount ?? .12) + stepDistance * 5)
    if (patch) patch.amount = amount
    else lather.set(id, { id, x, y, amount, angle: id * 47 % 80 - 40 })
    hitPet = true
  }
  if (hitPet) reactToContact('soap')
}

function liftTool(tool: BathTool, button: HTMLButtonElement) {
  if (props.disabled || held.value || !bath.value) return
  const room = bath.value.getBoundingClientRect()
  const bounds = button.getBoundingClientRect()
  const center = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }
  positions[tool] = { x: (center.x - room.left) / room.width, y: (center.y - room.top) / room.height }
  activeButton = button
  held.value = tool
  if (tool === 'soap') captureSilhouette()
  if (tool === 'shower') frame = requestAnimationFrame(runWater)
  return center
}

function pickUp(tool: BathTool, event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0) return
  const button = event.currentTarget as HTMLButtonElement
  const center = liftTool(tool, button)
  if (!center) return
  pointer = { id: event.pointerId, offset: { x: event.clientX - center.x, y: event.clientY - center.y } }
  button.setPointerCapture(event.pointerId)
}

function drag(event: PointerEvent) {
  if (pointer?.id !== event.pointerId || !bath.value) return
  const room = bath.value.getBoundingClientRect()
  moveTool({
    x: (event.clientX - pointer.offset.x - room.left) / room.width,
    y: (event.clientY - pointer.offset.y - room.top) / room.height
  }, room)
}

function putDown(save: boolean) {
  const tool = held.value
  if (!tool) return
  const capturedPointer = pointer
  pointer = undefined
  if (capturedPointer && activeButton?.hasPointerCapture(capturedPointer.id)) activeButton.releasePointerCapture(capturedPointer.id)
  activeButton = undefined
  positions[tool] = home[tool]
  held.value = undefined
  clearReaction()
  if (tool === 'shower') {
    stopWater()
    if (save && finished.value && !props.disabled) emit('clean')
  }
}

function endPointer(event: PointerEvent) {
  if (pointer?.id === event.pointerId) putDown(event.type === 'pointerup')
}

function keyboardPickUp(tool: BathTool, event: MouseEvent) {
  if (event.detail !== 0 || props.disabled) return
  if (held.value === tool) putDown(true)
  else liftTool(tool, event.currentTarget as HTMLButtonElement)
}

const directions: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 }
}

function moveWithKeyboard(event: KeyboardEvent) {
  const tool = held.value
  if (!tool || pointer || !bath.value) return
  const step = directions[event.key]
  if (!step && event.key !== 'Escape') return
  event.stopPropagation()
  event.preventDefault()
  if (!step) {
    putDown(false)
    return
  }
  const room = bath.value.getBoundingClientRect()
  moveTool({ x: positions[tool].x + step.x * 8 / room.width, y: positions[tool].y + step.y * 8 / room.height }, room)
}

function runWater(now: number) {
  const canvas = water.value
  const room = bath.value?.getBoundingClientRect()
  const ctx = canvas?.getContext('2d')
  if (!canvas || !room || !ctx || held.value !== 'shower') return

  const dt = previousFrame ? Math.min(.035, (now - previousFrame) / 1000) : 1 / 60
  previousFrame = now
  const scale = Math.min(2, window.devicePixelRatio)
  const width = Math.round(room.width * scale)
  const height = Math.round(room.height * scale)
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  ctx.clearRect(0, 0, room.width, room.height)
  ctx.lineCap = 'round'

  dropCount += dt * 100
  while (dropCount >= 1) {
    dropCount--
    const lane = nozzle++ % 3 - 1
    drops.push({
      x: positions.shower.x * room.width + 14 + lane * 5,
      y: positions.shower.y * room.height - 5 - lane * 1.6,
      vx: room.width * (.12 + lane * .075 + Math.random() * .025),
      vy: room.height * (.43 + Math.random() * .31),
      life: .85,
      splashed: false
    })
  }

  const body = props.character.getBoundingClientRect()
  let hitPet = false
  for (const drop of drops) {
    drop.life -= dt
    drop.vy += room.height * 2 * dt
    drop.x += drop.vx * dt
    drop.y += drop.vy * dt
    if (!drop.splashed) {
      const hits = (spot: Point) => Math.hypot(
        drop.x - (body.left - room.left + spot.x * body.width),
        drop.y - (body.top - room.top + spot.y * body.height)
      ) <= body.width * .16
      let rinsed = false
      for (const patch of lather.values()) {
        if (!hits(patch)) continue
        patch.amount -= .10
        if (patch.amount <= .001) lather.delete(patch.id)
        rinsed = true
      }
      hitPet ||= rinsed || spots.value.some(spot => hits(props.dirtPosition(spot.id) ?? spot))
      if (rinsed) {
        drop.splashed = true
        drop.life = Math.min(drop.life, .13)
        drop.vx = (Math.random() - .5) * room.width * .65
        drop.vy *= -.22
      }
    }

    ctx.globalAlpha = Math.min(1, drop.life * 8) * .85
    ctx.beginPath()
    ctx.moveTo(drop.x, drop.y)
    ctx.lineTo(drop.x - drop.vx * .026, drop.y - drop.vy * .026)
    ctx.lineWidth = drop.splashed ? 2.5 : 3
    ctx.strokeStyle = '#91cbd3'
    ctx.stroke()
    ctx.lineWidth = 1.1
    ctx.strokeStyle = '#e9f8fb'
    ctx.stroke()
  }
  if (hitPet) reactToContact('shower')
  drops = drops.filter(drop => drop.life > 0 && drop.x <= room.width && drop.y <= room.height)
  frame = requestAnimationFrame(runWater)
}

function stopWater() {
  cancelAnimationFrame(frame)
  const canvas = water.value
  if (canvas) canvas.width = canvas.width
  drops = []
  previousFrame = 0
  dropCount = 0
}

function resetBath() {
  rubbed.value = {}
  lather.clear()
}

watch(() => props.cycle, resetBath)
watch([() => props.bathroom, () => props.ready], ([inBathroom, ready]) => {
  if (!inBathroom || !ready) putDown(false)
  if (!inBathroom) resetBath()
})
onBeforeUnmount(() => {
  clearReaction()
  stopWater()
})
</script>

<template>
  <Teleport v-if="ready" :to="character">
    <div class="briar-dirt" aria-hidden="true">
      <template v-if="bathroom">
        <span v-for="spot in foam" :key="spot.id" class="briar-foam"
          :style="{ ...positionStyle(spot), opacity: Math.min(1, spot.amount * 4),
            scale: .32 + .68 * Math.sqrt(spot.amount), rotate: `${spot.angle}deg`,
            '--froth': spot.amount }" />
      </template>
    </div>
  </Teleport>

  <div v-if="bathroom" ref="bath" class="briar-bath">
    <span id="briar-soap-help" hidden>
      Przesuwaj mydło po plamach. Aby podnieść lub odłożyć mydło, użyj Enter. Do przesuwania użyj strzałek.
    </span>
    <span id="briar-shower-help" hidden>
      Skieruj wodę na pianę, aby ją spłukać. Aby podnieść lub odłożyć słuchawkę, użyj Enter. Do przesuwania użyj strzałek.
    </span>
    <canvas ref="water" class="briar-water" aria-hidden="true" />
    <button
      v-for="tool in tools"
      :key="tool.id"
      type="button"
      class="briar-bath-tool dn-button-preview"
      :class="[`briar-${tool.id}`, { 'is-held': held === tool.id }]"
      :style="positionStyle(positions[tool.id])"
      :disabled="disabled || !ready"
      :aria-label="tool.label"
      :aria-describedby="`briar-${tool.id}-help`"
      :aria-pressed="held === tool.id"
      @pointerdown.stop="pickUp(tool.id, $event)"
      @pointermove="drag"
      @pointerup.stop="endPointer"
      @pointercancel.stop="endPointer"
      @lostpointercapture="endPointer"
      @click.stop="keyboardPickUp(tool.id, $event)"
      @keydown="moveWithKeyboard"
      @blur="held === tool.id && !pointer && putDown(false)"
    >
      <span v-if="tool.id === 'soap'" class="briar-soap-bar" aria-hidden="true">
        <ion-icon :icon="sparklesOutline" />
      </span>
      <svg v-else class="briar-shower-wand" viewBox="0 0 52 44" aria-hidden="true">
        <g fill="none" stroke-linecap="round" stroke-linejoin="round">
          <path d="M2 31C0 44 17 46 18 33" stroke="#68615a" stroke-width="4" />
          <path d="M2 31C0 44 17 46 18 33" stroke="#ded4bd" stroke-width="2" />
          <path d="m15 31 8-18q4-10 13-7l5 4-4 5-4-2q-3-1-4 3l-6 18q-2 5-6 3-4-1-2-6Z"
            fill="#b8d3c3" stroke="#575f55" stroke-width="1.6" />
          <path d="m19 28 5-13" stroke="#f6faeb" stroke-width="2" />
          <path d="m16 31 7 3" stroke="#84785f" stroke-width="2.5" />
          <g transform="rotate(-18 40 16)">
            <path d="M29 15c0-6 4-11 10-11s12 4 12 11Z" fill="#f4dfb7" stroke="#746758" stroke-width="1.5" />
            <path d="M33 11q1-4 6-4" stroke="#fff8e8" stroke-width="2" />
            <ellipse cx="40" cy="16" rx="11" ry="4" fill="#c6dcd1" stroke="#596b62" stroke-width="1.5" />
            <path d="M34 16h.6m4.9 1h.6m4.9-1h.6" stroke="#657970" stroke-width="1.8" />
          </g>
        </g>
      </svg>
    </button>
    <span v-if="bathHint" class="dn-pill briar-room-hint" role="status">{{ bathHint }}</span>
  </div>
</template>

<style scoped>
.briar-dirt, .briar-bath {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.briar-bath { z-index: 2; }
.briar-water {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.briar-bath-tool {
  position: absolute;
  display: grid;
  place-items: center;
  width: clamp(52px, 15%, 74px);
  height: 48px;
  padding: 0;
  transform: translate(-50%, -50%);
  border: 0;
  border-radius: 14px;
  background: transparent;
  pointer-events: auto;
  touch-action: none;
  user-select: none;
  transition: top 220ms ease, left 220ms ease;
}
.briar-bath-tool:not(:disabled) { cursor: grab; }
.briar-bath-tool.is-held { z-index: 1; cursor: grabbing; transition: none; }
.briar-bath-tool:focus-visible { outline: 2px solid var(--dn-cream-ink); outline-offset: 2px; }
.briar-soap-bar {
  display: grid;
  width: 91%;
  height: 66%;
  place-items: center;
  transform: rotate(-8deg);
  border: 1px solid var(--dn-cream-ink);
  border-radius: 43% 38% 30% 29% / 38% 38% 33% 33%;
  background: radial-gradient(ellipse at 25% 18%, #fff9ed 3%, transparent 21%),
    linear-gradient(165deg, #fff1d8, #ffddba 68%, #dca889 73%, #efc8a6);
  box-shadow: inset 0 -4px color-mix(in srgb, var(--dn-cream-ink) 17%, transparent),
    0 4px 5px color-mix(in srgb, var(--dn-ink) 23%, transparent), 0 0 10px var(--dn-bg);
  color: var(--dn-cream-ink);
  font-size: 17px;
  pointer-events: none;
  transition: transform 150ms ease;
}
.briar-soap:not(:disabled):hover .briar-soap-bar { transform: rotate(-5deg) scale(1.08); }
.briar-soap.is-held .briar-soap-bar { transform: rotate(-14deg) scale(1.08); }
.briar-shower-wand {
  width: 52px;
  height: 44px;
  pointer-events: none;
  filter: drop-shadow(0 1px 1px #fff5df) drop-shadow(0 2px 2px #51473855);
}
.briar-foam {
  position: absolute;
  width: 35%;
  aspect-ratio: 84 / 52;
  translate: -50% -50%;
  background: url('~/assets/bath-lather.svg') center / contain no-repeat;
  transition: scale 150ms ease-out, opacity 150ms ease-out;
}
.briar-foam::after {
  content: '';
  position: absolute;
  inset: 0;
  opacity: var(--froth);
  background:
    radial-gradient(circle at 6% 49%, #fffdf6 1.8%, #add6d9aa 3%, transparent 4%),
    radial-gradient(circle at 84% 17%, #fff 2%, #e1edef 4%, transparent 5%),
    radial-gradient(circle at 91% 72%, #fffefa 1%, #ccdddd 3%, transparent 4%),
    radial-gradient(circle at 23% 87%, #fffdf6 2%, #d4e9e6 4%, transparent 5%);
  transition: opacity 150ms ease-out;
}
@media (prefers-reduced-motion: reduce) {
  .briar-bath-tool, .briar-soap-bar, .briar-foam, .briar-foam::after { transition: none; }
}
</style>
