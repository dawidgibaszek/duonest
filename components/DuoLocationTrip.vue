<script setup lang="ts">
import { pauseOutline, playOutline, timeOutline } from 'ionicons/icons'
import type { HistoryActivity, LocationTrip } from '~/composables/useDuoLocationHistory'
import type { DuoMapPin } from '~/utils/duoMapPin'
import { historyDistance as km, historyDuration as duration, historyFrame, historyRoute } from '~/utils/duoHistoryReplay'

const props = defineProps<{
  trip: LocationTrip
  person: Omit<DuoMapPin, 'latitude' | 'longitude'>
  labels: Record<HistoryActivity, string>
  embedded?: boolean
  visible: boolean
}>()
const formatNumber = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 1 })
const time = ref(props.trip.startedAt)
const playing = ref(false)
const multiplier = ref(30)
const chartMetric = ref<'speed' | 'distance'>('speed')
const paths = computed(() => historyRoute(props.trip))
const frame = computed(() => historyFrame(props.trip, time.value))
const stopLabels = computed(() => props.trip.stops.map(stop => ({
  lat: stop.lat, lng: stop.lng, label: `Postój · ${timeLabel(stop.startedAt)} · ${duration((stop.endedAt - stop.startedAt) / 1000)}`
})))
const marker = computed<DuoMapPin | null>(() => {
  const position = frame.value?.position
  const avatar = props.person.avatar?.startsWith('data:image/') ? props.person.avatar : undefined
  return position ? { ...props.person, avatar, latitude: position[0], longitude: position[1] } : null
})
const replayable = computed(() => props.trip.points.length > 1)
const timeLabel = new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format
const endpointTime = new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit' })
const events = computed(() => {
  // Confirmed stops already have a duration. Don't repeat them as zero-length sections.
  const sections = props.trip.segments.filter(segment => segment.activity !== 'stationary' ||
    !props.trip.stops.some(stop => stop.startedAt < segment.endedAt && stop.endedAt > segment.startedAt))
  return [...sections, ...props.trip.stops].sort((a, b) => a.startedAt - b.startedAt)
})
const kph = (speed: number) => `${formatNumber.format(speed * 3.6)} km/h`
const totalDuration = computed(() => Math.max(1, props.trip.endedAt - props.trip.startedAt))
const cursor = computed(() => (time.value - props.trip.startedAt) * 400 / totalDuration.value)
const statistics = computed(() => {
  const trip = props.trip
  return [
    { label: trip.gapSeconds ? 'Dystans z pomiarów' : 'Dystans', value: trip.distanceMeters ? km(trip.distanceMeters) : 'Brak pomiaru' },
    { label: 'Czas podróży', value: duration(totalDuration.value / 1000) },
    ...(trip.movingSeconds === undefined ? [] : [{ label: 'W ruchu', value: duration(trip.movingSeconds) }]),
    ...(trip.stoppedSeconds === undefined ? [] : [{ label: 'Na postoju', value: trip.stoppedSeconds ? duration(trip.stoppedSeconds) : '0 min' }]),
    ...(trip.averageSpeedMps == null ? [] : [{ label: 'Średnia całej podróży', value: kph(trip.averageSpeedMps) }]),
    ...(trip.movingSpeedMps == null ? [] : [{ label: 'Średnia w ruchu', value: kph(trip.movingSpeedMps) }]),
    ...(trip.maxSpeedMps == null ? [] : [{ label: 'Maksymalna prędkość', value: kph(trip.maxSpeedMps) }])
  ]
})

const chartPath = computed(() => {
  const values = props.trip.timeline.map(sample => chartMetric.value === 'speed' ? sample.speedMps : sample.distanceMeters)
  const peak = Math.max(1, ...values.map(value => value ?? 0))
  const gaps = new Set(props.trip.gaps.map(gap => gap.endedAt))
  let continues = false
  return values.map((value, index) => {
    const point = props.trip.points[index]
    if (!point || value === null) {
      continues = false
      return ''
    }
    const x = (point[0] - props.trip.startedAt) * 400 / totalDuration.value
    const y = 93 - value / peak * 80
    const command = continues && !gaps.has(point[0]) ? 'L' : 'M'
    continues = true
    return `${command}${x.toFixed(2)} ${y.toFixed(2)}`
  }).join(' ')
})

