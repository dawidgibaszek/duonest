<script setup lang="ts">
import { Capacitor } from '@capacitor/core'
import { locateOutline, lockClosedOutline, mapOutline } from 'ionicons/icons'
import { inject } from 'vue'
import type { Circle, Marker, Map as LeafletMap } from 'leaflet'
import type { DuoMapPin } from '~/utils/duoMapPin'
import type { HistoryCoordinate } from '~/composables/useDuoLocationHistory'
import { androidMapAvatars } from '~/utils/androidMapAvatar'
import 'leaflet/dist/leaflet.css'

type LocationPin = DuoMapPin & { accuracy?: number }
const props = defineProps<{ mine: LocationPin | null; partner: LocationPin | null; preview?: boolean; privateView?: boolean; detailsTop?: number; sheet?: HTMLElement; controls?: HTMLElement; interactive?: boolean; focusRequest?: { role: 'mine' | 'partner'; token: number }; routePaths?: HistoryCoordinate[][]; routeStops?: Array<{ lat: number; lng: number; label: string }> }>()
const emit = defineEmits<{ open: [] }>()
const apple = Capacitor.getPlatform() === 'ios' && Capacitor.isNativePlatform()
const android = Capacitor.getPlatform() === 'android' && Capacitor.isNativePlatform()
const androidConfigured = ref(false)
const surface = ref<HTMLElement>()
const failed = ref(false)
const localMap = computed(() => props.privateView || Boolean(props.routePaths))
const demoBasemap = inject<import('geojson').FeatureCollection | null>('duonest-map-demo-basemap', null)
const bottomInset = computed(() => props.detailsTop === undefined ? 0 : Math.max(0, (surface.value?.getBoundingClientRect().bottom ?? 0) - props.detailsTop))
let leaflet: typeof import('leaflet') | undefined
let map: LeafletMap | undefined
let observer: ResizeObserver | undefined
let visibilityObserver: IntersectionObserver | undefined
let markers: Array<Marker | undefined> = []
const circles: Array<Circle | undefined> = []
const markerIdentities: string[] = []
let visiblePoints = 0
let needsFit = true
let routeLayer: import('leaflet').Polyline | undefined
let routeHalo: import('leaflet').Polyline | undefined
let tiles: import('leaflet').TileLayer | undefined
let landmarks: import('leaflet').LayerGroup | undefined
let scale: import('leaflet').Control.Scale | undefined
let routeCenterLng = 0
let fitInsetTimer: ReturnType<typeof setTimeout> | undefined
let autoFitSheet = true

function routeLongitude(value: number) {
  return routeCenterLng + ((((value - routeCenterLng + 180) % 360) + 360) % 360 - 180)
}

function fit() {
  if (!map || !leaflet || !surface.value?.clientWidth || !surface.value.clientHeight) return
  if (routeLayer?.getBounds().isValid()) {
    map.fitBounds(routeLayer.getBounds(), { maxZoom: 17, paddingTopLeft: [28, 28], paddingBottomRight: [48, 52], animate: false })
    needsFit = false
    return
  }
  const points = markers.flatMap(marker => marker ? [marker.getLatLng()] : [])
  if (points.length) {
    if (props.preview && points[0]) map.setView(points[0], 16, { animate: false })
    else {
      const padding = Math.min(bottomInset.value, map.getSize().y * 0.53)
      map.fitBounds(leaflet.latLngBounds(points), {
        paddingTopLeft: [52, 78], paddingBottomRight: [52, 68 + padding], maxZoom: 16, animate: false
      })
    }
    needsFit = false
  }
}

function focusPoint(point: DuoMapPin) {
  if (!map || !leaflet) return
  autoFitSheet = false
  const zoom = 16
  const center = map.unproject(
    map.project(leaflet.latLng(point.latitude, point.longitude), zoom).add([0, bottomInset.value / 2]),
    zoom
  )
  map.flyTo(center, zoom, { duration: 0.6 })
}

function separatePins() {
  const [mine, partner] = markers
  if (!map || !mine || !partner) {
    for (const marker of markers) marker?.getElement()?.style.removeProperty('--duo-pin-offset')
    return
  }
  const first = map.latLngToContainerPoint(mine.getLatLng())
  const second = map.latLngToContainerPoint(partner.getLatLng())
  const overlap = Math.abs(first.x - second.x) < 112 && Math.abs(first.y - second.y) < 48
  const order = first.x <= second.x ? 1 : -1
  mine.getElement()?.style.setProperty('--duo-pin-offset', overlap ? `${-56 * order}px` : '0px')
  partner.getElement()?.style.setProperty('--duo-pin-offset', overlap ? `${56 * order}px` : '0px')
}

