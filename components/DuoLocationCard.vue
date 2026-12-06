<script setup lang="ts">
import { useDuoAvatars } from '~/composables/useDuoAvatars'
import { Capacitor } from '@capacitor/core'
import { createAnimation } from '@ionic/vue'
import { nativeLocation, useDuoLocation, type DuoPosition } from '~/composables/useDuoLocation'
import { appleMaps } from '~/utils/duoAppleMaps'
import type { DuoMapPin } from '~/utils/duoMapPin'

const { ownAvatarImage, partnerAvatarImage } = useDuoAvatars()

const { currentUser, partnerUser, currentUserAccentColor, partnerUserAccentColor } = useDuoState()
const props = defineProps<{ partnerName: string; openFromWidget?: boolean; standalone?: boolean }>()
const emit = defineEmits<{ mapClosed: [] }>()
const {
  mapVisible, nextMapRequestAt, mapRequestBusy, mapRequestPending, refreshAttempt, pendingStop, canStartLocation, myPosition, theirPosition, distance, sharing, sharingError, updatingSharing, clock, awaitingFirstFix, deadlineLabel,
  isLocationStatusOn, isLocationAttentionNeeded, locationStatusLabel, locationModeInfo, locationSettingsButtonLabel,
  refreshLocationStatus, openLocationSettings, startSharing, stopSharing, partnerLocationRequestMessage,
  partnerLocationReadFailed, canRetryFirstFix, retryFirstFix, isLocationNativeApp
} = useDuoLocation()
const isOpen = ref(false)
const closing = ref(false)
const mapReady = ref(false)
const sheet = ref<HTMLElement>()
const sheetHandle = ref<HTMLButtonElement>()
const expanded = ref(true)
const dragOffset = ref<number>()
const detailsTop = ref<number>()
const coveringMap = ref(false)
const mapControls = ref<HTMLElement>()
const focusRequest = ref<{ role: 'mine' | 'partner'; token: number }>()
let focusToken = 0
let trackFrame = 0
let closeTimer: ReturnType<typeof setTimeout> | undefined
let coverFinished = false
let completingClose = false
const titleId = useId()
const detailsTitleId = useId()
const cooldownId = useId()
const cooldownMessage = computed(() => {
  if (mapRequestBusy.value || mapRequestPending.value || clock.value >= nextMapRequestAt.value) return ''
  const retryTime = new Date(nextMapRequestAt.value).toLocaleTimeString('pl-PL', {
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  })
  return `Kolejną prośbę o odczyt możesz wysłać o ${retryTime}.`
})
let drag: { id: number; y: number; offset: number; limit: number; moved: boolean } | undefined
let suppressTap = false
let sheetObserver: ResizeObserver | undefined

function measureSheet() {
  detailsTop.value = sheet.value?.getBoundingClientRect().top
}

function trackSnap() {
  cancelAnimationFrame(trackFrame)
  const until = performance.now() + 300
  const frame = () => {
    measureSheet()
    if (sheet.value && performance.now() < until) trackFrame = requestAnimationFrame(frame)
  }
  trackFrame = requestAnimationFrame(frame)
}

function startDrag(event: PointerEvent) {
  const el = sheet.value
  if (!el || !event.isPrimary || event.button !== 0 || closing.value) return
  const heading = el.querySelector<HTMLElement>('.location-details-heading')!
  const floor = heading.offsetTop + heading.offsetHeight + parseFloat(getComputedStyle(el).paddingBottom) + 8
  const offset = new DOMMatrixReadOnly(getComputedStyle(el).transform).m42
  suppressTap = false
  drag = { id: event.pointerId, y: event.clientY, offset, limit: Math.max(0, el.offsetHeight - floor), moved: false }
}

function moveDrag(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.id) return
  const dy = event.clientY - drag.y
  if (!drag.moved && Math.abs(dy) < 5) return
  drag.moved = true
  sheet.value!.setPointerCapture(event.pointerId)
  dragOffset.value = Math.max(0, Math.min(drag.limit, drag.offset + dy))
  void nextTick(measureSheet)
}