let animation = 0
let lastFrame = 0
let lastUpdate = 0
function pause() {
  playing.value = false
  cancelAnimationFrame(animation)
  lastFrame = 0
  lastUpdate = 0
}
function advance(now: number) {
  if (!playing.value) return
  if (!lastFrame) lastFrame = now
  // Limit native map marker synchronization while retaining elapsed playback time.
  if (now - lastUpdate >= 50) {
    time.value = Math.min(props.trip.endedAt, time.value + (now - lastFrame) * multiplier.value)
    lastFrame = now
    lastUpdate = now
  }
  if (time.value >= props.trip.endedAt) pause()
  else animation = requestAnimationFrame(advance)
}
function togglePlay() {
  if (playing.value) return pause()
  if (time.value >= props.trip.endedAt) time.value = props.trip.startedAt
  playing.value = true
  animation = requestAnimationFrame(advance)
}
function seek(at: number) {
  pause()
  time.value = Math.min(props.trip.endedAt, Math.max(props.trip.startedAt, at))
}
function seekChart(event: MouseEvent) {
  const bounds = (event.currentTarget as SVGElement).getBoundingClientRect()
  if (bounds.width > 0) seek(props.trip.startedAt + (event.clientX - bounds.left) / bounds.width * totalDuration.value)
}
watch(() => props.visible, visible => { if (!visible) pause() })
onBeforeUnmount(pause)
</script>

<template>
  <div class="trip-layout dn-local-button-colors" :class="{ 'trip-layout--embedded': embedded }">
    <div class="trip-map-panel">
      <div class="trip-map" :class="{ 'trip-map--static': !replayable }">
        <DuoLocationMap v-if="visible" :mine="null" :partner="marker" :route-paths="paths" :route-stops="stopLabels" :embedded-route="embedded" />
      </div>
      <section v-if="replayable" class="trip-replay" aria-label="Odtwarzanie trasy">
        <div class="trip-replay-controls">
          <button type="button" class="trip-play" :aria-label="playing ? 'Wstrzymaj odtwarzanie' : 'Odtwórz trasę'" @click="togglePlay">
            <ion-icon :icon="playing ? pauseOutline : playOutline" aria-hidden="true" />
          </button>
          <div class="trip-replay-caption">
            <strong>{{ timeLabel(time) }}</strong>
            <span v-if="frame">
              {{ labels[frame.activity] }}<template v-if="frame.sample?.speedMps != null"> · {{ kph(frame.sample.speedMps) }}</template>
              <template v-if="trip.distanceMeters && frame.distanceMeters !== undefined"> · {{ km(frame.distanceMeters) }}</template>
            </span>
            <span v-else>Przerwa w pomiarach</span>
          </div>
          <select v-model.number="multiplier" aria-label="Prędkość odtwarzania">
            <option :value="10">10×</option>
            <option :value="30">30×</option>
            <option :value="60">60×</option>
            <option :value="120">120×</option>
          </select>
        </div>
        <input type="range" class="trip-seek" :min="trip.startedAt" :max="trip.endedAt" step="any"
          :value="time" :style="{ '--trip-progress': cursor / 4 + '%' }" aria-label="Czas odtwarzania" :aria-valuetext="timeLabel(time)"
          @input="seek(Number(($event.target as HTMLInputElement).value))">
        <div class="trip-endpoints">
          <span>Początek <b>{{ endpointTime.format(trip.startedAt) }}</b></span>
          <span>Koniec <b>{{ endpointTime.format(trip.endedAt) }}</b></span>
        </div>
      </section>
    </div>
    <div class="trip-body">
      <p v-if="!replayable" class="trip-note">Za mało pomiarów do odtworzenia trasy.</p>
      <p v-if="trip.gapSeconds" class="trip-note">Przerwy w rejestrowaniu · {{ duration(trip.gapSeconds) }}. Linia trasy urywa się tam, gdzie brakuje pomiarów.</p>
      <dl class="trip-stats">
        <div v-for="stat in statistics" :key="stat.label"><dt>{{ stat.label }}</dt><dd>{{ stat.value }}</dd></div>
      </dl>
      <div v-if="replayable && trip.timeline.length" class="trip-chart">
        <div class="trip-chart-options" role="group" aria-label="Wartość na wykresie">
          <button type="button" :aria-pressed="chartMetric === 'speed'" @click="chartMetric = 'speed'">Prędkość</button>
          <button type="button" :aria-pressed="chartMetric === 'distance'" @click="chartMetric = 'distance'">Dystans</button>
        </div>
        <svg viewBox="0 0 400 100" preserveAspectRatio="none" aria-hidden="true" @click="seekChart">
          <path d="M0 94H400 M0 54H400 M0 14H400" class="chart-grid" />
          <path :d="chartPath" class="chart-series" />
          <path :d="`M${cursor} 7V94`" class="chart-cursor" />
        </svg>
      </div>
      <section v-if="trip.segments.length > 1 || trip.stops.length" class="trip-events" aria-label="Odcinki i postoje">
        <h3>Odcinki i postoje</h3>
        <button v-for="event in events" :key="('activity' in event ? 'segment-' : 'stop-') + event.startedAt" type="button" @click="seek(event.startedAt)">
          <ion-icon :icon="'activity' in event ? playOutline : timeOutline" aria-hidden="true" />
          <span>{{ 'activity' in event ? labels[event.activity] : 'Postój' }}</span>
          <small>{{ timeLabel(event.startedAt) }} · {{ 'distanceMeters' in event ? km(event.distanceMeters) : duration((event.endedAt - event.startedAt) / 1000) }}</small>
        </button>
      </section>
    </div>
  </div>
