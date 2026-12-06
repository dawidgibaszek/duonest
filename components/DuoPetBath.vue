<script setup lang="ts">
import { sparklesOutline } from 'ionicons/icons'
import { PET_DIRT_SPOT_COUNT, PET_FOAM_SPOT_COUNT, petDirtiness, petDirtPatches, petDirtSpots, visibleDirtCount, type PetDirtPatch, type PetFoamPatch } from '~/utils/petDirt'
import type { PetLiveItem } from '~/utils/petLive'

const props = defineProps<{
  character: HTMLElement
  foamPosition: (id: number) => Point | undefined
  bathroom: boolean
  ready: boolean
  disabled: boolean
  hygiene: number
  cycle: string
  cleanedDirt?: readonly number[]
  live?: PetLiveItem
}>()
const emit = defineEmits<{ reaction: [tool?: BathTool]; clean: [spots: number[]]; dirt: [patches: PetDirtPatch[]]; foam: [patches: (PetFoamPatch | undefined)[]] }>()

type Point = { x: number; y: number }
type BathTool = 'soap' | 'shower'
type Drop = Point & { vx: number; vy: number; life: number; splashed: boolean }
type PendingGrab = { id?: number; button: HTMLButtonElement; cancelled: boolean; latest?: Point }
const home = { soap: { x: .79, y: .845 }, shower: { x: .23, y: .845 } }
const tools = [
  { id: 'soap', label: 'Mydło' },
  { id: 'shower', label: 'Słuchawka prysznicowa' }
] as const
const scrubRadius = .09
const scrubDistance = .38
const bath = ref<HTMLElement | null>(null)
const water = ref<HTMLCanvasElement | null>(null)
const positions = reactive<Record<BathTool, Point>>({ ...home })
const held = ref<BathTool>()
const mirrored = ref<BathTool>()
const visibleTool = computed(() => held.value ?? mirrored.value)
const rubbed = ref<Record<number, number>>({})
const lather = reactive(new Map<number, PetFoamPatch>())
const rinsed = reactive(new Set<number>())
let activeButton: HTMLButtonElement | undefined
let pointer: { id: number; offset: Point } | undefined
let pendingGrab: PendingGrab | undefined
let reaction: BathTool | undefined
let reactionTimer: ReturnType<typeof setTimeout> | undefined
let drops: Drop[] = []
let frame = 0
let previousFrame = 0
let nozzle = 0
let dropCount = 0

const spots = computed(() => petDirtSpots(props.cycle, props.cleanedDirt))
const dirtiness = computed(() => petDirtiness(props.hygiene))
const stains = computed(() => spots.value.slice(0, visibleDirtCount(dirtiness.value)))
const bathHint = computed(() => {
  if (rinsed.size && held.value === 'shower') return 'Odłóż słuchawkę, aby zapisać umyte plamy.'
  if (!held.value && lather.size) {
    const needsScrubbing = stains.value.length > 0 && !stains.value.some(spot => (rubbed.value[spot.id] ?? 0) >= scrubDistance)
    return needsScrubbing ? 'Przejedź mydłem jeszcze kilka razy po plamach.' : 'Skieruj wodę na pianę, aby ją spłukać.'
  }
  if (!held.value && props.ready && !props.disabled) return 'Przesuń mydłem po zwierzaku, a potem spłucz pianę.'
  return ''
})

function positionStyle(point: Point) {
  return { left: `${point.x * 100}%`, top: `${point.y * 100}%` }
}

watchEffect(() => {
  emit('dirt', petDirtPatches(spots.value, dirtiness.value, id => props.bathroom ? (rubbed.value[id] ?? 0) / scrubDistance : 0))
})
watchEffect(() => {
  emit('foam', props.bathroom ? Array.from({ length: PET_FOAM_SPOT_COUNT }, (_, id) => lather.get(id)) : [])
})

function foamTargets() {
  const targets: { id: number; position: Point }[] = []
  for (let id = 0; id < PET_FOAM_SPOT_COUNT; id++) {
    const position = props.foamPosition(id)
    if (position && position.x > 0 && position.x < 1 && position.y > 0 && position.y < 1) targets.push({ id, position })
  }
  return targets
}