function draw() {
  const instance = map
  const library = leaflet
  if (!instance || !library) return
  const points = [props.mine, props.partner]
  points.forEach((point, index) => {
    const marker = markers[index]
    const circle = circles[index]
    const accurate = point?.accuracy !== undefined && Number.isFinite(point.accuracy) && point.accuracy > 0
    if (circle && (!accurate || props.preview || props.routePaths)) {
      circle.remove()
      circles[index] = undefined
    }
    if (!point) {
      marker?.remove()
      markers[index] = undefined
      return
    }
    const coords: [number, number] = [point.latitude, props.routePaths ? routeLongitude(point.longitude) : point.longitude]
    if (!props.preview && !props.routePaths && accurate && point.accuracy !== undefined) {
      if (circle) circle.setLatLng(coords).setRadius(point.accuracy)
      else circles[index] = library.circle(coords, {
        radius: point.accuracy, color: point.color, weight: 1, opacity: .65, fillOpacity: .12, interactive: false
      }).addTo(instance)
    }
    const identity = JSON.stringify([point.name, point.avatar, point.color])
    if (marker) marker.setLatLng(coords)
    if (marker && markerIdentities[index] === identity) return

    const pin = document.createElement('span')
    pin.className = 'duo-map-pin'
    const avatar = document.createElement('span')
    avatar.className = 'duo-map-pin-avatar'
    avatar.style.setProperty('--duo-pin-color', point.color)
    avatar.append(Array.from(point.name)[0]?.toLocaleUpperCase('pl-PL') || '?')
    if (point.avatar) {
      const photo = document.createElement('img')
      photo.alt = ''
      photo.addEventListener('error', () => photo.remove(), { once: true })
      photo.src = point.avatar
      avatar.append(photo)
    }
    const label = document.createElement('span')
    label.className = 'duo-map-pin-name'
    label.textContent = point.name
    pin.append(avatar, label)

    const icon = library.divIcon({ html: pin, className: 'duo-map-marker', iconSize: [40, 40], iconAnchor: [20, 20] })
    if (marker) marker.setIcon(icon)
    else {
      const created = library.marker(coords, { icon, interactive: !props.preview, keyboard: !props.preview }).addTo(instance)
      if (!props.preview) created.on('click', () => {
        const selected = index === 0 ? props.mine : props.partner
        if (selected) focusPoint(selected)
      })
      markers[index] = created
    }
    markerIdentities[index] = identity
  })
  const count = points.filter(Boolean).length
  if (localMap.value && !props.preview && !props.routePaths) {
    if (count && !scale) scale = library.control.scale({ imperial: false, position: 'bottomleft' }).addTo(instance)
    if (!count && scale) {
      scale.remove()
      scale = undefined
    }
  }
  if (!props.routePaths && (props.preview || count !== visiblePoints)) {
    needsFit = true
    fit()
  }
  visiblePoints = count
  separatePins()
}

function drawRoute() {
  routeLayer?.remove()
  routeHalo?.remove()
  landmarks?.remove()
  routeLayer = undefined
  routeHalo = undefined
  landmarks = undefined
  if (!map || !leaflet || !props.routePaths?.length) return
  const first = props.routePaths[0]?.[0]
  if (!first) return
  routeCenterLng = first[1]
  const paths = props.routePaths.map(path => path.map(([lat, lng]): HistoryCoordinate => [lat, routeLongitude(lng)]))
  routeHalo = leaflet.polyline(paths, { color: '#fffaf2', weight: 9, interactive: false }).addTo(map)
  routeLayer = leaflet.polyline(paths, { color: '#553a50', weight: 5, interactive: false }).addTo(map)
  landmarks = leaflet.layerGroup().addTo(map)
  const end = paths.at(-1)?.at(-1)
  const addLandmark = (position: HistoryCoordinate, label: string, kind: 'start' | 'finish' | 'stop') => {
    if (!landmarks || !leaflet) return
    const tooltip = document.createElement('span')
    tooltip.textContent = label
    const badge = document.createElement('span')
    badge.className = 'duo-route-point duo-route-point--' + kind
    badge.textContent = kind === 'start' ? 'A' : kind === 'finish' ? 'B' : 'Ⅱ'
    badge.setAttribute('aria-hidden', 'true')
    const icon = leaflet.divIcon({ html: badge, className: 'duo-route-landmark', iconSize: [24, 24] })
    leaflet.marker(position, { icon, title: label }).bindTooltip(tooltip, { direction: 'top' }).addTo(landmarks)
  }
  addLandmark([first[0], routeCenterLng], 'Początek podróży', 'start')
  if (end) addLandmark(end, 'Koniec podróży', 'finish')
  for (const stop of props.routeStops ?? []) addLandmark([stop.lat, routeLongitude(stop.lng)], stop.label, 'stop')
  needsFit = true
  fit()
}