function endDrag(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.id) return
  if (drag.moved) {
    suppressTap = true
    const dy = event.clientY - drag.y
    if (event.type === 'pointerup' && Math.abs(dy) >= 16) expanded.value = dy < 0
    dragOffset.value = undefined
    trackSnap()
  }
  drag = undefined
}

function guardClick(event: MouseEvent) {
  if (suppressTap && event.detail !== 0) {
    event.preventDefault()
    event.stopPropagation()
    suppressTap = false
  }
}

function toggleSheet() {
  expanded.value = !expanded.value
  trackSnap()
}

onMounted(() => {
  watch(() => props.openFromWidget, (open) => { if (open) isOpen.value = true }, { immediate: true })
})

const router = useRouter()
watch(() => router.currentRoute.value.path, (path) => {
  if (isOpen.value && path !== '/tabs/nest') closeMap()
})

async function showMap() {
  expanded.value = true
  routeError.value = ''
  settingsError.value = ''
  mapVisible.value = true
  void refreshLocationStatus()
  mapReady.value = true
  await nextTick()
  if (sheet.value) {
    sheetObserver = new ResizeObserver(measureSheet)
    sheetObserver.observe(sheet.value)
    sheetObserver.observe(sheet.value.parentElement!)
    measureSheet()
  }
}

const native = Capacitor.isNativePlatform()
const platform = Capacitor.getPlatform()
const coverBeforeDismiss = native && (platform === 'android' || platform === 'ios')

const leaveMapAnimation = (element: HTMLElement) => createAnimation()
  .addElement(element)
  .duration(180)
  .easing('ease-out')
  .fromTo('opacity', 1, 0)
  .afterClearStyles(['opacity'])

async function finishCoveredClose() {
  if (!closing.value || !coverFinished || completingClose) return
  completingClose = true
  mapReady.value = false
  await nextTick()
  isOpen.value = false
}

function closeMap() {
  if (closing.value) return
  beginMapDismiss()
  if (!coverBeforeDismiss) {
    isOpen.value = false
    return
  }
  coveringMap.value = true
  closeTimer = setTimeout(() => {
    coverFinished = true
    void finishCoveredClose()
  }, 320)
}

function beginMapDismiss() {
  mapVisible.value = false
  closing.value = true
}

function canDismissMap() {
  if (coverFinished) return true
  closeMap()
  return false
}

function finishMapDismiss() {
  if (closeTimer) clearTimeout(closeTimer)
  closeTimer = undefined
  coverFinished = false
  completingClose = false
  coveringMap.value = false
  mapReady.value = false
  isOpen.value = false
  closing.value = false
  drag = undefined
  dragOffset.value = undefined
  detailsTop.value = undefined
  sheetObserver?.disconnect()
  cancelAnimationFrame(trackFrame)
  emit('mapClosed')
}

onBeforeUnmount(() => {
  if (isOpen.value) mapVisible.value = false
  if (closeTimer) clearTimeout(closeTimer)
  sheetObserver?.disconnect()
  cancelAnimationFrame(trackFrame)
})
const stopping = ref(false)
const routeError = ref('')
const settingsError = ref('')

const formatter = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 1 })
const distanceLabel = computed(() => {
  if (distance.value === null) return ''
  return distance.value < 1000 ? `${Math.round(distance.value)} m` : `${formatter.format(distance.value / 1000)} km`
})

function address(point: DuoPosition) {
  const a = point.address
  return [[a?.street, a?.number].filter(Boolean).join(' '), a?.city, a?.country].filter(Boolean)
}

function age(point: DuoPosition) {
  const minutes = Math.max(0, Math.floor((clock.value - point.captured_at) / 60_000))
  if (minutes === 0) return 'Przed chwilą'
  if (minutes < 60) return `${minutes} min temu`
  if (minutes < 1440) return `${Math.floor(minutes / 60)} godz. temu`
  return new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium', timeStyle: 'short' }).format(point.captured_at)
}

