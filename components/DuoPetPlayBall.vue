<script setup lang="ts">
import type { PetLiveItem, PetPoint as Point } from '~/utils/petLive'

type PointerSample = Point & { time: number }

const props = defineProps<{ character: HTMLElement; disabled: boolean; live?: PetLiveItem }>()
const emit = defineEmits<{ aim: [target: Point | null]; hit: [contact: Point & { strength: number }]; reset: [] }>()
const scene = ref<HTMLElement>()
const button = ref<HTMLButtonElement>()
const home = { x: .82, y: .86 }
const position = ref(home)
const rotation = ref(0)
const held = shallowRef<{
  id: number; offset: Point; start: Point; origin: Point; moved: boolean; caught: boolean; samples: PointerSample[]
}>()
const playing = ref(false)
const claiming = ref(false)
const remoteBall = computed(() => {
  const frame = props.live?.remote
  return frame?.phase === 'held' || frame?.phase === 'flight' ? frame : null
})
const shownBall = computed(() => claiming.value ? null : remoteBall.value)
const shownPosition = computed(() => shownBall.value ?? position.value)
let control = 0
let usingBall = false
let finishClaim: (() => void) | undefined
let flight: number | undefined

function letGo() {
  const grab = held.value
  held.value = undefined
  if (grab && button.value?.hasPointerCapture(grab.id)) button.value.releasePointerCapture(grab.id)
}

function stopFlight() {
  if (flight !== undefined) cancelAnimationFrame(flight)
  flight = undefined
  playing.value = false
}

function endControl(publish: boolean) {
  control++
  claiming.value = false
  finishClaim = undefined
  if (publish && usingBall) props.live?.release()
  usingBall = false
}

function reset(publish: boolean) {
  endControl(publish)
  letGo()
  stopFlight()
  position.value = home
  rotation.value = 0
  emit('reset')
}

async function claim(action: () => void) {
  usingBall = true
  if (!props.live) {
    action()
    return
  }
  const generation = ++control
  claiming.value = true
  const allowed = await props.live.claim(undefined, position.value).catch(() => false)
  if (generation !== control) return
  if (!allowed || props.disabled) {
    reset(false)
    return
  }
  const finish = finishClaim ?? action
  finishClaim = undefined
  claiming.value = false
  finish()
}

function afterClaim(action: () => void) {
  if (claiming.value) finishClaim = action
  else action()
}

function aimAtBall(x: number, y: number) {
  const body = props.character.getBoundingClientRect()
  if (!body.width || !body.height) return
  emit('aim', {
    x: Math.max(-1, Math.min(1, ((x - body.left) / body.width - .5) / .34)),
    y: Math.max(-1, Math.min(1, ((y - body.top) / body.height - .62) / .34)),
  })
}

function lift(event: PointerEvent) {
  const ball = button.value
  if (!event.isPrimary || event.button !== 0 || !ball || props.disabled || held.value || claiming.value) return
  const bounds = ball.getBoundingClientRect()
  const x = bounds.left + bounds.width / 2
  const y = bounds.top + bounds.height / 2
  const origin = { x: event.clientX, y: event.clientY }
  const remote = shownBall.value
  const floor = scene.value?.getBoundingClientRect()
  if (remote && floor?.width && floor.height) {
    position.value = {
      x: (x - floor.left) / floor.width,
      y: (y - floor.top) / floor.height
    }
    rotation.value = remote.rotation ?? 0
  }
  held.value = {
    id: event.pointerId, offset: { x: origin.x - x, y: origin.y - y },
    start: position.value, origin, moved: false, caught: playing.value || remote?.phase === 'flight',
    samples: [{ ...origin, time: event.timeStamp }],
  }
  stopFlight()
  ball.setPointerCapture(event.pointerId)
  aimAtBall(x, y)
  void claim(() => { props.live?.move('held', position.value, rotation.value) })
}

function drag(event: PointerEvent) {
  const grab = held.value
  const bounds = scene.value?.getBoundingClientRect()
  if (!grab || grab.id !== event.pointerId || !bounds?.width || !bounds.height || !button.value) return
  const half = button.value.offsetWidth / 2
  const x = Math.min(bounds.right - half, Math.max(bounds.left + half, event.clientX - grab.offset.x))
  const y = Math.min(bounds.bottom - half, Math.max(bounds.top + half, event.clientY - grab.offset.y))
  position.value = { x: (x - bounds.left) / bounds.width, y: (y - bounds.top) / bounds.height }
  grab.moved ||= Math.hypot(event.clientX - grab.origin.x, event.clientY - grab.origin.y) >= 6
  grab.samples = grab.samples.filter(sample => sample.time >= event.timeStamp - 100)
  grab.samples.push({ x: event.clientX, y: event.clientY, time: event.timeStamp })
  aimAtBall(x, y)
  if (!claiming.value) props.live?.move('held', position.value, rotation.value)
}