async function mountLeaflet() {
  try {
    leaflet = await import('leaflet')
    if (!surface.value) return
    map = leaflet.map(surface.value, {
      preferCanvas: Boolean(demoBasemap),
      zoomControl: false,
      attributionControl: !props.preview && !localMap.value,
      dragging: !props.preview,
      touchZoom: !props.preview,
      doubleClickZoom: !props.preview,
      scrollWheelZoom: !props.preview,
      boxZoom: !props.preview,
      keyboard: !props.preview,
      zoomSnap: localMap.value ? 0.25 : 1
    })
    if (!props.preview) {
      map.attributionControl?.setPrefix(false)
      leaflet.control.zoom({ position: 'topright', zoomInTitle: 'Przybliż', zoomOutTitle: 'Oddal' }).addTo(map)
      map.on('zoomend', separatePins)
      map.on('dragstart', () => { autoFitSheet = false })
    }
    const initial = props.partner ?? props.mine
    map.setView(initial ? [initial.latitude, initial.longitude] : [52, 19], initial ? 16 : 5)
    if (demoBasemap) {
      leaflet.geoJSON(demoBasemap, {
        interactive: false,
        style: feature => {
          const kind = feature?.properties?.kind
          if (kind === 'water') return { stroke: false, fillColor: '#bfd7df', fillOpacity: .9 }
          if (kind === 'green') return { stroke: false, fillColor: '#d8e2cd', fillOpacity: .75 }
          return { color: kind === 'major' ? '#fffdf8' : '#f9f4ed', weight: kind === 'major' ? 3.5 : 1.6, opacity: .95 }
        }
      }).addTo(map)
      map.attributionControl?.remove()
    }
    if (localMap.value || demoBasemap) {
      if (!props.preview && props.routePaths) leaflet.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map)
      map.setMaxZoom(19)
    } else {
      tiles = leaflet.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        referrerPolicy: 'strict-origin-when-cross-origin',
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
      }).addTo(map)
      let loadedTiles = 0
      tiles.on('loading', () => { loadedTiles = 0 })
      tiles.on('tileload', () => { loadedTiles++ })
      tiles.on('load', () => { failed.value = loadedTiles === 0 })
    }
    observer = new ResizeObserver(() => {
      map?.invalidateSize({ pan: false })
      if (needsFit) fit()
    })
    observer.observe(surface.value)
    drawRoute()
    draw()
  } catch {
    failed.value = true
  }
}

function startLeaflet() {
  if (!surface.value) return
  if (!props.preview) {
    void mountLeaflet()
    return
  }
  visibilityObserver = new IntersectionObserver(([entry]) => {
    if (!entry?.isIntersecting) return
    visibilityObserver?.disconnect()
    void mountLeaflet()
  })
  visibilityObserver.observe(surface.value)
}

onMounted(() => {
  if (localMap.value) {
    startLeaflet()
  } else if (android) {
    void androidMapAvatars.isConfigured().then(({ configured }) => {
      androidConfigured.value = configured
      failed.value = !configured
    }).catch(() => { failed.value = true })
  } else if (!apple) {
    startLeaflet()
  }
})

watch(() => [props.mine, props.partner], draw)
watch(() => props.routePaths, drawRoute)
watch(bottomInset, inset => {
  if (!autoFitSheet || !props.sheet || !inset) return
  clearTimeout(fitInsetTimer)
  fitInsetTimer = setTimeout(() => {
    if (autoFitSheet) fit()
  }, 100)
})
watch(() => props.focusRequest, request => {
  if (!request || (apple || android) && !localMap.value) return
  const point = request.role === 'mine' ? props.mine : props.partner
  if (point) focusPoint(point)
})
onBeforeUnmount(() => {
  clearTimeout(fitInsetTimer)
  observer?.disconnect()
  visibilityObserver?.disconnect()
  map?.remove()
})
</script>