const ownIdentity = computed(() => ({
  name: currentUser.value.name?.trim() || 'Ty',
  avatar: ownAvatarImage.value,
  color: currentUserAccentColor.value
}))
const partnerIdentity = computed(() => ({
  name: partnerUser.value?.name?.trim() || props.partnerName,
  avatar: partnerAvatarImage.value,
  color: partnerUserAccentColor.value
}))
const people = computed(() => [
  { role: 'mine', label: ownIdentity.value.name, color: ownIdentity.value.color, point: myPosition.value },
  { role: 'partner', label: partnerIdentity.value.name, color: partnerIdentity.value.color, point: theirPosition.value }
])
function mapPin(position: DuoPosition | null, identity: Omit<DuoMapPin, 'latitude' | 'longitude'>): DuoMapPin | null {
  return position && { latitude: position.latitude, longitude: position.longitude, ...identity }
}

const ownMarker = computed(() => mapPin(myPosition.value, ownIdentity.value))
const partnerMarker = computed(() => mapPin(theirPosition.value, partnerIdentity.value))

function refreshPosition() {
  clock.value = Date.now()
  if (clock.value >= nextMapRequestAt.value) refreshAttempt.value++
}

async function focusPerson(role: 'mine' | 'partner') {
  const token = ++focusToken
  const panel = sheet.value
  expanded.value = false
  sheetHandle.value?.focus({ preventScroll: true })
  trackSnap()
  await nextTick()
  await Promise.allSettled(panel?.getAnimations?.().map(animation => animation.finished) ?? [])
  if (sheet.value !== panel || closing.value) return
  measureSheet()
  await nextTick()
  if (token === focusToken && sheet.value === panel && !closing.value) focusRequest.value = { role, token }
}

async function navigateToPartner() {
  const destination = partnerMarker.value
  if (!destination) return
  const { latitude, longitude, name } = destination
  routeError.value = ''
  try {
    if (native && platform === 'ios') {
      await appleMaps.navigate({ latitude, longitude, name })
    } else if (native && platform === 'android') {
      await nativeLocation.navigate({ latitude, longitude })
    } else {
      const url = new URL('https://www.google.com/maps/dir/')
      url.searchParams.set('api', '1')
      url.searchParams.set('destination', `${latitude},${longitude}`)
      window.open(url.toString(), '_blank', 'noopener,noreferrer')
    }
  } catch {
    routeError.value = 'Nie udało się otworzyć aplikacji z mapami.'
  }
}

async function openSystemLocationSettings() {
  settingsError.value = ''
  try {
    await openLocationSettings()
  } catch {
    settingsError.value = 'Nie udało się otworzyć ustawień aplikacji.'
  }
}

async function stop() {
  stopping.value = true
  try {
    await stopSharing()
  } catch {
    // The composable provides the retry message.
  } finally {
    stopping.value = false
  }
}

</script>

