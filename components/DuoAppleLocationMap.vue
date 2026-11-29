<script setup lang="ts">
import { appleMaps as maps, type MapFrame } from '~/utils/duoAppleMaps'
import type { DuoMapPin } from '~/utils/duoMapPin'

const props = defineProps<{ mine: DuoMapPin | null; partner: DuoMapPin | null; preview: boolean; detailsTop?: number; sheet?: HTMLElement; controls?: HTMLElement; interactive?: boolean; focusRequest?: { role: 'mine' | 'partner'; token: number } }>()
const host = ref<HTMLElement>()
const image = ref('')
const failed = ref(false)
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
type MapRender = Parameters<typeof maps.render>[0]
let pendingRender: MapRender | undefined
let rendering = false

function flushRender() {
  if (rendering || !pendingRender || stopped) return
  rendering = true
  const current = pendingRender
  pendingRender = undefined
  const visiblePins = current.pins
  void maps.render({ ...current, pins: visiblePins === sentPins ? undefined : visiblePins }).then(() => {
    if (visiblePins) sentPins = visiblePins
    failed.value = false
  }).catch(() => {
    if (!stopped) {
      failed.value = true
      lastInput = ''
    }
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
        failed.value = false
      }).catch(() => {
        if (version === requestVersion) {
          image.value = ''
          failed.value = true
          lastInput = ''
        }
      })
      return
    }

    const clip = visible && !document.hidden
      ? frame(scrollHost?.getBoundingClientRect() ?? new DOMRect(0, 0, innerWidth, innerHeight))
      : { x: 0, y: 0, width: 0, height: 0 }
    const sheet = props.sheet ? frame(props.sheet.getBoundingClientRect()) : undefined
    const cover = props.controls ? frame(props.controls.getBoundingClientRect()) : undefined
    const input = JSON.stringify([area, clip, cover, sheet, props.interactive])
    const showPins = clip.width && clip.height && area.width && area.height &&
      area.x < clip.x + clip.width && area.x + area.width > clip.x &&
      area.y < clip.y + clip.height && area.y + area.height > clip.y
    const currentPins = showPins ? pins.value : undefined
    if (input === lastInput && currentPins === lastPins) return
    lastInput = input
    lastPins = currentPins
    pendingRender = { id, frame: area, clip, cover, sheet, pins: currentPins, interactive: props.interactive }
    flushRender()
  })
}

onMounted(async () => {
  const surface = host.value
  if (!surface) return
  if (!props.preview) {
    document.documentElement.classList.add('dn-native-location-map-full')
    scrollHost = await surface.closest('ion-content')?.getScrollElement().catch(() => undefined)
    if (stopped) return
    scrollHost?.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    document.addEventListener('visibilitychange', update)
  }
  resizeObserver = new ResizeObserver(update)
  resizeObserver.observe(surface)
  visibilityObserver = new IntersectionObserver(([entry]) => {
    visible = Boolean(entry?.isIntersecting)
    update()
  })
  visibilityObserver.observe(surface)
})

watch(() => [props.mine, props.partner, props.detailsTop, props.sheet, props.controls, props.interactive], update, { flush: 'post' })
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
  window.removeEventListener('resize', update)
  document.removeEventListener('visibilitychange', update)
  if (!props.preview) {
    document.documentElement.classList.remove('dn-native-location-map-full')
    void maps.remove({ id }).catch(() => {})
  }
})
</script>

<template>
  <div ref="host" class="apple-location-map" :class="{ preview }">
    <img v-if="preview && image" :src="image" alt="" draggable="false" />
    <span v-if="failed" class="apple-location-error" role="status">Mapa jest chwilowo niedostępna</span>
  </div>
</template>

<style scoped>
.apple-location-map { position: absolute; inset: 0; }
.apple-location-map.preview { background: var(--dn-cream); }
.apple-location-map img { display: block; width: 100%; height: 100%; object-fit: fill; }
.apple-location-error { position: absolute; top: 12px; left: 12px; padding: 8px 10px; border-radius: 10px; background: white; color: var(--dn-muted); font-size: .75rem; }
</style>