</template>

<style scoped>
.trip-layout { min-height: 0; flex: 1; overflow: auto; overscroll-behavior: contain; padding: 10px max(16px, calc((100% - 660px) / 2)) max(20px, env(safe-area-inset-bottom)); }
.trip-layout--embedded { overflow: visible; padding: 0; }
.trip-map-panel { border: 1px solid var(--dn-line); border-radius: 16px; background: var(--dn-canvas); }
.trip-map { height: clamp(228px, 39dvh, 460px); overflow: hidden; border-radius: 15px 15px 0 0; }
.trip-layout--embedded .trip-map { height: clamp(220px, 34dvh, 380px); }
.trip-map--static { border-radius: 15px; }
.trip-map :deep(.duo-map) { height: 100%; --location-controls-safe-top: 0px; --duo-map-controls-offset: 10px; }
.trip-replay { padding: 12px; border-top: 1px solid var(--dn-line); }
.trip-replay-controls { display: flex; align-items: center; gap: 12px; }
.trip-play { display: grid; place-items: center; flex: 0 0 48px; min-height: 48px; padding: 0; border: 0; border-radius: 50%; background: var(--dn-ink); color: var(--dn-bg); font-size: 20px; }
.trip-replay-caption { flex: 1; display: grid; gap: 2px; font-variant-numeric: tabular-nums; min-width: 0; }
.trip-replay-caption strong { font: 800 1.27rem/1.2 var(--dn-sans, system-ui); }
.trip-replay-caption span, .trip-note { color: var(--dn-muted); font-size: .83rem; }
.trip-replay select { min-height: 44px; padding: 0 9px; color: var(--dn-ink); background: var(--dn-bg); border: 1px solid var(--dn-line); border-radius: 12px; font-weight: 700; }
.trip-seek { display: block; appearance: none; width: 100%; height: 44px; margin: 0; background: transparent; cursor: pointer; }
.trip-seek::-webkit-slider-runnable-track { height: 5px; border-radius: 999px; background: linear-gradient(to right, var(--dn-ink) var(--trip-progress), var(--dn-line) var(--trip-progress)); }
.trip-seek::-moz-range-track { height: 5px; border-radius: 999px; background: linear-gradient(to right, var(--dn-ink) var(--trip-progress), var(--dn-line) var(--trip-progress)); }
.trip-seek::-webkit-slider-thumb { appearance: none; width: 18px; height: 18px; margin-top: -6.5px; border: 2px solid var(--dn-bg); border-radius: 50%; background: var(--dn-ink); }
.trip-seek::-moz-range-thumb { width: 14px; height: 14px; border: 2px solid var(--dn-bg); border-radius: 50%; background: var(--dn-ink); }
.trip-endpoints { display: flex; justify-content: space-between; gap: 6px; color: var(--dn-muted); font-size: .75rem; font-variant-numeric: tabular-nums; }
.trip-endpoints b { color: var(--dn-ink); }
.trip-chart { margin-top: 16px; padding: 8px; border: 1px solid var(--dn-line); border-radius: 15px; background: var(--dn-bg); }
.trip-chart-options { display: flex; gap: 4px; padding-bottom: 4px; }
.trip-chart-options button { min-height: 44px; padding: 4px 12px; border: 0; border-radius: 999px; background: transparent; color: var(--dn-muted); }
.trip-chart-options button[aria-pressed="true"] { background: var(--dn-cream); color: var(--dn-cream-ink); font-weight: 650; }
.trip-chart svg { display: block; width: 100%; height: 84px; cursor: crosshair; }
.trip-chart path { fill: none; vector-effect: non-scaling-stroke; }
.chart-grid { stroke: var(--dn-line); }
.chart-series { stroke: var(--dn-ink); stroke-width: 1.8px; }
.chart-cursor { stroke: var(--dn-muted); stroke-dasharray: 4 3; }
.trip-note { margin: 12px 0; padding: 10px 12px; border-radius: 13px; background: var(--dn-canvas); line-height: 1.45; }
.trip-stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 14px; margin: 16px 0 0; overflow-wrap: anywhere; }
.trip-stats div:nth-child(-n+2) { border: 0; padding: 12px; border-radius: 16px; background: var(--dn-cream); }
.trip-stats div { border-top: 1px solid var(--dn-line); padding-top: 8px; }
.trip-stats dt { color: var(--dn-muted); font-size: .83rem; }
.trip-stats dd { margin: 4px 0 0; font-size: clamp(1rem, 4.7vw, 1.22rem); line-height: 1.2; font-weight: 800; font-variant-numeric: tabular-nums; }
.trip-events h3 { margin: 24px 0 8px; font: 600 1.33rem/1.2 var(--dn-serif); }
.trip-events button { display: flex; align-items: center; text-align: left; gap: 8px; width: 100%; min-height: 44px; padding: 6px 10px; border: 0; border-bottom: 1px solid var(--dn-line); color: var(--dn-ink); background: var(--dn-bg); }
.trip-events button:hover { background: var(--dn-canvas); }
.trip-layout :is(button, select, input):focus-visible { outline: 2px solid var(--dn-ink); outline-offset: 2px; }
.trip-events button span { flex: 1; }
.trip-events button small { color: var(--dn-muted); text-align: end; }
.trip-layout--embedded :is(.trip-map-panel, .trip-chart, .trip-replay select, .trip-events button) {
  border-color: var(--location-glass-edge);
  background: var(--location-glass-control);
}
.trip-layout--embedded .trip-events button:hover { background: var(--dn-canvas); }
.trip-layout--embedded :is(.trip-endpoints, .trip-stats dt, .trip-replay-caption span) { color: var(--location-glass-muted); }
</style>