<template>
  <section v-if="!standalone" class="location-card" aria-label="Lokalizacja">
    <DuoLocationMap v-if="theirPosition" class="location-window" :mine="null" :partner="partnerMarker" preview @open="isOpen = true" />
    <button type="button" class="location-open" @click="isOpen = true">
      <DuoNestIcon name="location" tile class="location-pin" />
      <span class="location-card-copy">
        <strong>Lokalizacja</strong>
        <span>{{ theirPosition ? address(theirPosition).join(', ') || 'Adres niedostępny' : 'Brak udostępnionej pozycji' }}</span>
        <small v-if="theirPosition">{{ partnerName }} · {{ age(theirPosition) }}</small>
      </span>
      <span class="location-open-end">
        <b v-if="distanceLabel">{{ distanceLabel }}</b>
        <span>Otwórz mapę</span>
      </span>
      <ion-icon class="dn-pastel-icon" data-tone="mint" :icon="ioniconsChevronForwardOutline" aria-hidden="true" />
    </button>
  </section>

  <ion-modal :is-open="isOpen" mode="ios" class="location-map-modal"
    :class="{ 'location-map-modal--ios': native && platform === 'ios', 'location-map-modal--android': native && platform === 'android' }"
    :aria-labelledby="titleId" :can-dismiss="coverBeforeDismiss ? canDismissMap : true"
    :leave-animation="coverBeforeDismiss ? leaveMapAnimation : undefined" data-no-swipe
    @didPresent="showMap" @willDismiss="beginMapDismiss" @didDismiss="finishMapDismiss">
    <div class="location-map-screen" :class="{ 'is-covering': coveringMap }">
      <DuoLocationMap v-if="mapReady" class="location-map-full" :mine="ownMarker" :partner="partnerMarker"
        :details-top="detailsTop" :sheet="sheet" :controls="mapControls" :interactive="!closing" :focus-request="focusRequest" />
      <header ref="mapControls" class="location-header">
        <DuoNestIcon name="location" tile />
        <h2 :id="titleId">Lokalizacja</h2>
        <button type="button" class="location-close" aria-label="Zamknij mapę" @click="closeMap">
          <ion-icon :icon="ioniconsCloseOutline" aria-hidden="true" />
        </button>
      </header>
      <section v-if="mapReady" ref="sheet" class="location-sheet" :class="{ collapsed: !expanded, dragging: dragOffset !== undefined }"
        :style="dragOffset === undefined ? undefined : { transform: 'translateY(' + dragOffset + 'px)' }"
        :aria-labelledby="detailsTitleId" @pointerdown="startDrag" @pointermove="moveDrag" @pointerup="endDrag"
        @pointercancel="endDrag" @lostpointercapture.self="endDrag" @click.capture="guardClick">
        <button ref="sheetHandle" class="sheet-handle dn-button-preview" type="button" :aria-expanded="expanded" :aria-labelledby="detailsTitleId" @click="toggleSheet" />
      <div class="location-details">
        <div class="location-details-heading">
          <div class="location-heading-title">
            <h3 :id="detailsTitleId">Wasze pozycje</h3>
            <span class="location-status-pill" :class="{ 'is-on': isLocationStatusOn }">{{ locationStatusLabel }}</span>
          </div>
          <button v-if="partnerMarker" type="button" class="location-route" @click="navigateToPartner">
            <ion-icon :icon="ioniconsNavigateOutline" aria-hidden="true" />
            Nawiguj
          </button>
        </div>
        <p v-if="routeError" class="location-error" role="status">{{ routeError }}</p>
        <button type="button" class="dn-button-secondary location-action" :disabled="mapRequestBusy || mapRequestPending"
          :aria-describedby="cooldownMessage ? cooldownId : undefined" @click="refreshPosition">Odśwież pozycję</button>
        <p v-if="partnerLocationRequestMessage" class="location-request-status" role="status">{{ partnerLocationRequestMessage }}</p>
        <p v-if="cooldownMessage" :id="cooldownId" class="location-request-status" role="status">{{ cooldownMessage }}</p>
        <div v-if="distanceLabel" class="location-summary">
          <span>Odległość między ostatnimi odczytami</span><strong>{{ distanceLabel }}</strong>
        </div>
        <button v-for="person in people" :key="person.role" type="button" class="location-person"
          :disabled="!person.point" @click="focusPerson(person.role as 'mine' | 'partner')">
          <span class="location-dot" :style="{ backgroundColor: person.color }" aria-hidden="true" />
          <div>
            <strong>{{ person.label }}</strong>
            <p v-if="person.point">{{ address(person.point).join(', ') || 'Adres niedostępny' }}</p>
            <p v-else-if="person.role === 'mine' && awaitingFirstFix" role="status">Ustalam pozycję…</p>
            <p v-else-if="person.role === 'partner' && partnerLocationReadFailed">Nie udało się odczytać udostępnionej pozycji.</p>
            <p v-else>Brak aktualnej pozycji</p>
            <small v-if="person.point"><template v-if="clock - person.point.captured_at >= 5 * 60_000">Ostatni odczyt · </template>{{ age(person.point) }} · Dokładność ok. {{ Math.ceil(person.point.accuracy) }} m</small>
          </div>
        </button>
        <div class="location-permission" :class="{ 'is-warn': isLocationAttentionNeeded }">
          <span class="location-permission-icon">
            <ion-icon :icon="isLocationAttentionNeeded ? ioniconsAlertCircleOutline : ioniconsCheckmarkCircleOutline" aria-hidden="true" />
          </span>
          <div class="location-permission-copy">
            <strong>{{ locationModeInfo.title }}</strong>
            <p>{{ locationModeInfo.sub }}</p>
            <p v-if="deadlineLabel">Udostępnianie do {{ deadlineLabel }}</p>
          </div>
        </div>
        <p v-if="sharingError" class="location-error" role="status">{{ sharingError }}</p>
        <p v-if="settingsError" class="location-error" role="status">{{ settingsError }}</p>
        <button v-if="canRetryFirstFix" type="button" class="dn-button-secondary location-action"
          :disabled="stopping || updatingSharing" @click="retryFirstFix">
          Ponów odczyt mojej pozycji
        </button>
        <button v-if="sharing || myPosition || pendingStop || sharingError.startsWith('Telefon przestał')" type="button" class="dn-button-primary location-action"
          :disabled="stopping || updatingSharing" @click="stop">
          {{ stopping ? 'Zatrzymuję…' : (sharing || myPosition) ? 'Zatrzymaj udostępnianie' : 'Usuń ostatni odczyt' }}
        </button>
        <button v-else-if="canStartLocation" type="button" class="dn-button-primary location-action" :disabled="updatingSharing" @click="startSharing">
          {{ updatingSharing ? 'Włączam…' : isLocationNativeApp ? 'Włącz udostępnianie' : 'Udostępnij na godzinę' }}
        </button>
        <button v-if="native" type="button" class="dn-button-secondary location-action" @click="openSystemLocationSettings">
          <ion-icon :icon="ioniconsSettingsOutline" aria-hidden="true" />
          {{ locationSettingsButtonLabel }}
        </button>
      </div>
      </section>
    </div>
  </ion-modal>
