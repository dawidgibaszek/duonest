<script setup lang="ts">
import { useDuoAvatars } from '~/composables/useDuoAvatars'
import { Capacitor } from '@capacitor/core'
import { createAnimation } from '@ionic/vue'
import { nativeLocation, useDuoLocation, type DuoPosition } from '~/composables/useDuoLocation'
import { isNativeHistory, locationHistoryApi, type LocationHistoryStatus } from '~/composables/useDuoLocationHistory'
import { batteryDeadOutline, bookmarkOutline, locateOutline, peopleOutline, refreshOutline, shieldCheckmarkOutline, timeOutline } from 'ionicons/icons'
import { appleMaps } from '~/utils/duoAppleMaps'
import { isMobileUiPreview } from '~/utils/mobileUiPreview'
import type { DuoMapPin } from '~/utils/duoMapPin'

const { ownAvatarImage, partnerAvatarImage } = useDuoAvatars()

const { authUser, partnership, currentUser, partnerUser, currentUserAccentColor, partnerUserAccentColor } = useDuoState()
const props = defineProps<{ partnerName: string; openFromWidget?: boolean; standalone?: boolean }>()
const emit = defineEmits<{ mapClosed: [] }>()
const {
  mapVisible, positionsVisible, nextMapRequestAt, mapRequestBusy, mapRequestPending, refreshAttempt, pendingStop, myPosition, theirPosition, distance, sharing, sharingError, updatingSharing, clock, awaitingFirstFix, deadlineLabel,
  activePair, backgroundLocationAvailable, canStartLocation, isLocationAttentionNeeded, locationStatusLabel, locationModeInfo, locationSettingsButtonLabel,
  refreshLocationStatus, openLocationSettings, startSharing, stopSharing, partnerLocationRequestMessage,
  partnerLocationReadFailed, canRetryFirstFix, retryFirstFix
} = useDuoLocation()
const isOpen = ref(false)
const closing = ref(false)
const mapReady = ref(false)
const accountHistoryAvailable = ref(false)
const historyAvailable = computed(() => Boolean(activePair.value) || accountHistoryAvailable.value)
const historySettingsId = useId()
const locationTabs = [
  { id: 'positions', label: 'Pozycje', title: 'Wasze pozycje', icon: peopleOutline },
  { id: 'history', label: 'Historia', title: 'Historia podróży', icon: timeOutline },
  { id: 'places', label: 'Miejsca', title: 'Moje miejsca', icon: bookmarkOutline },
  { id: 'settings', label: 'Ustawienia', title: 'Ustawienia lokalizacji', icon: ioniconsSettingsOutline }
] as const
type LocationTab = typeof locationTabs[number]['id']
const locationTab = ref<LocationTab>('positions')
const showingHistoryPanel = computed(() => locationTab.value === 'history' || locationTab.value === 'settings')
const visitedTabs = reactive(new Set<LocationTab>())
const locationTabTitle = computed(() => locationTabs.find(tab => tab.id === locationTab.value)?.title)
const visibleTabs = computed(() => locationTabs.filter(({ id }) =>
  (id !== 'history' || historyAvailable.value) && (id !== 'places' || activePair.value)))
const placesAvailable = isNativeHistory()
const ownDisplayed = myPosition
const partnerDisplayed = theirPosition
const historyScope = computed(() => `${authUser.value?.id ?? ''}|${currentUser.value.id}|${partnership.value?.id ?? ''}`)
const sheet = ref<HTMLElement>()
const sheetHandle = ref<HTMLButtonElement>()
const sheetBody = ref<HTMLElement>()
const sheetOverview = ref<HTMLElement>()
const sheetMenu = ref<HTMLElement>()
const sharingNotice = ref<HTMLElement>()
const sheetTitle = ref<HTMLHeadingElement>()
const historySettingsTitle = ref<HTMLHeadingElement>()
const sheetStops = ['peek', 'half', 'full'] as const
type SheetStop = typeof sheetStops[number]
const sheetStop = ref<SheetStop>('peek')
const sheetHeights = shallowRef({ peek: 170, half: 320, full: 520 })
const dragHeight = ref<number>()
const expanded = computed(() => sheetStop.value !== 'peek')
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
const detailsBodyId = useId()
const cooldownId = useId()
const webRefreshId = useId()
const webPrivacyId = useId()
const cooldownMessage = computed(() => {
  if (mapRequestBusy.value || mapRequestPending.value || clock.value >= nextMapRequestAt.value) return ''
  const retryTime = new Date(nextMapRequestAt.value).toLocaleTimeString('pl-PL', {
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  })
  return `Kolejną prośbę o odczyt możesz wysłać o ${retryTime}.`
})
let drag: {
  source: 'handle' | 'body'
  id: number
  x: number
  y: number
  height: number
  lastY: number
  lastTime: number
  velocity: number
} | undefined
let suppressTap = false
let sheetObserver: ResizeObserver | undefined