function release(event: PointerEvent) {
  const grab = held.value
  if (!grab || grab.id !== event.pointerId) return
  if (event.type !== 'pointerup') {
    letGo()
    if (grab.caught) {
      afterClaim(() => toss({ x: 0, y: 0 }))
      return
    }
    endControl(true)
    position.value = grab.start
    emit('aim', null)
    return
  }
  drag(event)
  letGo()
  const sample = grab.samples[0]!
  const seconds = Math.max(.016, (event.timeStamp - sample.time) / 1000)
  const velocity = grab.moved ? { x: (event.clientX - sample.x) / seconds, y: (event.clientY - sample.y) / seconds } : undefined
  afterClaim(() => toss(velocity))
}

function activate(event: MouseEvent) {
  if (event.detail !== 0 || held.value || claiming.value || playing.value || props.disabled) return
  const remote = shownBall.value
  if (remote) {
    position.value = { x: remote.x, y: remote.y }
    rotation.value = remote.rotation ?? 0
  }
  void claim(() => toss())
}

function toss(velocity?: Point) {
  const ball = button.value
  const bounds = scene.value?.getBoundingClientRect()
  if (props.disabled || playing.value || !ball || !bounds?.width || !bounds.height) {
    endControl(true)
    return
  }
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const { width, height } = bounds
  const body = props.character.getBoundingClientRect()
  const center = { x: body.left + body.width * .5 - bounds.left, y: body.top + body.height * .68 - bounds.top }
  const radius = ball.offsetWidth * .43
  const reach = { x: body.width * .19 + radius, y: body.height * .18 + radius }
  const floor = height * .97 - radius
  const gravity = height * 5.2
  let x = position.value.x * width
  let y = position.value.y * height
  const tapDuration = .38
  const initial = velocity ?? { x: (center.x - x) / tapDuration,
    y: (center.y - y) / tapDuration - gravity * tapDuration / 2 }
  const maxSpeed = width * 3
  const speedScale = Math.min(1, maxSpeed / (Math.hypot(initial.x, initial.y) || 1))
  let vx = initial.x * speedScale
  let vy = initial.y * speedScale
  let lastFrame = performance.now()
  const started = lastFrame
  let lastHit = -Infinity
  playing.value = true
  props.live?.move('flight', position.value, rotation.value)

  function rollHome(startedAt: number) {
    emit('aim', null)
    const from = position.value
    const startingRotation = rotation.value
    const distance = (home.x - from.x) * width
    const duration = 360 + Math.abs(distance) / width * 440

    function roll(now: number) {
      const progress = Math.min(1, (now - startedAt) / duration)
      const eased = 1 - (1 - progress) ** 2
      const bob = reducedMotion ? 0 : Math.abs(Math.sin(progress * Math.PI * 3)) * (1 - progress) * 5
      position.value = { x: from.x + (home.x - from.x) * eased, y: from.y + (home.y - from.y) * eased - bob / height }
      if (!reducedMotion) rotation.value = startingRotation + distance * eased / radius * 180 / Math.PI
      if (progress === 1) {
        position.value = home
        flight = undefined
        playing.value = false
        endControl(true)
        return
      }
      props.live?.move('flight', position.value, rotation.value)
      flight = requestAnimationFrame(roll)
    }

    flight = requestAnimationFrame(roll)
  }

  function advance(now: number) {
    const dt = Math.min(.032, (now - lastFrame) / 1000)
    lastFrame = now
    vy += gravity * dt
    x += vx * dt
    y += vy * dt
    if (x < radius || x > width - radius) {
      x = Math.min(width - radius, Math.max(radius, x))
      vx *= -.55
    }
    if (y < radius) {
      y = radius
      vy = Math.abs(vy) * .55
    }
    if (y >= floor) {
      y = floor
      vy = vy > height * .65 ? -vy * .48 : 0
      vx *= Math.exp(-dt * 5)
    }

    const dx = (x - center.x) / reach.x
    const dy = Math.min(0, (y - center.y) / reach.y)
    const distance = Math.hypot(dx, dy)
    if (distance > 0 && distance < 1) {
      // The ellipse normal deflects shots differently at its sides and top.
      const normalLength = Math.hypot(dx / reach.x, dy / reach.y)
      const nx = dx / reach.x / normalLength
      const ny = dy / reach.y / normalLength
      const approach = vx * nx + vy * ny
      if (approach < 0) {
        const impulse = -approach * 1.65 + width * .27
        x = center.x + dx / distance * reach.x
        if (dy < 0) y = center.y + dy / distance * reach.y
        vx += nx * impulse
        vy = Math.min(vy + ny * impulse, -height * .7)
        if (now - lastHit > 240) {
          lastHit = now
          emit('hit', {
            x: dx / distance,
            y: Math.min(1, (y - center.y) / reach.y),
            strength: Math.min(1, -approach / (maxSpeed * .65)),
          })
        }
      }
    }

    position.value = { x: x / width, y: y / height }
    if (!reducedMotion) rotation.value += vx * dt / radius * 180 / Math.PI
    aimAtBall(bounds.left + x, bounds.top + y)
    props.live?.move('flight', position.value, rotation.value)
    if ((y >= floor && vy === 0 && Math.abs(vx) < 10) || now - started > 4500) {
      rollHome(now)
      return
    }
    flight = requestAnimationFrame(advance)
  }

  flight = requestAnimationFrame(advance)
}