</template>

<style scoped>
.location-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-self: start;
  min-width: 0;
  border: 1px solid var(--dn-field-line);
  border-radius: var(--nx-card-radius, 28px);
  overflow: hidden;
  background: transparent;
}
.location-card .location-window {
  --dn-cream: transparent;
  width: 100%;
  height: clamp(140px, 24vw, 190px);
  border-radius: 0;
}
.location-open {
  --dn-button-surface: transparent;
  display: flex;
  width: 100%;
  min-height: 72px;
  align-items: center;
  gap: 10px;
  padding: 14px;
  border: 0;
  background: transparent;
  text-align: left;
  font-family: inherit;
  color: var(--dn-ink);
  cursor: pointer;
}
.location-window + .location-open { border-top: 1px solid var(--dn-line); }
.location-open .location-pin {
  width: 37px;
  height: 37px;
  border: 1px solid var(--dn-line);
  background: transparent;
  border-radius: 50%;
  font-size: 19px;
}
.location-card-copy {
  display: grid;
  flex: 1;
  min-width: 0;
  gap: 3px;
  overflow-wrap: anywhere;
}
.location-card-copy strong { font-size: 17px; letter-spacing: -.035em; }
.location-card-copy > span, .location-details small, .location-note {
  color: var(--dn-muted); font-size: .81rem; line-height: 1.45;
}
.location-card-copy small { color: var(--dn-muted); font-size: .73rem; }
.location-open-end { display: grid; justify-items: end; gap: 3px; padding-inline-start: 10px; border-inline-start: 1px solid var(--dn-line); color: var(--dn-accent-ink); font-size: 12px; }
.location-open-end b { color: var(--dn-ink); font-size: 15px; }
.location-open > ion-icon:last-child { flex: none; color: var(--dn-muted); }
.location-map-modal { --location-controls-safe-top: max(env(safe-area-inset-top), var(--ion-safe-area-top, 0px), var(--location-native-top, 0px)); --width: 100%; --height: 100%; --max-width: none; --max-height: none; --border-radius: 0; --background: var(--dn-cream); --box-shadow: none; }
.location-map-modal--ios { --location-native-top: 54px; --backdrop-opacity: 0; }
.location-map-modal--android { --location-native-top: 26px; --backdrop-opacity: 0; }
.location-map-screen { position: relative; width: 100%; height: 100%; overflow: hidden; background: var(--dn-cream); }
.location-map-screen::after { content: ''; position: absolute; inset: 0; z-index: 700; background: var(--dn-bg); opacity: 0; pointer-events: none; transition: opacity 300ms ease-in-out; }
.location-map-screen.is-covering::after { opacity: 1; pointer-events: auto; }
.location-map-full { position: absolute; inset: 0; height: 100%; }
.location-header { position: absolute; top: calc(var(--location-controls-safe-top) + 10px); left: 14px; z-index: 600; display: flex; align-items: center; gap: 8px; padding: 4px; background: var(--dn-bg); border: 1px solid var(--dn-line); border-radius: 999px; }
.location-header .nest-icon { --wash: var(--dn-accent); --dn-icon-glyph: var(--dn-glyph-rose); font-size: 20px; border-radius: 50%; }
.location-header h2 { font: 600 20px/1.1 var(--dn-serif); margin: 0; }
.location-close { --dn-button-ink: var(--dn-accent-ink); display: grid; place-items: center; width: 44px; height: 44px; font-size: 22px; border-radius: 50%; }
.location-sheet { position: absolute; bottom: 0; inset-inline: 0; margin-inline: auto; width: min(600px, 100%); z-index: 610; border-radius: 28px 28px 0 0; background: var(--dn-canvas); border: 1px solid var(--dn-line); padding-bottom: env(safe-area-inset-bottom, 0px); touch-action: none; user-select: none; overflow: clip; box-shadow: 0 -2px 12px #0002; transform: translateY(0); transition: transform 220ms ease-out; }
.location-sheet.collapsed { transform: translateY(max(0px, calc(100% - 72px - env(safe-area-inset-bottom, 0px)))); }
.location-sheet.dragging { transition: none; }
.sheet-handle { display: block; width: 100%; height: 24px; border: 0; background: linear-gradient(var(--dn-accent-press), var(--dn-accent-press)) center / 36px 4px no-repeat; }
.location-details { display: grid; gap: 12px; padding: 0 18px 20px; }
.location-details-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 40px; }
.location-heading-title { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.location-status-pill { padding: 4px 9px; border-radius: 999px; background: var(--dn-soft); color: var(--dn-muted); font-size: .74rem; font-weight: 600; white-space: nowrap; }
.location-status-pill.is-on { background: var(--dn-cream); color: var(--dn-cream-ink); }
.location-details h3 { font: 600 23px/1.1 var(--dn-serif); margin: 0; }
.location-route { display: inline-flex; align-items: center; gap: 6px; min-height: 40px; padding: 0 13px; border-radius: 999px; background: var(--dn-cream); color: var(--dn-ink); font-size: .82rem; font-weight: 700; }
.location-route ion-icon { font-size: 16px; }
.location-summary { display: flex; align-items: center; justify-content: space-between; gap: 12px; background: var(--dn-cream); border-radius: 16px; padding: 12px 14px; font-size: .84rem; }
.location-summary strong { font: 600 23px/1.2 var(--dn-serif); white-space: nowrap; }
.location-person { display: flex; align-items: baseline; gap: 10px; width: 100%; border: 1px solid var(--dn-line); border-radius: 16px; padding: 10px; background: var(--dn-bg); color: var(--dn-ink); font: inherit; text-align: left; cursor: pointer; }
.location-person:disabled { cursor: default; }
.location-person p { margin: 4px 0; font-size: .88rem; }
.location-dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
.location-permission { display: flex; align-items: flex-start; gap: 10px; padding: 12px; border-radius: 16px; background: var(--dn-soft); }
.location-permission.is-warn { background: var(--dn-cream); }
.location-permission-icon { width: 34px; height: 34px; flex: 0 0 34px; border-radius: 10px; background: #ffffff; color: var(--dn-glyph-mint); display: grid; place-items: center; font-size: 17px; }
.location-permission-copy { min-width: 0; display: grid; gap: 2px; }
.location-permission-copy strong { font-size: .84rem; font-weight: 600; color: var(--dn-ink); line-height: 1.3; }
.location-permission-copy p { margin: 0; font-size: .78rem; line-height: 1.42; color: var(--dn-muted); }
.location-permission.is-warn .location-permission-copy p { color: var(--dn-cream-ink); }
.location-action { width: 100%; }
.location-error { color: var(--dn-danger); font-size: .83rem; margin: 0; }
.location-request-status { font-size: .83rem; margin: 0; }
.location-note { margin: 0; }
</style>
