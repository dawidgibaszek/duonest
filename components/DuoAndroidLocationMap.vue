<script lang="ts">
let activeMaps = 0
</script>

<script setup lang="ts">
import { GoogleMap, LatLngBounds } from '@capacitor/google-maps'
import type { DuoMapPin } from '~/utils/duoMapPin'
import { androidMapAvatar, androidMapAvatars } from '~/utils/androidMapAvatar'
import { syncAndroidMapTouchExclusions } from '~/composables/useDuoLocation'
import { inlineMapClip, type MapRoute } from '~/utils/duoMapRoute'

const props = defineProps<{ mine: DuoMapPin | null; partner: DuoMapPin | null; detailsTop?: number; controls?: HTMLElement | null; interactive?: boolean; focusRequest?: { role: 'mine' | 'partner'; token: number }; route?: MapRoute; covered?: boolean }>()
const emit = defineEmits<{ failed: [] }>()

function syncOverlayExclusions() {
  if (props.route) return
  const w = Math.max(1, innerWidth)
  const h = Math.max(1, innerHeight)
  const zones: Array<{ left: number; top: number; right: number; bottom: number }> = []
  const headerRect = props.controls?.getBoundingClientRect()
  if (headerRect && headerRect.width > 0 && headerRect.height > 0) {
    const pad = 6
    zones.push({
      left: Math.max(0, (headerRect.left - pad) / w),
      top: Math.max(0, (headerRect.top - pad) / h),
      right: Math.min(1, (headerRect.right + pad) / w),
      bottom: Math.min(1, (headerRect.bottom + pad) / h),
    })
  }
  if (typeof props.detailsTop === 'number' && Number.isFinite(props.detailsTop)) {
    const top = Math.max(0, Math.min(1, (props.detailsTop - 4) / h))
    if (top < 1) zones.push({ left: 0, top, right: 1, bottom: 1 })
  }
  syncAndroidMapTouchExclusions(zones)
}
const host = ref<HTMLElement>()
const id = useId()
let map: GoogleMap | undefined
const icons = new Map<string, Promise<string>>()
let stopped = false
let currentPoints = ''
let markerKeys: string[] = []
let updateQueue = Promise.resolve()
let observer: ResizeObserver | undefined
let scrollHost: HTMLElement | undefined
let registered = false
let placement = 0
let lastPlacement = ''
let currentRoute: MapRoute | undefined
let routeReady = false
let loadTimeout: ReturnType<typeof setTimeout> | undefined

function placeRoute() {
  if (placement || stopped || !props.route) return
  placement = requestAnimationFrame(() => {
    placement = 0
    if (!host.value || stopped) return
    const { x, y, width, height } = host.value.getBoundingClientRect()
    const frame = { x, y, width, height }
    const clip = inlineMapClip(host.value)
    const visible = !props.covered && !document.hidden && width > 0 && height > 0 && clip.width > 0 && clip.height > 0 &&
      x < clip.x + clip.width && x + width > clip.x && y < clip.y + clip.height && y + height > clip.y
    if (!visible && !routeReady && !lastPlacement) return
    if (!visible) clip.width = 0
    const input = JSON.stringify([frame, clip, props.interactive])
    if (input === lastPlacement) return
    lastPlacement = input
    if (visible && !loadTimeout) loadTimeout = setTimeout(() => { if (!stopped) emit('failed') }, 25_000)
    void androidMapAvatars.placeRoute({ id, frame, clip, interactive: props.interactive !== false })
      .then(() => {
        if (!visible || stopped || routeReady) return
        routeReady = true
        return sync().then(waitForTiles)
      })
      .catch(() => { if (!stopped) emit('failed') })
  })
}

function waitForTiles() {
  if (stopped) return
  return androidMapAvatars.waitForTiles({ id }).catch(() => {
    if (!stopped) emit('failed')
  }).finally(() => clearTimeout(loadTimeout))
}

function disableMapTouch() {
  if (map) void map.disableTouch().catch(() => {})
}

function releaseTransparency() {
  if (!registered) return
  registered = false
  activeMaps--
  if (!activeMaps) document.documentElement.classList.remove('dn-native-location-map-full')
}

function sync() {
  return updateQueue = updateQueue.then(async () => {
    if (stopped || (!map && !routeReady)) return
    const route = props.route
    if (route && currentRoute !== route) {
      await androidMapAvatars.setRoute({ id, route })
      currentRoute = route
    }
    if (stopped) return
    const points = [props.mine, props.partner].filter((point): point is DuoMapPin => Boolean(point))
    const state = JSON.stringify(points)
    if (state === currentPoints) return
    const keys = points.map(point => JSON.stringify([point.name, point.avatar, point.color]))
    const markers = await Promise.all(points.map(async (point, index) => {
      const key = keys[index]!
      if (key !== markerKeys[index] && !icons.has(key)) icons.set(key, androidMapAvatar(point, true))
      const icon = key === markerKeys[index] ? undefined : await icons.get(key)
      return { latitude: point.latitude, longitude: point.longitude, name: point.name, color: point.color, accuracy: route ? undefined : point.accuracy, icon }
    }))
    if (stopped) return
    await androidMapAvatars.setMarkers({ id, points: markers })
    currentPoints = state
    markerKeys = keys
    if (route || !map) return
    if (points.length === 1) {
      await map.setCamera({ coordinate: { lat: points[0]!.latitude, lng: points[0]!.longitude }, zoom: 16 })
    } else if (points.length === 2) {
      const [first, second] = points
      const southwest = { lat: Math.min(first!.latitude, second!.latitude), lng: Math.min(first!.longitude, second!.longitude) }
      const northeast = { lat: Math.max(first!.latitude, second!.latitude), lng: Math.max(first!.longitude, second!.longitude) }
      await map.fitBounds(new LatLngBounds({ southwest, northeast, center: {
        lat: (southwest.lat + northeast.lat) / 2, lng: (southwest.lng + northeast.lng) / 2
      } }), 80)
    }
  }).catch(() => { if (!stopped) emit('failed') })
}