function resizeSheet() {
  const panel = sheet.value
  const screen = panel?.parentElement?.getBoundingClientRect()
  const header = mapControls.value?.getBoundingClientRect()
  if (!panel || !screen || !header) return
  const bottom = parseFloat(getComputedStyle(panel).bottom)
  const full = Math.max(0, Math.min(screen.height * .83, 760, screen.bottom - header.bottom - bottom - 54))
  const menu = sheetMenu.value
  const menuHeight = menu ? menu.offsetHeight + parseFloat(getComputedStyle(menu).marginBottom) : 0
  const chromeHeight = (sheetHandle.value?.offsetHeight ?? 0) + menuHeight + 2 * panel.clientTop
  const peek = Math.min(full, chromeHeight + (sheetOverview.value?.offsetHeight ?? 0))
  const notice = sharingNotice.value
  const overview = sheetOverview.value
  const noticeHeight = notice?.offsetHeight && overview
    ? notice.getBoundingClientRect().bottom - overview.getBoundingClientRect().top + chromeHeight + 8
    : 0
  const half = Math.max((peek + full) / 2, Math.min(full - 32, noticeHeight))
  sheetHeights.value = { peek, half, full }
  trackSnap()
}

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

function setSheetStop(stop: SheetStop) {
  if (stop !== 'full' && sheetBody.value) sheetBody.value.scrollTop = 0
  if (stop === 'peek') {
    if (sheetBody.value?.querySelector('.location-details :focus')) {
      sheetHandle.value?.focus({ preventScroll: true })
    }
  }
  sheetStop.value = stop
  trackSnap()
}

function stepSheet(direction: -1 | 1) {
  const next = sheetStops[sheetStops.indexOf(sheetStop.value) + direction]
  if (next) setSheetStop(next)
}

function startDrag(source: 'handle' | 'body', id: number, x: number, y: number, time: number) {
  if (!sheet.value || drag || closing.value) return false
  suppressTap = false
  drag = { source, id, x, y, height: sheet.value.getBoundingClientRect().height, lastY: y, lastTime: time, velocity: 0 }
  return true
}

function moveDrag(x: number, y: number, event: PointerEvent | TouchEvent) {
  if (!drag) return
  const dy = y - drag.y
  if (dragHeight.value === undefined) {
    if (Math.abs(dy) < 6 && Math.abs(x - drag.x) < 6) return
    if (Math.abs(x - drag.x) > Math.abs(dy) ||
      (drag.source === 'body' && (!event.cancelable || (sheetStop.value === 'full' && dy < 0)))) {
      drag = undefined
      return
    }
  }
  event.preventDefault()
  const elapsed = event.timeStamp - drag.lastTime
  if (elapsed > 0) drag.velocity = (drag.lastY - y) / elapsed
  drag.lastY = y
  drag.lastTime = event.timeStamp
  const { peek, full } = sheetHeights.value
  dragHeight.value = Math.min(full, Math.max(peek, drag.height - dy))
  void nextTick(measureSheet)
}

function endDrag(time: number, cancelled: boolean) {
  if (!drag) return
  if (dragHeight.value !== undefined) {
    const height = dragHeight.value
    const velocity = time - drag.lastTime < 90 ? drag.velocity : 0
    const projectedHeight = height + Math.max(-120, Math.min(120, velocity * 160))
    const stops = sheetHeights.value
    const stop = sheetStops.reduce((nearest, candidate) =>
      Math.abs(stops[candidate] - projectedHeight) < Math.abs(stops[nearest] - projectedHeight) ? candidate : nearest,
    sheetStop.value)
    suppressTap = drag.source === 'handle'
    dragHeight.value = undefined
    setSheetStop(cancelled ? sheetStop.value : stop)
  }
  drag = undefined
}

function onHandleDown(event: PointerEvent) {
  if (event.isPrimary && event.button === 0 && startDrag('handle', event.pointerId, event.clientX, event.clientY, event.timeStamp)) {
    sheetHandle.value?.setPointerCapture(event.pointerId)
  }
}

function onHandleMove(event: PointerEvent) {
  if (drag?.source === 'handle' && drag.id === event.pointerId) moveDrag(event.clientX, event.clientY, event)
}

function onHandleEnd(event: PointerEvent) {
  if (drag?.source === 'handle' && drag.id === event.pointerId) endDrag(event.timeStamp, event.type !== 'pointerup')
}

function onBodyTouchStart(event: TouchEvent) {
  if (drag?.source === 'body' && event.touches.length > 1) endDrag(event.timeStamp, true)
  const touch = event.touches[0]
  if (touch && event.touches.length === 1 && (sheetBody.value?.scrollTop ?? 0) <= 0) {
    startDrag('body', touch.identifier, touch.clientX, touch.clientY, event.timeStamp)
  }
}

function onBodyTouchMove(event: TouchEvent) {
  if (drag?.source !== 'body') return
  const touch = Array.from(event.changedTouches).find(touch => touch.identifier === drag?.id)
  if (touch) moveDrag(touch.clientX, touch.clientY, event)
}

function onBodyTouchEnd(event: TouchEvent) {
  if (drag?.source === 'body' && Array.from(event.changedTouches).some(touch => touch.identifier === drag?.id)) {
    endDrag(event.timeStamp, event.type === 'touchcancel')
  }
}

function toggleSheet(event: MouseEvent) {
  if (suppressTap && event.detail !== 0) {
    suppressTap = false
    return
  }
  setSheetStop(sheetStop.value === 'full' ? 'peek' : 'full')
}

function onDetailsFocus(event: FocusEvent) {
  if (sheetStop.value === 'half' && event.target instanceof HTMLElement && event.target.matches(':focus-visible')) {
    setSheetStop('full')
  }
}