<template>
  <div class="duo-map dn-local-button-colors" :class="{ 'duo-map--preview': preview, 'duo-map--route': routePaths, 'duo-map--private': privateView, 'duo-map--demo': demoBasemap, 'duo-map--fallback': failed }"
    :style="{ '--duo-map-bottom-inset': `${bottomInset}px` }">
    <DuoAppleLocationMap v-if="apple && !localMap" :mine="mine" :partner="partner" :preview="Boolean(preview)" :sheet="sheet" :details-top="detailsTop" :controls="controls" :interactive="interactive" :focus-request="focusRequest" />
    <DuoAndroidMapPreview v-else-if="androidConfigured && preview && !localMap" :partner="partner" @ready="failed = false" @failed="failed = true" />
    <DuoAndroidLocationMap v-else-if="androidConfigured && !localMap" :mine="mine" :partner="partner" :details-top="detailsTop" :controls="controls" :interactive="interactive" :focus-request="focusRequest" />
    <div v-else ref="surface" class="duo-map-surface" :role="preview ? undefined : 'region'"
      :aria-label="preview ? undefined : routePaths ? 'Mapa podróży' : 'Mapa Waszych pozycji'" :aria-hidden="preview || undefined" />
    <button v-if="(!apple && !android || localMap) && !preview && (routePaths || mine || partner)" type="button" class="duo-map-center" :aria-label="routePaths ? 'Pokaż całą trasę' : 'Dopasuj mapę do pozycji'" @click="fit">
      <ion-icon :icon="locateOutline" aria-hidden="true" />
    </button>
    <span v-if="localMap && !preview && !demoBasemap" class="duo-map-offline">
      <ion-icon :icon="lockClosedOutline" aria-hidden="true" />
      {{ routePaths ? 'Trasa offline' : 'Mapa prywatna' }}
    </span>
    <button v-if="preview" type="button" class="duo-map-preview-link dn-button-preview" aria-label="Otwórz mapę lokalizacji" @click="emit('open')" />
    <span v-if="demoBasemap || (preview && !apple && !android && !localMap)" class="duo-map-credit">
      <template v-if="demoBasemap">
        <a href="https://openfreemap.org/" target="_blank" rel="noopener">OpenFreeMap</a> ·
        <a href="https://openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> ·
      </template>
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>
    </span>
    <div v-if="failed" class="duo-map-unavailable" role="status">
      <ion-icon :icon="mapOutline" aria-hidden="true" />
      <span>{{ tiles ? 'Brak podkładu mapy' : 'Mapa chwilowo niedostępna' }}</span>
      <button v-if="tiles && !preview" type="button" @click="tiles.redraw()">Ponów</button>
    </div>
  </div>
</template>