function addLather(id: number, distance: number) {
  const patch = lather.get(id)
  lather.set(id, {
    amount: Math.min(1, (patch?.amount ?? .12) + distance * 3.2),
    angle: patch?.angle ?? (Math.random() - .5) * 2.6
  })
}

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
  props.live?.move('held', next)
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

  // Sample the whole stroke, including fast swipes across a stain.
  const steps = Math.ceil(distance * 40)
  const stepDistance = distance / steps
  const dirtySpots = stains.value.filter(spot => (rubbed.value[spot.id] ?? 0) < scrubDistance)
    .map(spot => ({ id: spot.id, position: props.foamPosition(spot.id) ?? spot }))
  const surface = foamTargets()
  let hitPet = false
  for (let step = 0; step < steps; step++) {
    const progress = (step + .5) / steps
    const x = from.x + (to.x - from.x) * progress
    const y = from.y + (to.y - from.y) * progress
    if (x < 0 || x >= 1 || y < 0 || y >= 1) continue
    let closest = -1
    let closestDistance = scrubRadius
    for (const { id, position } of surface) {
      const gap = Math.hypot(x - position.x, y - position.y)
      if (gap > closestDistance) continue
      closestDistance = gap
      closest = id
    }
    if (closest >= 0) {
      addLather(closest, stepDistance)
      for (const { id, position } of surface) {
        if (id === closest) continue
        const spread = 1 - Math.hypot(x - position.x, y - position.y) / .2
        if (spread > 0 && Math.random() < 1 - Math.exp(-stepDistance * 20 * spread)) {
          addLather(id, stepDistance * spread)
        }
      }
      hitPet = true
    }
    for (const { id, position } of dirtySpots) {
      if (Math.hypot(x - position.x, y - position.y) > scrubRadius) continue
      rubbed.value[id] = Math.min(scrubDistance, (rubbed.value[id] ?? 0) + stepDistance)
      if (id !== closest) addLather(id, stepDistance)
      hitPet = true
    }
  }
  if (hitPet) reactToContact('soap')
}

async function liftTool(tool: BathTool, button: HTMLButtonElement, event?: PointerEvent) {
  if (props.disabled || held.value || pendingGrab || !bath.value) return
  const room = bath.value.getBoundingClientRect()
  if (!room.width || !room.height) return
  const bounds = button.getBoundingClientRect()
  const center = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }
  const point = positions[tool]
  let latest: Point | undefined
  if (props.live) {
    const live = props.live
    const grab: PendingGrab = { id: event?.pointerId, button, cancelled: false }
    pendingGrab = grab
    if (event) button.setPointerCapture(event.pointerId)
    const claimed = await live.claim(tool, point).catch(() => false)
    pendingGrab = undefined
    if (!claimed || grab.cancelled || props.disabled || !props.bathroom || !props.ready) {
      if (claimed) live.release()
      if (event && button.hasPointerCapture(event.pointerId)) button.releasePointerCapture(event.pointerId)
      return
    }
    latest = grab.latest
  }
  if (mirrored.value && mirrored.value !== tool) positions[mirrored.value] = home[mirrored.value]
  mirrored.value = undefined
  positions[tool] = point
  activeButton = button
  held.value = tool
  if (event) {
    pointer = { id: event.pointerId, offset: { x: event.clientX - center.x, y: event.clientY - center.y } }
    if (!button.hasPointerCapture(event.pointerId)) button.setPointerCapture(event.pointerId)
    if (latest) movePointer(latest)
  }
}

function pickUp(tool: BathTool, event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0) return
  const button = event.currentTarget as HTMLButtonElement
  void liftTool(tool, button, event)
}

function drag(event: PointerEvent) {
  const point = { x: event.clientX, y: event.clientY }
  if (pendingGrab?.id === event.pointerId) pendingGrab.latest = point
  if (pointer?.id === event.pointerId) movePointer(point)
}

function movePointer(point: Point) {
  if (!pointer || !bath.value) return
  const room = bath.value.getBoundingClientRect()
  moveTool({
    x: (point.x - pointer.offset.x - room.left) / room.width,
    y: (point.y - pointer.offset.y - room.top) / room.height
  }, room)
}

function putDown(save: boolean, release = true) {
  if (pendingGrab) pendingGrab.cancelled = true
  const tool = held.value
  if (!tool) return
  const capturedPointer = pointer
  pointer = undefined
  if (capturedPointer && activeButton?.hasPointerCapture(capturedPointer.id)) activeButton.releasePointerCapture(capturedPointer.id)
  activeButton = undefined
  positions[tool] = home[tool]
  held.value = undefined
  clearReaction()
  if (release) props.live?.release()
  if (tool === 'shower') {
    if (save && rinsed.size && !props.disabled) emit('clean', [...rinsed])
    rinsed.clear()
  }
}