function selectLocationTab(tab: LocationTab) {
  if (locationTab.value !== tab && sheetBody.value) sheetBody.value.scrollTop = 0
  locationTab.value = tab
  visitedTabs.add(tab)
  if (tab !== 'positions' && sheetStop.value !== 'full') setSheetStop('full')
}

watch([locationTab, expanded, mapReady, closing], ([tab, open, ready, leaving]) => {
  if (ready && !leaving) positionsVisible.value = tab === 'positions' || !open
}, { flush: 'sync' })

async function openLocationSettingsTab(history = false) {
  selectLocationTab('settings')
  await nextTick()
  const heading = history ? historySettingsTitle.value : sheetTitle.value
  heading?.focus({ preventScroll: true })
  if (history) heading?.scrollIntoView({ block: 'start' })
}

function onBodyWheel(event: WheelEvent) {
  if (event.deltaY > 0 && sheetStop.value !== 'full' && !drag) {
    event.preventDefault()
    setSheetStop('full')
  }
}

onMounted(() => {
  watch(() => props.openFromWidget, (open) => { if (open) isOpen.value = true }, { immediate: true })
})

const router = useRouter()
watch(() => router.currentRoute.value.path, (path) => {
  if (isOpen.value && path !== '/tabs/nest') closeMap()
})
watch(historyScope, () => {
  accountHistoryAvailable.value = false
  if (isOpen.value) closeMap()
}, { flush: 'sync' })
async function showMap() {
  if (closing.value) return
  sheetStop.value = 'half'
  routeError.value = ''
  settingsError.value = ''
  mapVisible.value = true
  void refreshLocationStatus()
  accountHistoryAvailable.value = false
  if (!historyAvailable.value && authUser.value) {
    const scope = historyScope.value
    void locationHistoryApi<LocationHistoryStatus>({ action: 'status' }).then(status => {
      if (isOpen.value && scope === historyScope.value) accountHistoryAvailable.value =
        status.available || status.recording || Boolean(status.hasHistory || status.hasLegacyHistory)
    }).catch(() => {})
  }
  mapReady.value = true
  await nextTick()
  if (sheet.value && !closing.value) {
    sheetObserver = new ResizeObserver(resizeSheet)
    sheetObserver.observe(sheet.value.parentElement!)
    if (sheetMenu.value) sheetObserver.observe(sheetMenu.value)
    if (mapControls.value) sheetObserver.observe(mapControls.value)
    resizeSheet()
  }
}

const native = Capacitor.isNativePlatform()
const platform = Capacitor.getPlatform()
const iosMap = native && platform === 'ios'
const coverBeforeDismiss = iosMap || (native && platform === 'android')
const mapRevealed = ref(false)
const openingMap = computed(() => iosMap && !mapRevealed.value)
const iosTripVisible = ref(false)

function revealMap() {
  if (openingMap.value && !closing.value) mapRevealed.value = true
}

function showTripMap(visible: boolean) {
  // The trip takes over the single MapKit surface while its details are visible.
  if (iosMap && !closing.value) iosTripVisible.value = visible
}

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
  mapRevealed.value = false
  iosTripVisible.value = false
  isOpen.value = false
  closing.value = false
  locationTab.value = 'positions'
  visitedTabs.clear()
  drag = undefined
  dragHeight.value = undefined
  suppressTap = false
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
  const measured = distance.value
  if (measured === null) return ''
  return measured < 1000 ? `${Math.round(measured)} m` : `${formatter.format(measured / 1000)} km`
})

type DisplayPosition = Pick<DuoPosition, 'latitude' | 'longitude' | 'accuracy' | 'captured_at' | 'address'>

function address(point: DisplayPosition) {
  const a = point.address
  return [[a?.street, a?.number].filter(Boolean).join(' '), a?.city, a?.country].filter(Boolean)
}

function age(point: DisplayPosition) {
  const minutes = Math.max(0, Math.floor((Math.max(clock.value, Date.now()) - point.captured_at) / 60_000))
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
  { role: 'mine' as const, identity: ownIdentity.value, point: ownDisplayed.value },
  { role: 'partner' as const, identity: partnerIdentity.value, point: partnerDisplayed.value }
].map(person => {
  const level = person.point?.battery_percent
  const battery = typeof level === 'number' && Number.isInteger(level) && level >= 0 && level <= 100 ? level : null
  return {
    ...person, battery,
    batteryTone: battery === null ? undefined : battery < 20 ? 'low' : battery < 50 ? 'medium' : 'high',
    batteryLabel: battery === null ? 'Brak odczytu baterii' : `Poziom baterii z ostatniego odczytu: ${battery}%`
  }
}))
function mapPin(position: DisplayPosition | null | undefined, identity: Omit<DuoMapPin, 'latitude' | 'longitude'>) {
  return position ? { latitude: position.latitude, longitude: position.longitude, accuracy: position.accuracy, ...identity } : null
}

const ownMarker = computed(() => mapPin(ownDisplayed.value, ownIdentity.value))
const partnerMarker = computed(() => mapPin(partnerDisplayed.value, partnerIdentity.value))
const partnerStatus = computed(() => {
  if (mapRequestPending.value) return 'Oczekiwanie na odczyt'
  if (partnerLocationReadFailed.value) return 'Odczyt niedostępny'
  return 'Brak pozycji'
})
const requestDisabled = computed(() => !native || !activePair.value || mapRequestBusy.value || mapRequestPending.value || !!cooldownMessage.value)