async function mountMap() {
  if (!host.value) return
  if (props.route) {
    scrollHost = await host.value.closest('ion-content')?.getScrollElement().catch(() => undefined)
    if (stopped || !host.value) return
    scrollHost?.addEventListener('scroll', placeRoute, { passive: true })
    window.addEventListener('scroll', placeRoute, true)
    window.addEventListener('ionScroll', placeRoute)
    window.addEventListener('resize', placeRoute)
    document.addEventListener('visibilitychange', placeRoute)
    observer = new ResizeObserver(placeRoute)
    observer.observe(host.value)
    const sheetContent = host.value.closest('.location-details')
    if (sheetContent) observer.observe(sheetContent)
    placeRoute()
    return
  }
  loadTimeout = setTimeout(() => { if (!stopped) emit('failed') }, 25_000)
  registered = true
  activeMaps++
  document.documentElement.classList.add('dn-native-location-map-full')
  try {
    const first = props.partner ?? props.mine
    map = await GoogleMap.create({
      id,
      element: host.value,
      apiKey: '', // Android reads the restricted key from AndroidManifest.xml.
      config: { center: { lat: first?.latitude ?? 52, lng: first?.longitude ?? 19 }, zoom: first ? 16 : 5 }
    })
    if (stopped) { await map.destroy(); return }
    if (props.interactive === false) disableMapTouch()
    else void map.enableTouch().catch(() => {})
    await map.setOnMarkerClickListener(({ latitude, longitude }) => {
      void map?.setCamera({ coordinate: { lat: latitude, lng: longitude }, zoom: 16, animate: true }).catch(() => {})
    })
    if (stopped || !host.value) return
    observer = new ResizeObserver(() => {
      syncOverlayExclusions()
      map?.setPadding({ top: 0, left: 0, right: 0, bottom: Math.max(0, (host.value?.getBoundingClientRect().bottom ?? 0) - (props.detailsTop ?? innerHeight)) }).catch(() => {})
    })
    observer.observe(host.value)
    if (props.controls) observer.observe(props.controls)
    syncOverlayExclusions()
    sync()
    void waitForTiles()
  } catch {
    if (!stopped) emit('failed')
    releaseTransparency()
  }
}

onMounted(() => { void mountMap() })

watch(() => [props.mine, props.partner, props.route], sync)
watch(() => props.focusRequest, request => {
  if (!request || !map) return
  const point = request.role === 'mine' ? props.mine : props.partner
  if (point) void map.setCamera({ coordinate: { lat: point.latitude, lng: point.longitude }, zoom: 16, animate: true }).catch(() => {})
})
watch(() => props.interactive, interactive => {
  if (props.route) return placeRoute()
  if (interactive === false) disableMapTouch()
  else if (map) void map.enableTouch().catch(() => {})
})
watch(() => props.covered, placeRoute, { flush: 'post' })
watch(() => props.controls, (next, prev) => {
  if (prev && observer) observer.unobserve(prev)
  if (next && observer) observer.observe(next)
  syncOverlayExclusions()
}, { immediate: true })
watch(() => props.detailsTop, () => {
  syncOverlayExclusions()
  if (props.route || !map || !host.value) return
  const bottom = Math.max(0, host.value.getBoundingClientRect().bottom - (props.detailsTop ?? innerHeight))
  void map.setPadding({ top: 0, left: 0, right: 0, bottom }).catch(() => {})
}, { immediate: true })
onBeforeUnmount(() => {
  stopped = true
  clearTimeout(loadTimeout)
  cancelAnimationFrame(placement)
  window.removeEventListener('scroll', placeRoute, true)
  scrollHost?.removeEventListener('scroll', placeRoute)
  window.removeEventListener('ionScroll', placeRoute)
  window.removeEventListener('resize', placeRoute)
  document.removeEventListener('visibilitychange', placeRoute)
  observer?.disconnect()
  if (props.route) void androidMapAvatars.removeRoute({ id }).catch(() => {})
  else syncAndroidMapTouchExclusions([])
  const instance = map
  map = undefined
  if (instance) {
    void instance.disableTouch().catch(() => {}).then(() => instance.destroy().catch(() => {}))
  }
  releaseTransparency()
})
</script>

<template>
  <div class="android-google-map">
    <capacitor-google-map ref="host" class="android-google-map-view" />
  </div>
</template>

<style scoped>
.android-google-map { position: absolute; inset: 0; }
.android-google-map-view { display: block; width: 100%; height: 100%; background: transparent; }
</style>