function endPointer(event: PointerEvent) {
  if (pendingGrab?.id === event.pointerId) pendingGrab.cancelled = true
  if (pointer?.id === event.pointerId) putDown(event.type === 'pointerup')
}

function blurTool(tool: BathTool, event: FocusEvent) {
  if (!pointer && (held.value === tool || pendingGrab?.button === event.currentTarget)) putDown(false)
}

function keyboardPickUp(tool: BathTool, event: MouseEvent) {
  if (event.detail !== 0 || props.disabled) return
  if (held.value === tool) putDown(true)
  else void liftTool(tool, event.currentTarget as HTMLButtonElement)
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
  if (!canvas || !room || !ctx || visibleTool.value !== 'shower') return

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
  const contactPoints = foamTargets()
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
      for (const { id, position } of contactPoints) {
        const patch = lather.get(id)
        if (!patch || !hits(position)) continue
        rinseSpot(id, patch)
        rinsed = true
      }
      hitPet ||= rinsed || contactPoints.some(({ position }) => hits(position))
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

function rinseSpot(id: number, patch: PetFoamPatch) {
  const remaining = patch.amount - .1
  if (remaining > .001) {
    lather.set(id, { ...patch, amount: remaining })
    return
  }
  lather.delete(id)
  if (id >= PET_DIRT_SPOT_COUNT) return
  if ((rubbed.value[id] ?? 0) >= scrubDistance) {
    if (held.value === 'shower') rinsed.add(id)
  }
  else delete rubbed.value[id]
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
  rinsed.clear()
}

watch(() => props.cycle, resetBath)
watch(stains, active => {
  const ids = new Set(active.map(spot => spot.id))
  for (const { id } of spots.value) {
    if (ids.has(id)) continue
    rinsed.delete(id)
    delete rubbed.value[id]
  }
})
watch([() => props.bathroom, () => props.ready], ([inBathroom, ready]) => {
  if (!inBathroom || !ready) putDown(false)
  if (!inBathroom) resetBath()
})
watch(() => props.disabled, disabled => { if (disabled) putDown(false) })
watch([() => props.live?.remote, () => props.bathroom, () => props.ready], ([remote, inBathroom, ready], [previousRemote] = []) => {
  const item = remote?.item
  const tool = inBathroom && ready && remote?.phase === 'held' &&
    (item === 'soap' || item === 'shower') ? item : undefined
  if (tool && held.value) putDown(false, false)
  const previousTool = mirrored.value
  if (previousTool && previousTool !== tool && previousTool !== held.value) {
    positions[previousTool] = home[previousTool]
    clearReaction()
  }
  mirrored.value = tool
  if (!tool || !remote) return
  const previous = positions[tool]
  const point = { x: remote.x, y: remote.y }
  positions[tool] = point
  const room = bath.value?.getBoundingClientRect()
  if (tool === 'soap' && previousTool === tool && remote.lease === previousRemote?.lease &&
      remote.owner === previousRemote?.owner && room?.width && room.height) rubSoap(previous, point, room)
}, { flush: 'post', immediate: true })
watch(visibleTool, tool => {
  stopWater()
  if (tool === 'shower') frame = requestAnimationFrame(runWater)
})
onBeforeUnmount(() => {
  putDown(false)
  clearReaction()
  stopWater()
})
</script>

<template>
  <div v-if="bathroom" ref="bath" class="briar-bath">
    <span id="briar-soap-help" hidden>
      Przesuwaj mydło po króliku. Aby podnieść lub odłożyć mydło, użyj Enter. Do przesuwania użyj strzałek.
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
      :class="[`briar-${tool.id}`, { 'is-held': held === tool.id, 'is-mirrored': mirrored === tool.id }]"
      :style="positionStyle(positions[tool.id])"
      :disabled="disabled || !ready"
      :aria-label="mirrored === tool.id ? `Przejmij: ${tool.label}` : tool.label"
      :aria-describedby="`briar-${tool.id}-help`"
      :aria-pressed="held === tool.id"
      @pointerdown.stop="pickUp(tool.id, $event)"
      @pointermove="drag"
      @pointerup.stop="endPointer"
      @pointercancel.stop="endPointer"
      @lostpointercapture="endPointer"
      @click.stop="keyboardPickUp(tool.id, $event)"
      @keydown="moveWithKeyboard"
      @blur="blurTool(tool.id, $event)"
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
.briar-bath {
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
.briar-bath-tool.is-mirrored { z-index: 1; transition: top 60ms linear, left 60ms linear; }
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
@media (prefers-reduced-motion: reduce) {
  .briar-bath-tool, .briar-soap-bar { transition: none; }
}
</style>