function refreshPosition() {
  if (requestDisabled.value) return
  clock.value = Date.now()
  if (clock.value >= nextMapRequestAt.value) refreshAttempt.value++
}

async function focusPerson(role: 'mine' | 'partner') {
  const token = ++focusToken
  const panel = sheet.value
  setSheetStop('peek')
  sheetHandle.value?.focus({ preventScroll: true })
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
      const url = new URL('https://www.openstreetmap.org/')
      url.searchParams.set('mlat', String(latitude))
      url.searchParams.set('mlon', String(longitude))
      url.hash = `map=17/${latitude}/${longitude}`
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
    <DuoLocationMap v-if="partnerDisplayed" class="location-window"
      :mine="null" :partner="partnerMarker" preview @open="isOpen = true" />
    <button type="button" class="location-open" @click="isOpen = true">
      <DuoNestIcon name="location" tile class="location-pin" />
      <span class="location-card-copy">
        <strong>Lokalizacja</strong>
        <span>{{ partnerDisplayed ? address(partnerDisplayed).join(', ') || age(partnerDisplayed) : 'Pozycje, historia i ustawienia' }}</span>
      </span>
      <strong v-if="distanceLabel" class="location-open-distance">{{ distanceLabel }}</strong>
      <ion-icon :icon="ioniconsChevronForwardOutline" aria-hidden="true" />
    </button>
  </section>

  <ion-modal :is-open="isOpen" mode="ios" class="location-map-modal"
    :class="{ 'location-map-modal--ios': iosMap, 'location-map-modal--android': native && platform === 'android' }"
    :aria-labelledby="titleId" :can-dismiss="coverBeforeDismiss ? canDismissMap : true"
    :leave-animation="coverBeforeDismiss ? leaveMapAnimation : undefined" data-no-swipe
    @didPresent="showMap()" @willDismiss="beginMapDismiss" @didDismiss="finishMapDismiss">
    <div class="location-map-screen" :class="{ 'is-opening': openingMap, 'is-covering': coveringMap, 'has-full-sheet': sheetStop === 'full' }">
      <DuoLocationMap v-if="mapReady && !iosTripVisible" class="location-map-full" :mine="ownMarker" :partner="partnerMarker"
        :details-top="detailsTop" :sheet="sheet" :controls="mapControls" :interactive="!closing && !openingMap"
        :focus-request="focusRequest" @ready="revealMap" />
      <header ref="mapControls" class="location-header">
        <h2 :id="titleId">Lokalizacja</h2>
        <button type="button" class="location-close" aria-label="Zamknij mapę" @click="closeMap">
          <ion-icon :icon="ioniconsCloseOutline" aria-hidden="true" />
        </button>
      </header>
      <section v-if="mapReady" ref="sheet" class="location-sheet dn-local-button-colors"
        :class="{ collapsed: !expanded, 'is-full': sheetStop === 'full', dragging: dragHeight !== undefined }"
        :style="{ height: (dragHeight ?? sheetHeights[sheetStop]) + 'px' }" :aria-labelledby="detailsTitleId" :inert="openingMap">
        <button ref="sheetHandle" class="sheet-handle dn-button-preview" type="button" :aria-expanded="expanded" :aria-controls="detailsBodyId"
          :aria-label="sheetStop === 'full' ? 'Zwiń panel lokalizacji' : 'Rozwiń panel lokalizacji'" @click="toggleSheet"
          @keydown.up.prevent="stepSheet(1)" @keydown.down.prevent="stepSheet(-1)"
          @pointerdown="onHandleDown" @pointermove="onHandleMove" @pointerup="onHandleEnd"
          @pointercancel="onHandleEnd" @lostpointercapture="onHandleEnd">
          <span aria-hidden="true" />
        </button>
        <div ref="sheetBody" class="location-sheet-body" @touchstart.passive="onBodyTouchStart" @touchmove="onBodyTouchMove"
          @touchend="onBodyTouchEnd" @touchcancel="onBodyTouchEnd" @wheel="onBodyWheel">
          <div ref="sheetOverview" class="location-sheet-overview">
            <div class="location-details-heading">
              <h3 :id="detailsTitleId" ref="sheetTitle" class="location-panel-title" tabindex="-1">{{ locationTabTitle }}</h3>
              <button v-if="locationTab === 'positions'" type="button" class="location-refresh" :disabled="requestDisabled" aria-label="Odśwież pozycję"
                :aria-describedby="!native ? webRefreshId : cooldownMessage ? cooldownId : undefined" @click="refreshPosition">
                <ion-icon :icon="refreshOutline" aria-hidden="true" />
                <span>Odśwież</span>
              </button>
            </div>
            <template v-if="locationTab === 'positions'">
              <p v-if="routeError" class="location-error" role="status">{{ routeError }}</p>
              <p v-if="!native" :id="webRefreshId" class="location-request-status">O nowy odczyt możesz poprosić w aplikacji DuoNest na telefonie.</p>
              <p v-else-if="cooldownMessage" :id="cooldownId" class="location-request-status" role="status">{{ cooldownMessage }}</p>
              <p v-else-if="partnerLocationRequestMessage" class="location-request-status" role="status">{{ partnerLocationRequestMessage }}</p>
            </template>
          </div>
          <div :id="detailsBodyId" :inert="!expanded" class="location-details" @focusin="onDetailsFocus">
            <section v-show="locationTab === 'positions'" class="location-positions">
              <div class="location-people">
                <button v-for="person in people" :key="person.role" type="button" class="location-person"
                  :disabled="!person.point" @click="focusPerson(person.role)">
                  <span class="location-profile-avatar" :style="{ '--location-profile-color': person.identity.color }" aria-hidden="true">
                    {{ person.identity.name.slice(0, 1).toLocaleUpperCase('pl-PL') }}
                    <img v-if="person.identity.avatar" :src="person.identity.avatar" alt="" />
                  </span>
                  <span class="location-person-copy">
                    <strong>{{ person.identity.name }}</strong>
                    <span v-if="person.point" class="location-person-note">
                      {{ address(person.point).join(', ') || 'Pozycja na mapie' }}
                      <small>{{ age(person.point) }} · Dokładność ok. {{ Math.ceil(person.point.accuracy) }} m<template v-if="person.role === 'partner' && distanceLabel"> · Między odczytami {{ distanceLabel }}</template></small>
                    </span>
                    <span v-else-if="person.role === 'partner'" class="location-person-note" aria-live="polite">{{ partnerStatus }}</span>
                    <span v-else-if="person.role === 'mine' && awaitingFirstFix" class="location-person-note" role="status">Ustalam pozycję…</span>
                    <span v-else class="location-person-note">Brak aktualnego odczytu</span>
                  </span>
                  <span class="location-person-accessories">
                    <ion-icon v-if="person.point" :icon="locateOutline" aria-hidden="true" />
                    <span v-if="person.point" class="location-battery" :data-battery-tone="person.batteryTone"
                      role="img" :aria-label="person.batteryLabel" :title="person.batteryLabel">
                      <span class="location-battery-icon" :style="{ '--battery-level': (person.battery ?? 0) + '%' }" aria-hidden="true">
                        <ion-icon :icon="batteryDeadOutline" />
                      </span>
                      <span aria-hidden="true">{{ person.battery === null ? '–' : person.battery + '%' }}</span>
                    </span>
                  </span>
                </button>
              </div>
              <div v-if="activePair && !sharing && !myPosition && !updatingSharing && !pendingStop"
                ref="sharingNotice" class="location-permission location-sharing-notice">
                <span class="location-permission-icon">
                  <ion-icon :icon="shieldCheckmarkOutline" aria-hidden="true" />
                </span>
                <div class="location-permission-copy">
                  <strong>Udostępnianie wyłączone</strong>
                  <p>Druga osoba zobaczy Twoją pozycję, gdy włączysz udostępnianie{{ native ? ' w ustawieniach' : ' w aplikacji mobilnej' }}.</p>
                  <button type="button" class="dn-button-secondary" @click="openLocationSettingsTab()">
                    Otwórz ustawienia
                    <ion-icon :icon="ioniconsChevronForwardOutline" aria-hidden="true" />
                  </button>
                </div>
              </div>
              <button v-if="partnerMarker" type="button" class="dn-button-secondary location-route" @click="navigateToPartner">
                <ion-icon :icon="ioniconsNavigateOutline" aria-hidden="true" />
                {{ native ? 'Nawiguj do ostatniej pozycji' : 'Otwórz pozycję w OpenStreetMap' }}
              </button>
            </section>
            <h4 v-if="locationTab === 'settings'" class="location-settings-title">Bieżąca pozycja</h4>
            <div v-show="locationTab === 'settings'" class="location-privacy">
              <div class="location-permission">
                <span class="location-permission-icon">
                  <ion-icon :icon="native && isLocationAttentionNeeded ? ioniconsAlertCircleOutline : shieldCheckmarkOutline" aria-hidden="true" />
                </span>
                <div class="location-permission-copy">
                  <template v-if="native">
                    <strong>{{ locationModeInfo.title }}</strong>
                    <p>{{ locationModeInfo.sub }}</p>
                    <p v-if="sharing && backgroundLocationAvailable">Odczyt pozycji może też zawierać poziom baterii.</p>
                    <p v-if="deadlineLabel">Udostępnianie do {{ deadlineLabel }}</p>
                  </template>
                  <template v-else>
                    <strong>{{ sharing ? locationStatusLabel : 'Zarządzaj w aplikacji' }}</strong>
                    <p :id="webPrivacyId">Udostępnianiem własnej pozycji możesz zarządzać w aplikacji DuoNest na telefonie.</p>
                  </template>
                </div>
              </div>
              <p v-if="native && sharingError" class="location-error" role="status">{{ sharingError }}</p>
              <button v-if="native && canRetryFirstFix" type="button" class="dn-button-secondary" :disabled="stopping || updatingSharing" @click="retryFirstFix">
                Ponów odczyt mojej pozycji
              </button>
              <button v-if="sharing || myPosition || pendingStop || sharingError.startsWith('Telefon przestał')" type="button" class="dn-button-secondary"
                :disabled="!native || stopping || updatingSharing" :aria-describedby="!native ? webPrivacyId : undefined" @click="stop">
                {{ stopping ? 'Zatrzymuję…' : (sharing || myPosition) ? 'Zatrzymaj udostępnianie' : 'Usuń ostatni odczyt' }}
              </button>
              <button v-else-if="canStartLocation || isMobileUiPreview" type="button" class="dn-button-primary" :disabled="!canStartLocation || updatingSharing"
                @click="startSharing">
                {{ updatingSharing ? 'Włączam…' : 'Włącz udostępnianie' }}
              </button>
              <button v-if="canStartLocation || isMobileUiPreview" type="button" class="dn-button-secondary" :disabled="!canStartLocation" @click="openSystemLocationSettings">
                <ion-icon :icon="ioniconsSettingsOutline" aria-hidden="true" />
                {{ native ? locationSettingsButtonLabel : 'Ustawienia lokalizacji w telefonie' }}
              </button>
              <p v-if="settingsError" class="location-error" role="status">{{ settingsError }}</p>
            </div>
            <h4 v-if="locationTab === 'settings' && historyAvailable" :id="historySettingsId" ref="historySettingsTitle"
              class="location-settings-title" tabindex="-1">Historia podróży</h4>
            <LazyDuoLocationHistory v-if="historyAvailable && (visitedTabs.has('history') || visitedTabs.has('settings')) && !closing"
              v-show="showingHistoryPanel" embedded :scope="historyScope" :title-id="locationTab === 'settings' ? historySettingsId : detailsTitleId"
              :settings-tab="locationTab === 'settings'" :visible="expanded && showingHistoryPanel"
              :read-only="!native" :person="ownIdentity" @open-settings="openLocationSettingsTab(true)"
              :partner="activePair ? partnerIdentity : undefined" @expand="setSheetStop('full')" @close="closeMap"
              @trip-visible="showTripMap" />
            <DuoLocationPlaces v-if="activePair && visitedTabs.has('places') && !closing"
              v-show="locationTab === 'places'" :visible="expanded && locationTab === 'places'"
              :uid="activePair.uid" :available="placesAvailable" @expand="setSheetStop('full')" />
          </div>
        </div>
        <nav ref="sheetMenu" class="location-menu" aria-label="Widok lokalizacji">
          <button v-for="tab in visibleTabs" :key="tab.id" type="button"
            :aria-current="locationTab === tab.id ? 'true' : undefined"
            :aria-label="tab.id === 'history' ? 'Historia podróży' : tab.label"
            :aria-controls="detailsBodyId" @click="selectLocationTab(tab.id)">
            <ion-icon :icon="tab.icon" aria-hidden="true" />
            <span>{{ tab.label }}</span>
          </button>
        </nav>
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
  width: calc(100% - 16px);
  height: clamp(140px, 24vw, 190px);
  margin: 8px 8px 0;
  border-radius: 21px;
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
.location-card-copy > span, .location-details small { color: var(--dn-muted); font-size: .81rem; line-height: 1.45; }
.location-open-distance { flex: none; font-size: .875rem; white-space: nowrap; }
.location-open > ion-icon:last-child { flex: none; color: var(--dn-muted); }
.location-map-modal { --location-controls-safe-top: max(env(safe-area-inset-top), var(--ion-safe-area-top, 0px), var(--location-native-top, 0px)); --width: 100%; --height: 100%; --max-width: none; --max-height: none; --border-radius: 0; --background: var(--dn-cream); --box-shadow: none; }
.location-map-modal--ios { --location-native-top: 54px; --backdrop-opacity: 0; }
.location-map-modal--android { --location-native-top: 26px; --backdrop-opacity: 0; }
.location-map-screen { position: relative; width: 100%; height: 100%; overflow: hidden; isolation: isolate; background: var(--dn-cream); }
.location-map-screen::after { content: ''; position: absolute; inset: 0; z-index: 700; background: var(--dn-bg); opacity: 0; pointer-events: none; transition: opacity 300ms ease-in-out; }
.location-map-screen:is(.is-opening, .is-covering)::after { opacity: 1; pointer-events: auto; }
.location-map-screen.is-opening::after { transition: none; }
.location-map-modal--ios .location-map-screen:not(.is-covering) .location-header { z-index: 710; }
.location-map-screen > .location-map-full { position: absolute; inset: 0; height: 100%; --duo-map-controls-offset: 62px; }
.has-full-sheet .location-map-full :deep(.leaflet-top.leaflet-right) {
  top: calc(var(--location-controls-safe-top) + var(--duo-map-controls-offset));
  right: 54px;
}
.has-full-sheet .location-map-full :deep(.leaflet-control-zoom) { display: flex; }
.has-full-sheet .location-map-full :deep(.leaflet-control-zoom a) { border-bottom: 0; }
.has-full-sheet .location-map-full :deep(.leaflet-control-zoom a + a) { border-inline-start: 1px solid var(--dn-line); }
.location-map-full :deep(.leaflet-bottom.leaflet-right) { left: 0; right: auto; }
@media (min-width: 760px) {
  .location-map-full :deep(.leaflet-bottom.leaflet-right) { left: auto; right: 0; }
}
.location-header {
  position: absolute;
  inset: calc(var(--location-controls-safe-top) + 10px) 14px auto;
  z-index: 600;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  pointer-events: none;
}
.location-header h2 {
  margin: 0;
  padding: 10px 15px;
  border: 1px solid var(--dn-line);
  border-radius: 999px;
  background: var(--dn-bg);
  color: var(--dn-ink);
  box-shadow: 0 4px 16px #241b2020;
  font: 600 1.25rem/1.15 var(--dn-serif);
}
.location-close {
  --dn-button-surface: var(--dn-bg);
  display: grid;
  flex: 0 0 44px;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 1px solid var(--dn-line);
  border-radius: 50%;
  background: var(--dn-bg);
  color: var(--dn-ink);
  font-size: 1.3rem;
  pointer-events: auto;
}
.location-close:hover { --dn-button-surface: var(--dn-soft); background: var(--dn-soft); }
.location-header .location-close { box-shadow: 0 4px 16px #241b2020; }
.location-sheet {
  --location-glass-fill: 58%;
  --location-glass-muted: color-mix(in srgb, var(--dn-muted) 68%, var(--dn-ink));
  --location-glass-rim: color-mix(in srgb, var(--dn-bg) 82%, transparent);
  --location-glass-edge: color-mix(in srgb, var(--dn-line) 64%, transparent);
  --location-glass-control: color-mix(in srgb, var(--dn-bg) 58%, transparent);
  position: absolute;
  bottom: max(10px, env(safe-area-inset-bottom), var(--ion-safe-area-bottom, 0px));
  inset-inline: 0;
  margin-inline: auto;
  width: min(520px, calc(100% - max(24px, 2 * env(safe-area-inset-left), 2 * env(safe-area-inset-right))));
  display: flex;
  flex-direction: column;
  z-index: 610;
  border: 1px solid var(--location-glass-edge);
  border-radius: 28px;
  background:
    linear-gradient(155deg, rgb(255 255 255 / .45), transparent 56%, rgb(255 255 255 / .10)),
    color-mix(in srgb, var(--dn-bg) var(--location-glass-fill), transparent);
  -webkit-backdrop-filter: blur(20px) saturate(1.6);
  backdrop-filter: blur(20px) saturate(1.6);
  color: var(--dn-ink);
  box-shadow: inset 0 1px 0 var(--location-glass-rim), 0 8px 26px rgb(var(--dn-ink-rgb) / .17);
  overflow: clip;
  transition: height 260ms cubic-bezier(.22, 1, .36, 1);
}
html.dn-native-location-map-full .location-map-modal--ios .location-sheet {
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}
html.dn-native-location-map-full .location-map-modal--android .location-sheet {
  --location-glass-fill: 76%;
}
.location-sheet.dragging, .is-opening .location-sheet { transition: none; }
.sheet-handle {
  display: grid;
  justify-items: center;
  align-items: start;
  width: 100%;
  flex: 0 0 44px;
  padding: 10px 0 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  cursor: grab;
  touch-action: none;
  user-select: none;
}
.dragging .sheet-handle { cursor: grabbing; }
.sheet-handle > span { width: 38px; height: 4px; border-radius: 999px; background: var(--dn-muted); }
.location-sheet button:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: -3px; }
.location-sheet-body {
  flex: 1;
  min-height: 0;
  overflow: clip;
  overscroll-behavior: contain;
  scroll-padding-block: 12px;
  touch-action: none;
}
.location-sheet.is-full .location-sheet-body { overflow: auto; touch-action: pan-y; }
.location-sheet-overview, .location-details {
  padding: 0 16px 14px;
}
.location-sheet-overview { display: grid; gap: 8px; }
.location-panel-title { flex: 1; min-width: 0; margin: 0; overflow-wrap: anywhere; font: 700 1.5rem/1.15 var(--dn-serif); }
.location-menu {
  display: flex;
  flex: none;
  gap: 2px;
  padding: 4px;
  margin: 0 8px 8px;
  border: 1px solid var(--location-glass-edge);
  border-radius: 26px;
  background:
    linear-gradient(180deg, rgb(255 255 255 / .46), transparent 65%),
    color-mix(in srgb, var(--dn-canvas) 44%, transparent);
  box-shadow: inset 0 1px 0 var(--location-glass-rim), 0 3px 12px rgb(var(--dn-ink-rgb) / .08);
}
.location-menu > button {
  display: grid;
  flex: 1;
  min-width: 0;
  min-height: 52px;
  align-content: center;
  justify-items: center;
  gap: 4px;
  padding: 4px 2px;
  border: 0;
  border-radius: 22px;
  background: transparent;
  color: var(--location-glass-muted);
  font: 600 .6875rem/1.15 var(--dn-sans, system-ui);
  cursor: pointer;
  overflow-wrap: anywhere;
}
.location-menu > button[aria-current] {
  background: color-mix(in srgb, var(--dn-cream) 68%, transparent);
  box-shadow: inset 0 1px 0 var(--location-glass-rim), inset 0 0 0 1px var(--location-glass-edge);
  color: var(--dn-ink);
}
.location-menu ion-icon { font-size: 1.25rem; }
.location-details-heading { display: flex; align-items: center; gap: 8px; min-height: 44px; }
.location-profile-avatar {
  position: relative;
  display: grid;
  flex: 0 0 44px;
  place-items: center;
  height: 44px;
  overflow: hidden;
  border-radius: 50%;
  background: color-mix(in srgb, var(--location-profile-color, var(--dn-ink)) 52%, #100e0b);
  color: white;
  font-weight: 700;
}
.location-profile-avatar img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.location-refresh {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
  min-height: 44px;
  padding: 6px 11px;
  border: 1px solid var(--location-glass-edge);
  border-radius: 999px;
  background: var(--dn-cream);
  color: var(--dn-cream-ink);
  font: 700 .8125rem/1.2 var(--dn-sans, system-ui);
}
.location-refresh ion-icon { font-size: 1rem; }
.location-refresh:hover:not(:disabled) { background: var(--dn-soft); }
.location-refresh:disabled { background: var(--location-glass-control); color: var(--location-glass-muted); }
.location-sheet.collapsed:not(.dragging) .location-details { visibility: hidden; }
.location-positions {
  display: grid;
  gap: 12px;
}
.location-people { display: grid; overflow: hidden; border: 1px solid var(--location-glass-edge); border-radius: 18px; background: var(--location-glass-control); }
.location-person { display: flex; align-items: center; gap: 11px; width: 100%; min-height: 72px; border: 0; padding: 12px; background: transparent; color: var(--dn-ink); font: inherit; text-align: left; cursor: pointer; }
.location-person + .location-person { border-top: 1px solid var(--location-glass-edge); }
.location-person:hover:not(:disabled) { background: var(--dn-canvas); }
.location-person:disabled { cursor: default; }
.location-person-copy { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.location-person-accessories { display: flex; flex: none; align-items: center; gap: 7px; color: var(--location-glass-muted); }
.location-battery {
  --location-battery-fill: var(--dn-glyph-mint);
  display: inline-flex;
  min-width: 60px;
  min-height: 28px;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 3px 7px;
  border: 1px solid var(--location-glass-edge);
  border-radius: 999px;
  background: var(--location-glass-control);
  color: var(--dn-ink);
  font: 750 .75rem/1.1 var(--dn-sans, system-ui);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.location-battery-icon { position: relative; display: grid; font-size: 1rem; }
.location-battery-icon::after {
  content: '';
  position: absolute;
  inset: 36% 23% 36% 14%;
  border-radius: 1px;
  background: linear-gradient(to right, var(--location-battery-fill) var(--battery-level), transparent var(--battery-level));
}
.location-battery[data-battery-tone="medium"] { --location-battery-fill: var(--dn-glyph-honey); }
.location-battery[data-battery-tone="low"] { --location-battery-fill: var(--dn-danger); }
.location-person-note { display: grid; gap: 3px; margin-top: 2px; color: var(--location-glass-muted); font-size: .8125rem; }
.location-person-note small { color: inherit; font-size: .75rem; line-height: 1.4; font-variant-numeric: tabular-nums; }
.location-person-copy strong { font-size: 1rem; font-weight: 800; }
.location-person:active:not(:disabled) { background: var(--dn-cream); }
@media (max-width: 365px) {
  .location-person { gap: 8px; padding: 10px 8px; }
  .location-person-accessories { flex-direction: column; }
}
.location-route { width: 100%; }
.location-privacy {
  display: grid;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--location-glass-edge);
  border-radius: 18px;
  background: var(--location-glass-control);
}
.location-settings-title { margin: 0 0 10px; font-size: 1.0625rem; font-weight: 800; }
.location-privacy + .location-settings-title { margin-top: 20px; }
.location-privacy .location-permission { border: 0; padding: 0; background: transparent; }
.location-privacy > button { max-width: 100%; min-height: 44px; padding: 6px 12px; border-radius: 14px; font-size: .85rem; }
.location-privacy .dn-button-primary { background: var(--dn-ink); color: var(--dn-bg); }
.location-privacy .dn-button-secondary, .location-route { background: var(--location-glass-control); border: 1px solid var(--location-glass-edge); }
.location-privacy .dn-button-secondary:hover:not(:disabled), .location-route:hover { background: var(--dn-soft); }
.location-privacy > button:disabled { background: var(--dn-canvas); color: var(--location-glass-muted); opacity: 1; cursor: default; }
.location-permission {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  padding: 12px;
  border: 1px solid var(--location-glass-edge);
  border-radius: 18px;
  background: var(--location-glass-control);
}
.location-permission-icon { display: grid; flex: 0 0 36px; height: 36px; place-items: center; border-radius: 50%; color: var(--dn-ink); background: var(--dn-cream); font-size: 1.125rem; }
.location-permission-copy { min-width: 0; display: grid; gap: 4px; }
.location-permission-copy strong { font-size: .9375rem; color: var(--dn-ink); line-height: 1.3; }
.location-permission-copy p { margin: 0; font-size: .8125rem; line-height: 1.45; color: var(--location-glass-muted); }
.location-sharing-notice .dn-button-secondary {
  justify-self: start;
  min-height: 44px;
  margin-top: 3px;
  padding: 4px 11px;
  border: 1px solid var(--location-glass-edge);
  background: var(--dn-cream);
  color: var(--dn-ink);
  font-size: .8125rem;
}
.location-sharing-notice .dn-button-secondary:hover { background: var(--dn-canvas); }
.location-error { color: var(--dn-danger); font-size: .83rem; margin: 0; }
.location-request-status { color: var(--location-glass-muted); font-size: .8125rem; margin: 0; }
@media (prefers-reduced-motion: reduce) {
  .location-sheet, .location-map-screen::after { transition: none; }
}
@media (prefers-reduced-transparency: reduce) {
  .location-sheet { --location-glass-control: var(--dn-bg); background: var(--dn-bg); -webkit-backdrop-filter: none; backdrop-filter: none; }
  .location-menu { background: var(--dn-canvas); }
  .location-menu > button[aria-current] { background: var(--dn-cream); }
}
</style>