watch([shownBall, () => props.disabled], ([frame, disabled], [previous]) => {
  if (claiming.value) return
  if (frame) {
    if (usingBall) reset(false)
    const floor = scene.value?.getBoundingClientRect()
    if (floor?.width && floor.height && !disabled) {
      aimAtBall(floor.left + frame.x * floor.width, floor.top + frame.y * floor.height)
    }
  } else if (previous && !usingBall) {
    emit('aim', null)
  }
}, { flush: 'post' })
watch(() => props.disabled, disabled => { if (disabled) reset(true) })
onBeforeUnmount(() => reset(true))
</script>

<template>
  <div ref="scene" class="briar-ball-floor">
    <span id="briar-ball-help" hidden>Przeciągnij piłkę i puść albo naciśnij przycisk, aby rzucić ją zwierzakowi. Piłkę w ruchu możesz złapać i rzucić ponownie.</span>
    <button ref="button" type="button" class="briar-ball dn-button-preview"
      :class="{ 'is-held': held || shownBall?.phase === 'held', 'is-playing': playing || shownBall?.phase === 'flight', 'is-remote': shownBall }"
      :style="{ left: `${shownPosition.x * 100}%`, top: `${shownPosition.y * 100}%`, '--ball-rotation': `${shownBall ? shownBall.rotation ?? 0 : rotation}deg` }"
      :aria-label="shownBall ? 'Przejmij piłkę' : 'Rzuć piłkę zwierzakowi'" aria-describedby="briar-ball-help"
      :aria-busy="playing || shownBall?.phase === 'flight'" :disabled="disabled"
      @pointerdown.stop="lift" @pointermove.stop="drag" @pointerup.stop="release"
      @pointercancel.stop="release" @lostpointercapture="release" @click.stop="activate">
      <span class="briar-ball-art" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.briar-ball-floor { position: absolute; z-index: 3; inset: 0; pointer-events: none; }
.briar-ball {
  position: absolute;
  display: grid;
  place-items: center;
  width: clamp(44px, 13%, 64px);
  aspect-ratio: 1;
  translate: -50% -50%;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  pointer-events: auto;
  touch-action: none;
  user-select: none;
}
.briar-ball:not(:disabled) { cursor: grab; }
.briar-ball.is-held { cursor: grabbing; }
.briar-ball.is-remote { cursor: grab; transition: left 90ms linear, top 90ms linear; }
.briar-ball:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: 3px; }
.briar-ball::before {
  position: absolute;
  inset: auto 10% 1%;
  height: 15%;
  border-radius: 50%;
  background: rgb(44 31 28 / 32%);
  filter: blur(2px);
  content: '';
}
.briar-ball:is(.is-held, .is-playing)::before { opacity: 0; }
.briar-ball-art {
  position: relative;
  width: 86%;
  aspect-ratio: 1;
  rotate: var(--ball-rotation);
  border: 1.5px solid #876d7d;
  border-radius: 50%;
  background:
    radial-gradient(ellipse at 29% 21%, rgb(255 246 234 / 72%), transparent 51%),
    radial-gradient(circle at 30% 23%, transparent 42%, rgb(78 52 80 / 36%)),
    radial-gradient(ellipse 104% 152% at 2% 5%, #c3a9d0 50%, #fcdfbe 51% 65%, #dd9daa 66%);
  box-shadow: inset 0 1px 2px rgb(255 245 228 / 72%);
  filter: var(--briar-prop-outline);
  transition: translate 160ms ease;
  pointer-events: none;
}
.briar-ball:not(:disabled, .is-playing):is(:hover, :focus-visible) .briar-ball-art { translate: 0 -2px; }
@media (prefers-reduced-motion: reduce) {
  .briar-ball-art, .briar-ball.is-remote { transition: none; }
}
</style>