<style scoped>
.duo-map { height: clamp(260px, 43dvh, 520px); position: relative; isolation: isolate; overflow: hidden; background: var(--dn-cream); }
.duo-map--preview { height: clamp(112px, 18vw, 148px); border-radius: 20px; }
:is(.duo-map--private, .duo-map--route, .duo-map--fallback) .duo-map-surface {
  --map-dot: color-mix(in srgb, var(--dn-muted) 24%, transparent);
  background-color: color-mix(in srgb, var(--dn-bg) 75%, var(--dn-cream));
  background-image: radial-gradient(circle, var(--map-dot) 1px, transparent 1.25px);
  background-size: 15px 15px;
}
.duo-map--demo .duo-map-surface { background: #e9e3db; }
.duo-map-offline { position: absolute; z-index: 500; bottom: calc(var(--duo-map-bottom-inset, 0px) + 12px); right: 14px; display: flex; align-items: center; gap: 5px; padding: 5px 9px; color: var(--dn-muted); background: var(--dn-bg); border: 1px solid var(--dn-line); border-radius: 999px; font-size: .72rem; pointer-events: none; }
.duo-map-preview-link { position: absolute; inset: 0; z-index: 490; width: 100%; background: transparent; }
.duo-map-preview-link:focus-visible { outline-offset: -3px; }
.duo-map-credit { position: absolute; z-index: 500; right: 8px; bottom: calc(var(--duo-map-bottom-inset, 0px) + 5px); padding: 3px 7px; border-radius: 999px; background: var(--dn-bg); color: var(--dn-muted); font: 500 .65rem/1.2 var(--dn-sans, system-ui); }
.duo-map-credit a { color: inherit; }
.duo-map--preview .duo-map-credit { bottom: 5px; }
.duo-map :deep(.duo-map-pin) { position: absolute; top: 50%; left: 50%; display: grid; justify-items: center; gap: 4px; width: max-content; transform: translate(calc(-50% + var(--duo-pin-offset, 0px)), -19px); }
.duo-map :deep(.duo-map-pin-avatar) { position: relative; display: grid; place-items: center; width: 38px; height: 38px; overflow: hidden; border: 3px solid #fff; border-radius: 50%; box-shadow: 0 3px 9px #241b2040; background: color-mix(in srgb, var(--duo-pin-color, #625642) 60%, #231820); color: #fff; font: 700 14px/1 var(--dn-sans, system-ui); }
.duo-map :deep(.duo-map-pin-avatar img) { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.duo-map :deep(.duo-map-pin-name) { max-width: 112px; padding: 4px 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border-radius: 999px; background: var(--dn-bg); color: var(--dn-ink); box-shadow: 0 2px 6px #241b2022; font: 650 .71rem/1.2 var(--dn-sans, system-ui); }
.duo-map :deep(.duo-route-point) { display: grid; place-items: center; width: 24px; height: 24px; border: 2px solid #fffaf2; border-radius: 50%; background: #553a50; color: white; box-shadow: 0 2px 6px #241b2040; font: 700 .72rem/1 var(--dn-sans, system-ui); }
.duo-map :deep(.duo-route-point--start) { background: #356352; }
.duo-map :deep(.duo-route-point--stop) { background: #fffaf2; color: #553a50; border-color: #553a50; }
.duo-map-surface { width: 100%; height: 100%; background: var(--dn-cream); }
.duo-map:not(.duo-map--preview) :deep(.leaflet-top.leaflet-right) { top: calc(var(--location-controls-safe-top, env(safe-area-inset-top)) + var(--duo-map-controls-offset, 12px) + 54px); }
.duo-map:not(.duo-map--preview) :deep(.leaflet-bottom) { bottom: var(--duo-map-bottom-inset, 0px); }
.duo-map :deep(.leaflet-control-zoom) { overflow: hidden; margin: 0 14px 0 0; border: 1px solid var(--dn-line); border-radius: 22px; background: var(--dn-bg); box-shadow: 0 4px 16px #241b2020; }
.duo-map :deep(.leaflet-control-zoom a) { display: grid; place-items: center; width: 44px; height: 44px; background: var(--dn-bg); color: var(--dn-ink); border-color: var(--dn-line); font: 500 1.2rem/1 var(--dn-sans, system-ui); }
.duo-map :deep(.leaflet-control-zoom a:hover) { background: var(--dn-canvas); }
.duo-map :deep(.leaflet-control-zoom a.leaflet-disabled) { color: var(--dn-muted); opacity: .6; }
.duo-map :deep(.leaflet-control-scale-line) { color: var(--dn-ink); background: var(--dn-bg); border-color: var(--dn-muted); border-radius: 0 0 4px 4px; }
.duo-map-center { position: absolute; z-index: 500; top: calc(var(--location-controls-safe-top, env(safe-area-inset-top)) + var(--duo-map-controls-offset, 12px)); right: 14px; display: grid; width: 44px; height: 44px; place-items: center; border: 1px solid var(--dn-line); border-radius: 50%; background: var(--dn-bg); color: var(--dn-ink); box-shadow: 0 4px 16px #241b2020; font-size: 21px; }
.duo-map-center:hover { background: var(--dn-canvas); }
.duo-map-unavailable { position: absolute; z-index: 500; bottom: calc(var(--duo-map-bottom-inset, 0px) + 34px); left: 14px; display: flex; align-items: center; gap: 6px; padding: 3px 9px; border: 1px solid var(--dn-line); border-radius: 999px; background: var(--dn-bg); color: var(--dn-muted); font-size: .75rem; }
.duo-map-unavailable button { min-height: 44px; padding-inline: 5px; border: 0; background: transparent; color: var(--dn-ink); text-decoration: underline; }
</style>
