<script setup lang="ts">
import type { PluginListenerHandle } from '@capacitor/core'
import { appleMaps as maps } from '~/utils/duoAppleMaps'
import type { DuoMapPin } from '~/utils/duoMapPin'
import { inlineMapClip, type MapFrame, type MapRoute } from '~/utils/duoMapRoute'

const props = defineProps<{ mine: DuoMapPin | null; partner: DuoMapPin | null; preview: boolean; detailsTop?: number; sheet?: HTMLElement; controls?: HTMLElement; interactive?: boolean; focusRequest?: { role: 'mine' | 'partner'; token: number }; route?: MapRoute; covered?: boolean }>()
const emit = defineEmits<{ failed: []; ready: [] }>()
const host = ref<HTMLElement>()
const image = ref('')
const id = useId()
let resizeObserver: ResizeObserver | undefined
let visibilityObserver: IntersectionObserver | undefined
let scrollHost: HTMLElement | undefined
let animation = 0
let visible = false
let stopped = false
let requestVersion = 0
let lastInput = ''
const pins = computed(() => ({ mine: props.mine, partner: props.partner }))
let lastPins: typeof pins.value | undefined
let sentPins: typeof pins.value | undefined
let lastRoute: MapRoute | undefined
let sentRoute: MapRoute | undefined
let failureListener: PluginListenerHandle | undefined
type MapRender = Parameters<typeof maps.render>[0]
let pendingRender: MapRender | undefined
let rendering = false
let ready = false

function sameIdentity(previous: DuoMapPin | null, current: DuoMapPin | null) {
  return previous?.name === current?.name && previous?.avatar === current?.avatar && previous?.color === current?.color
}

function flushRender() {
  if (rendering || !pendingRender || stopped) return
  rendering = true
  const current = pendingRender
  pendingRender = undefined
  const visiblePins = current.pins
  const visibleRoute = current.route
  let positions: MapRender['positions']
  if (current.inline && visiblePins && sentPins && visiblePins !== sentPins &&
    sameIdentity(sentPins.mine, visiblePins.mine) && sameIdentity(sentPins.partner, visiblePins.partner)) {
    positions = {}
    for (const role of ['mine', 'partner'] as const) {
      const point = visiblePins[role]
      if (point) positions[role] = { latitude: point.latitude, longitude: point.longitude }
    }
  }
  void maps.render({
    ...current,
    pins: positions || visiblePins === sentPins ? undefined : visiblePins,
    positions,
    route: visibleRoute === sentRoute ? undefined : visibleRoute
  }).then(() => {
    if (visiblePins) sentPins = visiblePins
    if (visibleRoute) sentRoute = visibleRoute
    // The full-screen panel's material is installed with the first visible frame that includes its bounds.
    if (!ready && !stopped && visiblePins && current.sheet) {
      ready = true
      emit('ready')
    }
  }).catch(() => {
    if (!stopped) emit('failed')
  }).finally(() => {
    rendering = false
    flushRender()
  })
}

function frame(rect: DOMRect): MapFrame {
  return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) }
}

function update() {
  if (animation) return
  animation = requestAnimationFrame(() => {
    animation = 0
    if (!host.value || stopped) return
    const area = frame(host.value.getBoundingClientRect())
    const partner = props.partner

    if (props.preview) {
      if (!visible || !area.width || !area.height || !partner) return
      const input = JSON.stringify([area.width, area.height, partner.latitude, partner.longitude, partner.name, partner.avatar, partner.color])
      if (input === lastInput) return
      lastInput = input
      const version = ++requestVersion
      void maps.snapshot({ partner, width: area.width, height: area.height }).then(result => {
        if (version !== requestVersion) return
        image.value = result.image
      }).catch(() => {
        if (version === requestVersion) emit('failed')
      })
      return
    }

    let clip = { x: 0, y: 0, width: 0, height: 0 }
    if (visible && !document.hidden && !props.covered) {
      clip = props.route
        ? inlineMapClip(host.value)
        : frame(scrollHost?.getBoundingClientRect() ?? new DOMRect(0, 0, innerWidth, innerHeight))
    }
    const sheet = props.sheet ? frame(props.sheet.getBoundingClientRect()) : undefined
    const cover = props.controls ? frame(props.controls.getBoundingClientRect()) : undefined
    const input = JSON.stringify([area, clip, cover, sheet, props.interactive])
    const showPins = clip.width && clip.height && area.width && area.height &&
      area.x < clip.x + clip.width && area.x + area.width > clip.x &&
      area.y < clip.y + clip.height && area.y + area.height > clip.y
    const currentPins = showPins ? pins.value : undefined
    const currentRoute = showPins ? props.route : undefined
    if (input === lastInput && currentPins === lastPins && currentRoute === lastRoute) return
    lastInput = input
    lastPins = currentPins
    lastRoute = currentRoute
    pendingRender = { id, frame: area, clip, cover, sheet, pins: currentPins, route: currentRoute, inline: Boolean(props.route), interactive: props.interactive }
    flushRender()
  })
}

onMounted(async () => {
  const surface = host.value
  if (!surface) return
  if (!props.preview) {
    if (!props.route) document.documentElement.classList.add('dn-native-location-map-full')
    try {
      const listener = await maps.addListener('mapFailed', result => {
        if (result.id === id && !stopped) emit('failed')
      })
      if (stopped) { void listener.remove(); return }
      failureListener = listener
    } catch {
      if (!stopped) emit('failed')
      return
    }
    scrollHost = await surface.closest('ion-content')?.getScrollElement().catch(() => undefined)
    if (stopped) return
    scrollHost?.addEventListener('scroll', update, { passive: true })
    if (props.route) window.addEventListener('scroll', update, true)
    window.addEventListener('resize', update)
    document.addEventListener('visibilitychange', update)
  }
  resizeObserver = new ResizeObserver(update)
  resizeObserver.observe(surface)
  const sheetViewport = props.route && surface.closest('.location-sheet-body')
  if (sheetViewport) resizeObserver.observe(sheetViewport)
  visibilityObserver = new IntersectionObserver(([entry]) => {
    visible = Boolean(entry?.isIntersecting)
    update()
  })
  visibilityObserver.observe(surface)
})

watch(() => [props.mine, props.partner, props.detailsTop, props.sheet, props.controls, props.interactive, props.route, props.covered], update, { flush: 'post' })
watch(() => props.focusRequest, request => {
  if (request && !props.preview) void maps.focus({ id, role: request.role }).catch(() => {})
})
onBeforeUnmount(() => {
  stopped = true
  ++requestVersion
  pendingRender = undefined
  cancelAnimationFrame(animation)
  resizeObserver?.disconnect()
  visibilityObserver?.disconnect()
  scrollHost?.removeEventListener('scroll', update)
  window.removeEventListener('scroll', update, true)
  window.removeEventListener('resize', update)
  document.removeEventListener('visibilitychange', update)
  if (!props.preview) {
    if (!props.route) document.documentElement.classList.remove('dn-native-location-map-full')
    void failureListener?.remove()
    void maps.remove({ id }).catch(() => {})
  }
})
</script>

<template>
  <div ref="host" class="apple-location-map" :class="{ preview }">
    <img v-if="preview && image" :src="image" alt="" draggable="false" />
  </div>
</template>

<style scoped>
.apple-location-map { position: absolute; inset: 0; }
.apple-location-map.preview { background: var(--dn-cream); }
.apple-location-map img { display: block; width: 100%; height: 100%; object-fit: fill; }
</style>
