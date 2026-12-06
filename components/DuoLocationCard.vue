<script setup lang="ts">
import { useDuoAvatars } from '~/composables/useDuoAvatars'
import { Capacitor } from '@capacitor/core'
import { createAnimation } from '@ionic/vue'
import { nativeLocation, useDuoLocation, type DuoPosition } from '~/composables/useDuoLocation'
import { isNativeHistory, locationHistoryApi, type LocationHistoryStatus } from '~/composables/useDuoLocationHistory'
import { locationRecoveryStatus, useDuoLocationSharing } from '~/composables/useDuoLocationSharing'
import { bookmarkOutline, chevronDownOutline, chevronUpOutline, locateOutline, refreshOutline, shieldCheckmarkOutline, timeOutline } from 'ionicons/icons'
import { appleMaps } from '~/utils/duoAppleMaps'
import type { DuoMapPin } from '~/utils/duoMapPin'

const { ownAvatarImage, partnerAvatarImage } = useDuoAvatars()

const { authUser, partnership, currentUser, partnerUser, currentUserAccentColor, partnerUserAccentColor } = useDuoState()
const props = defineProps<{ partnerName: string; openFromWidget?: boolean; standalone?: boolean }>()
const emit = defineEmits<{ mapClosed: [] }>()
const {
  mapVisible, nextMapRequestAt, mapRequestBusy, mapRequestPending, refreshAttempt, pendingStop, canStartLocation, myPosition, theirPosition, distance, sharing, sharingError, updatingSharing, clock, awaitingFirstFix, deadlineLabel,
  activePair, isLocationStatusOn, isLocationAttentionNeeded, locationStatusLabel, locationModeInfo, locationSettingsButtonLabel,
  refreshLocationStatus, openLocationSettings, startSharing, stopSharing, partnerLocationRequestMessage,
  partnerLocationReadFailed, canRetryFirstFix, retryFirstFix, isLocationNativeApp
} = useDuoLocation()
const isOpen = ref(false)
const closing = ref(false)
const mapReady = ref(false)
const historyAvailable = ref(false)
const historyOpen = ref(false)
const locationPanel = ref<'privacy' | 'places' | 'recovery' | null>(null)
const route = useRouter().currentRoute
const encrypted = useDuoLocationSharing({
  pair: () => activePair.value ? { pid: activePair.value.pid, uid: activePair.value.uid } : null,
  foreground: () => (isOpen.value && !closing.value) ||
    (!props.standalone && route.value.path.replace(/\/$/, '') === '/tabs/nest'),
  mapOpen: () => isOpen.value && !closing.value
})
const locationModeResolved = computed(() => Boolean(encrypted.status.value))
const secureMode = computed(() => encrypted.status.value?.e2eeOnly === true)
const secureSharingAvailable = computed(() => encrypted.status.value?.available === true)
const showSharingBenefits = computed(() => secureMode.value && secureSharingAvailable.value && nativeToolsAvailable &&
  !encrypted.status.value?.outgoing?.accepted && !encrypted.status.value?.incoming?.accepted)
const privateMap = computed(() => secureMode.value || !locationModeResolved.value)
const nativeToolsAvailable = isNativeHistory()
const placesAvailable = computed(() => !!activePair.value && nativeToolsAvailable)
const secureCanRequest = computed(() => nativeToolsAvailable && secureSharingAvailable.value &&
  !!encrypted.status.value?.incoming?.accepted && !!encrypted.status.value.incoming.shareFix)
const secureRequestPending = computed(() => Boolean(encrypted.status.value?.requestedFixAt))
const secureRequestForMe = computed(() => Boolean(encrypted.status.value?.fixRequestedAt))
const secureSending = ref(false)
const recoveryChecked = ref('')
watch([isOpen, mapReady, () => encrypted.status.value?.outgoing?.keyId, () => encrypted.status.value?.outgoing?.accepted, locationPanel],
  async ([open, ready, keyId, accepted]) => {
    const pair = activePair.value
    if (!open || !ready || !keyId || !accepted || !pair || !nativeToolsAvailable || historyOpen.value || locationPanel.value) return
    const check = `${pair.uid}:${pair.pid}:${keyId}`
    if (recoveryChecked.value === check) return
    recoveryChecked.value = check
    try {
      const state = await locationRecoveryStatus(pair)
      if (state.canConfigure && !state.configured && isOpen.value && mapReady.value && !historyOpen.value &&
          !locationPanel.value && activePair.value?.pid === pair.pid && activePair.value?.uid === pair.uid) showPanel('recovery')
    } catch { recoveryChecked.value = '' }
  })
const ownDisplayed = computed(() => secureMode.value ? encrypted.ownFix.value : locationModeResolved.value ? myPosition.value : null)
const partnerDisplayed = computed(() => secureMode.value ? encrypted.partnerFix.value : locationModeResolved.value ? theirPosition.value : null)
const historyScope = computed(() => `${authUser.value?.id ?? ''}|${currentUser.value.id}|${partnership.value?.id ?? ''}`)
const sheet = ref<HTMLElement>()
const sheetHandle = ref<HTMLButtonElement>()
const expanded = ref(false)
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
const detailsBodyId = useId()
const cooldownId = useId()
const cooldownMessage = computed(() => {
  if (secureMode.value) return ''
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
  const panel = sheet.value
  detailsTop.value = panel?.getBoundingClientRect().top
  const overview = panel?.querySelector<HTMLElement>('.location-sheet-overview')
  if (panel && overview) {
    const height = overview.offsetTop + overview.offsetHeight + parseFloat(getComputedStyle(panel).paddingBottom)
    panel.style.setProperty('--location-sheet-peek', `${height}px`)
  }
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
  const heading = el.querySelector<HTMLElement>('.location-sheet-overview')
  if (!heading) return
  const floor = heading.offsetTop + heading.offsetHeight + parseFloat(getComputedStyle(el).paddingBottom)
  const offset = new DOMMatrixReadOnly(getComputedStyle(el).transform).m42
  suppressTap = false
  drag = { id: event.pointerId, y: event.clientY, offset, limit: Math.max(0, el.offsetHeight - floor), moved: false }
}

function moveDrag(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.id) return
  const dy = event.clientY - drag.y
  if (!drag.moved && Math.abs(dy) < 5) return
  drag.moved = true
  sheetHandle.value?.setPointerCapture(event.pointerId)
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
watch(historyScope, () => {
  historyAvailable.value = false
  if (isOpen.value) closeMap()
}, { flush: 'sync' })
watch(privateMap, (privateView) => {
  if (!isOpen.value || closing.value || historyOpen.value || locationPanel.value) return
  mapVisible.value = !privateView
  if (!privateView) void refreshLocationStatus()
})

async function showMap(refreshHistory = true) {
  expanded.value = false
  routeError.value = ''
  settingsError.value = ''
  mapVisible.value = !privateMap.value
  if (mapVisible.value) void refreshLocationStatus()
  void encrypted.refresh()
  if (refreshHistory && isNativeHistory()) {
    historyAvailable.value = false
    const scope = historyScope.value
    void locationHistoryApi<LocationHistoryStatus>({ action: 'status' }).then(status => {
      if (isOpen.value && scope === historyScope.value) historyAvailable.value = status.available || status.recording || Boolean(status.hasHistory)
    }).catch(() => {})
  }
  mapReady.value = true
  await nextTick()
  if (sheet.value) {
    sheetObserver = new ResizeObserver(trackSnap)
    sheetObserver.observe(sheet.value)
    sheetObserver.observe(sheet.value.parentElement!)
    const overview = sheet.value.querySelector('.location-sheet-overview')
    if (overview) sheetObserver.observe(overview)
    trackSnap()
  }
}

function showHistory() {
  historyOpen.value = true
  mapVisible.value = false
  sheetObserver?.disconnect()
}

function closeHistory() {
  historyOpen.value = false
  if (closing.value) return
  if (!authUser.value || !partnership.value) return closeMap()
  void showMap(false)
}

function showPanel(panel: 'privacy' | 'places' | 'recovery') {
  locationPanel.value = panel
  mapVisible.value = false
  sheetObserver?.disconnect()
}

function closePanel() {
  locationPanel.value = null
  if (closing.value) return
  if (!activePair.value) return closeMap()
  void showMap(false)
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
  historyOpen.value = false
  locationPanel.value = null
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
  historyOpen.value = false
  locationPanel.value = null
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
  const measured = secureMode.value ? secureDistance() : distance.value
  if (measured === null) return ''
  return measured < 1000 ? `${Math.round(measured)} m` : `${formatter.format(measured / 1000)} km`
})

type DisplayPosition = Pick<DuoPosition, 'latitude' | 'longitude' | 'accuracy' | 'captured_at' | 'address'>

function secureDistance() {
  const mine = ownDisplayed.value
  const other = partnerDisplayed.value
  const now = Date.now()
  if (!mine || !other || now - Math.min(mine.captured_at, other.captured_at) >= 15 * 60_000) return null
  const rad = Math.PI / 180
  const deltaLat = (other.latitude - mine.latitude) * rad
  const deltaLng = (other.longitude - mine.longitude) * rad
  const hav = Math.sin(deltaLat / 2) ** 2 + Math.cos(mine.latitude * rad) * Math.cos(other.latitude * rad) * Math.sin(deltaLng / 2) ** 2
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(hav)))
}

function address(point: DisplayPosition) {
  const a = point.address
  return [[a?.street, a?.number].filter(Boolean).join(' '), a?.city, a?.country].filter(Boolean)
}

function age(point: DisplayPosition) {
  const updatedAt = secureMode.value ? encrypted.ageClock.value : clock.value
  const minutes = Math.max(0, Math.floor((Math.max(updatedAt, Date.now()) - point.captured_at) / 60_000))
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
])
function mapPin(position: DisplayPosition | null | undefined, identity: Omit<DuoMapPin, 'latitude' | 'longitude'>) {
  return position ? { latitude: position.latitude, longitude: position.longitude, accuracy: position.accuracy, ...identity } : null
}

const ownMarker = computed(() => mapPin(ownDisplayed.value, ownIdentity.value))
const partnerMarker = computed(() => mapPin(partnerDisplayed.value, partnerIdentity.value))
const partnerStatus = computed(() => {
  if (!locationModeResolved.value) return encrypted.statusError.value ? 'Chwilowo brak dostępu' : 'Sprawdzam dostęp…'
  if (secureMode.value && !nativeToolsAvailable) return 'Otwórz DuoNest na telefonie'
  if (partnerDisplayed.value) return age(partnerDisplayed.value)
  if (secureRequestPending.value) return 'Oczekiwanie na odczyt'
  if (secureMode.value && encrypted.statusError.value) return 'Odczyt chwilowo niedostępny'
  if (secureMode.value && !encrypted.status.value?.available) return 'Udostępnianie niedostępne'
  if (secureMode.value && !encrypted.status.value?.incoming?.accepted) {
    return encrypted.status.value?.incoming ? 'Klucz czeka na potwierdzenie' : 'Brak zgody na udostępnianie'
  }
  if (secureMode.value && !encrypted.status.value?.incoming?.shareFix) return 'Udostępniana jest tylko historia'
  if (!secureMode.value && partnerLocationReadFailed.value) return 'Odczyt niedostępny'
  return 'Brak pozycji'
})
const requestLabel = computed(() => secureMode.value ? 'Poproś o odczyt' : 'Odśwież pozycję')
const requestDisabled = computed(() => !locationModeResolved.value || (secureMode.value
  ? !secureCanRequest.value || secureSending.value || secureRequestPending.value
  : mapRequestBusy.value || mapRequestPending.value || !!cooldownMessage.value))

async function refreshPosition() {
  if (requestDisabled.value) return
  if (secureMode.value) {
    secureSending.value = true
    routeError.value = ''
    try {
      await encrypted.requestFix()
    } catch {
      routeError.value = 'Nie udało się wysłać prośby o odczyt.'
    } finally { secureSending.value = false }
    return
  }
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
  if (!destination || secureMode.value) return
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
    <DuoLocationMap v-if="partnerDisplayed" :key="secureMode ? 'secure-preview' : 'legacy-preview'" class="location-window"
      :mine="null" :partner="partnerMarker" :private-view="secureMode" preview @open="isOpen = true" />
    <button type="button" class="location-open" @click="isOpen = true">
      <DuoNestIcon name="location" tile class="location-pin" />
      <span class="location-card-copy">
        <strong>Lokalizacja</strong>
        <span>{{ partnerDisplayed ? address(partnerDisplayed).join(', ') || age(partnerDisplayed) : 'Pozycje, historia i prywatność' }}</span>
      </span>
      <strong v-if="distanceLabel" class="location-open-distance">{{ distanceLabel }}</strong>
      <ion-icon :icon="ioniconsChevronForwardOutline" aria-hidden="true" />
    </button>
  </section>

  <ion-modal :is-open="isOpen" mode="ios" class="location-map-modal"
    :class="{ 'location-map-modal--ios': native && platform === 'ios', 'location-map-modal--android': native && platform === 'android' }"
    :aria-labelledby="titleId" :can-dismiss="coverBeforeDismiss ? canDismissMap : true"
    :leave-animation="coverBeforeDismiss ? leaveMapAnimation : undefined" data-no-swipe
    @didPresent="showMap()" @willDismiss="beginMapDismiss" @didDismiss="finishMapDismiss">
    <div class="location-map-screen" :class="{ 'is-covering': coveringMap }">
      <LazyDuoLocationHistory v-if="historyOpen && !closing" :scope="historyScope" :title-id="titleId" :person="ownIdentity" @close="closeHistory" />
      <div v-else-if="locationPanel && !closing" class="location-settings-screen">
        <header class="location-settings-header">
          <button type="button" class="location-close" aria-label="Wróć do mapy" @click="closePanel">
            <ion-icon :icon="ioniconsChevronBackOutline" aria-hidden="true" />
          </button>
          <h2 :id="titleId">{{ locationPanel === 'places' ? 'Moje miejsca' : locationPanel === 'recovery' ? 'Odzyskiwanie historii' : secureMode ? 'Szyfrowanie i zgody' : 'Prywatność lokalizacji' }}</h2>
        </header>
        <div class="location-settings-body">
          <DuoLocationPlaces v-if="locationPanel === 'places' && activePair" :uid="activePair.uid" />
          <DuoLocationRecovery v-else-if="locationPanel === 'recovery' && activePair" :key="activePair.uid + ':' + activePair.pid" :uid="activePair.uid" :pid="activePair.pid" @changed="encrypted.refresh" />
          <DuoLocationSharingPanel v-else-if="secureMode && activePair && nativeToolsAvailable" :pid="activePair.pid" :uid="activePair.uid" :partner-name="partnerIdentity.name"
            @changed="encrypted.refresh" @recovery="showPanel('recovery')" />
          <p v-else-if="secureMode" class="location-note">Otwórz DuoNest na telefonie, aby zarządzać kluczami i zgodami.</p>
          <template v-else-if="locationModeResolved">
            <div class="location-permission">
              <ion-icon :icon="isLocationAttentionNeeded ? ioniconsAlertCircleOutline : shieldCheckmarkOutline" aria-hidden="true" />
              <div class="location-permission-copy">
                <strong>{{ locationModeInfo.title }}</strong>
                <p>{{ locationModeInfo.sub }}</p>
                <p v-if="deadlineLabel">Udostępnianie do {{ deadlineLabel }}</p>
              </div>
            </div>
            <p v-if="sharingError" class="location-error" role="status">{{ sharingError }}</p>
            <button v-if="canRetryFirstFix" type="button" class="dn-button-secondary" :disabled="stopping || updatingSharing" @click="retryFirstFix">
              Ponów odczyt mojej pozycji
            </button>
            <button v-if="sharing || myPosition || pendingStop || sharingError.startsWith('Telefon przestał')" type="button" class="dn-button-primary"
              :disabled="stopping || updatingSharing" @click="stop">
              {{ stopping ? 'Zatrzymuję…' : (sharing || myPosition) ? 'Zatrzymaj udostępnianie' : 'Usuń ostatni odczyt' }}
            </button>
            <button v-else-if="canStartLocation" type="button" class="dn-button-primary" :disabled="updatingSharing" @click="startSharing">
              {{ updatingSharing ? 'Włączam…' : isLocationNativeApp ? 'Włącz udostępnianie' : 'Udostępnij na godzinę' }}
            </button>
          </template>
          <p v-else class="location-note" role="status">Sprawdź połączenie, aby wczytać zgody i ustawienia udostępniania.</p>
          <button v-if="native && locationPanel === 'privacy'" type="button" class="location-system-settings dn-button-secondary" @click="openSystemLocationSettings">
            <ion-icon :icon="ioniconsSettingsOutline" aria-hidden="true" />
            {{ locationSettingsButtonLabel }}
          </button>
          <p v-if="settingsError" class="location-error" role="status">{{ settingsError }}</p>
        </div>
      </div>
      <template v-else-if="!historyOpen && !locationPanel">
        <DuoLocationMap v-if="mapReady" :key="privateMap ? 'local-map' : 'legacy-map'" class="location-map-full" :mine="ownMarker" :partner="partnerMarker"
          :private-view="privateMap" :details-top="detailsTop" :sheet="sheet" :controls="mapControls" :interactive="!closing" :focus-request="focusRequest" />
        <header ref="mapControls" class="location-header">
          <h2 :id="titleId">Lokalizacja</h2>
          <button type="button" class="location-close" aria-label="Zamknij mapę" @click="closeMap">
            <ion-icon :icon="ioniconsCloseOutline" aria-hidden="true" />
          </button>
        </header>
        <section v-if="mapReady" ref="sheet" class="location-sheet dn-local-button-colors" :class="{ collapsed: !expanded, dragging: dragOffset !== undefined }"
          :style="dragOffset === undefined ? undefined : { transform: 'translateY(' + dragOffset + 'px)' }" :aria-labelledby="detailsTitleId">
          <button ref="sheetHandle" class="sheet-handle dn-button-preview" type="button" :aria-expanded="expanded" :aria-controls="detailsBodyId"
            :aria-label="expanded ? 'Zwiń szczegóły lokalizacji' : 'Rozwiń szczegóły lokalizacji'" @click.capture="guardClick" @click="toggleSheet"
            @pointerdown="startDrag" @pointermove="moveDrag" @pointerup="endDrag" @pointercancel="endDrag" @lostpointercapture="endDrag">
            <ion-icon :icon="expanded ? chevronDownOutline : chevronUpOutline" aria-hidden="true" />
          </button>
          <div class="location-sheet-overview">
            <div class="location-details-heading">
              <span class="location-profile-avatar" :style="{ '--location-profile-color': partnerIdentity.color }" aria-hidden="true">
                {{ partnerIdentity.name.slice(0, 1).toLocaleUpperCase('pl-PL') }}
                <img v-if="partnerIdentity.avatar" :src="partnerIdentity.avatar" alt="" />
              </span>
              <div class="location-heading-title">
                <h3 :id="detailsTitleId">{{ partnerIdentity.name }}</h3>
                <p aria-live="polite">{{ partnerStatus }}</p>
              </div>
              <strong v-if="distanceLabel" class="location-distance" aria-label="Odległość między ostatnimi odczytami">{{ distanceLabel }}</strong>
              <button v-else-if="partnerMarker" type="button" class="location-locate" :aria-label="'Wycentruj mapę na pozycji ' + partnerIdentity.name" @click="focusPerson('partner')">
                <ion-icon :icon="locateOutline" aria-hidden="true" />
              </button>
            </div>
            <button v-if="secureRequestForMe" type="button" class="location-request-alert" @click="showPanel('privacy')">
              <span>Prośba o Twoją pozycję</span>
              <strong>Odpowiedz</strong>
            </button>
            <section v-if="showSharingBenefits" class="location-benefits" aria-labelledby="location-benefits-title">
              <ion-icon :icon="shieldCheckmarkOutline" aria-hidden="true" />
              <div>
                <h4 id="location-benefits-title">Lokalizacja szyfrowana end-to-end</h4>
                <p>Możesz udostępniać pojedyncze odczyty i trasy. Osobna zgoda pozwoli Ci zapisywać własne podróże z postojami, odtwarzaniem oraz podsumowaniami.</p>
                <p>Zapisuj ulubione miejsca i przygotuj kod na wypadek utraty telefonu.</p>
                <button type="button" class="dn-button-secondary" @click="showPanel('privacy')">Zobacz zakres zgód</button>
              </div>
            </section>
            <p v-if="routeError" class="location-error" role="status">{{ routeError }}</p>
            <p v-else-if="secureRequestPending && partnerDisplayed" class="location-request-status" role="status">Czekamy na potwierdzenie nowego odczytu.</p>
            <p v-else-if="cooldownMessage" :id="cooldownId" class="location-request-status" role="status">{{ cooldownMessage }}</p>
            <p v-else-if="!secureMode && partnerLocationRequestMessage" class="location-request-status" role="status">{{ partnerLocationRequestMessage }}</p>
            <div class="location-shortcuts" :class="{ 'has-history': historyAvailable, 'has-places': placesAvailable }" role="group" aria-label="Narzędzia lokalizacji">
              <button v-if="encrypted.statusError.value && !locationModeResolved" type="button" class="location-shortcut" @click="encrypted.refresh">
                <ion-icon :icon="refreshOutline" aria-hidden="true" />
                <span>Sprawdź dostęp</span>
              </button>
              <button v-else type="button" class="location-shortcut" :disabled="requestDisabled" :aria-describedby="cooldownMessage ? cooldownId : undefined" @click="refreshPosition">
                <ion-icon :icon="refreshOutline" aria-hidden="true" />
                <span>{{ requestLabel }}</span>
              </button>
              <button v-if="historyAvailable" type="button" class="location-shortcut" @click="showHistory">
                <ion-icon :icon="timeOutline" aria-hidden="true" />
                <span>Historia</span>
              </button>
              <button v-if="placesAvailable" type="button" class="location-shortcut" @click="showPanel('places')">
                <ion-icon :icon="bookmarkOutline" aria-hidden="true" />
                <span>Moje miejsca</span>
              </button>
              <button type="button" class="location-shortcut" @click="showPanel('privacy')">
                <ion-icon :icon="shieldCheckmarkOutline" aria-hidden="true" />
                <span>{{ secureMode ? 'Szyfrowanie' : 'Prywatność' }}</span>
              </button>
            </div>
            <button v-if="secureMode && nativeToolsAvailable" type="button" class="location-recovery-link" @click="showPanel('recovery')">
              <ion-icon :icon="shieldCheckmarkOutline" aria-hidden="true" />
              {{ encrypted.status.value?.recoveryPending ? 'Sprawdź prośbę o odzyskanie historii' : 'Kod i odzyskiwanie historii' }}
            </button>
          </div>
          <div :id="detailsBodyId" class="location-details" :inert="!expanded" :aria-hidden="!expanded">
            <div class="location-position-title">
              <h4>Wasze pozycje</h4>
              <span class="location-status-pill" :class="{ 'is-on': secureMode ? secureSharingAvailable : isLocationStatusOn }">
                {{ secureMode ? (secureSharingAvailable ? 'Szyfrowanie E2EE' : 'Udostępnianie niedostępne') : locationStatusLabel }}
              </span>
            </div>
            <div class="location-people">
              <button v-for="person in people" :key="person.role" type="button" class="location-person"
                :disabled="!person.point" @click="focusPerson(person.role)">
                <span class="location-dot" :style="{ backgroundColor: person.identity.color }" aria-hidden="true" />
                <span>
                  <strong>{{ person.identity.name }}</strong>
                  <span v-if="person.point" class="location-person-note">
                    {{ address(person.point).join(', ') || 'Pozycja na mapie' }}
                    <small>{{ age(person.point) }} · Dokładność ok. {{ Math.ceil(person.point.accuracy) }} m</small>
                  </span>
                  <span v-else-if="person.role === 'mine' && awaitingFirstFix && !secureMode" class="location-person-note" role="status">Ustalam pozycję…</span>
                  <span v-else class="location-person-note">Brak aktualnego odczytu</span>
                </span>
                <ion-icon v-if="person.point" :icon="locateOutline" aria-hidden="true" />
              </button>
            </div>
            <button v-if="partnerMarker && !secureMode" type="button" class="dn-button-secondary location-route" @click="navigateToPartner">
              <ion-icon :icon="ioniconsNavigateOutline" aria-hidden="true" />
              Nawiguj do ostatniej pozycji
            </button>
          </div>
        </section>
      </template>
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
.location-card-copy > span, .location-details small, .location-note { color: var(--dn-muted); font-size: .81rem; line-height: 1.45; }
.location-open-distance { flex: none; font-size: .875rem; white-space: nowrap; }
.location-open > ion-icon:last-child { flex: none; color: var(--dn-muted); }
.location-map-modal { --location-controls-safe-top: max(env(safe-area-inset-top), var(--ion-safe-area-top, 0px), var(--location-native-top, 0px)); --width: 100%; --height: 100%; --max-width: none; --max-height: none; --border-radius: 0; --background: var(--dn-cream); --box-shadow: none; }
.location-map-modal--ios { --location-native-top: 54px; --backdrop-opacity: 0; }
.location-map-modal--android { --location-native-top: 26px; --backdrop-opacity: 0; }
.location-map-screen { position: relative; width: 100%; height: 100%; overflow: hidden; isolation: isolate; background: var(--dn-cream); }
.location-map-screen::after { content: ''; position: absolute; inset: 0; z-index: 700; background: var(--dn-bg); opacity: 0; pointer-events: none; transition: opacity 300ms ease-in-out; }
.location-map-screen.is-covering::after { opacity: 1; pointer-events: auto; }
.location-map-screen > .location-map-full { position: absolute; inset: 0; height: 100%; --duo-map-controls-offset: 65px; }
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
.location-close, .location-locate {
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
.location-close:hover, .location-locate:hover { --dn-button-surface: var(--dn-soft); background: var(--dn-soft); }
.location-header .location-close { box-shadow: 0 4px 16px #241b2020; }
.location-sheet {
  position: absolute;
  bottom: 0;
  inset-inline: 0;
  margin-inline: auto;
  width: min(520px, 100%);
  z-index: 610;
  padding-bottom: env(safe-area-inset-bottom, 0px);
  border: 1px solid var(--dn-line);
  border-bottom: 0;
  border-radius: 28px 28px 0 0;
  background: var(--dn-bg);
  color: var(--dn-ink);
  box-shadow: 0 -8px 32px rgb(var(--dn-ink-rgb) / .12);
  overflow: clip;
  transform: translateY(0);
  transition: transform 220ms ease-out;
}
.location-sheet.collapsed { transform: translateY(max(0px, calc(100% - var(--location-sheet-peek, 170px)))); }
.location-sheet.dragging { transition: none; }
.sheet-handle {
  display: grid;
  place-items: center;
  width: 100%;
  min-height: 40px;
  border: 0;
  color: var(--dn-muted);
  background: transparent;
  font-size: 1.15rem;
  touch-action: none;
  user-select: none;
}
.sheet-handle:hover { color: var(--dn-ink); }
.location-sheet button:focus-visible { outline: 2px solid var(--dn-ink); outline-offset: -3px; }
.location-sheet-overview { display: grid; gap: 14px; padding: 0 18px 16px; }
.location-details-heading { display: flex; align-items: center; gap: 12px; min-height: 46px; }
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
.location-heading-title { display: grid; flex: 1; min-width: 0; gap: 3px; }
.location-heading-title h3 { margin: 0; overflow-wrap: anywhere; font: 600 1.375rem/1.18 var(--dn-serif); }
.location-heading-title p { margin: 0; color: var(--dn-muted); font-size: .8125rem; line-height: 1.4; }
.location-distance { flex: none; white-space: nowrap; font-size: 1rem; font-variant-numeric: tabular-nums; }
.location-shortcuts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.location-benefits { display: grid; grid-template-columns: 24px minmax(0, 1fr); align-items: start; gap: .75rem; padding: .875rem; border-radius: 14px; background: var(--dn-cream); color: var(--dn-cream-ink); }
.location-benefits ion-icon { font-size: 24px; }
.location-benefits h4 { margin: 0 0 .25rem; font-size: .95rem; }
.location-benefits p { margin: 0 0 .6rem; font-size: .83rem; line-height: 1.4; }
.location-benefits button { min-height: 44px; }
.location-recovery-link { display: flex; align-items: center; justify-content: center; gap: .5rem; min-height: 44px; background: transparent; border: 1px solid var(--dn-line); border-radius: 12px; color: var(--dn-ink); font-size: .84rem; font-weight: 650; }
.location-shortcuts.has-history, .location-shortcuts.has-places { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.location-shortcuts.has-history.has-places { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.location-shortcut {
  display: grid;
  place-items: center;
  align-content: center;
  gap: 4px;
  min-height: 58px;
  padding: 6px 5px;
  border: 1px solid var(--dn-line);
  border-radius: 17px;
  background: var(--dn-bg);
  color: var(--dn-ink);
  text-align: center;
  font: 700 .75rem/1.15 var(--dn-sans, system-ui);
}
.location-shortcut ion-icon { font-size: 1.12rem; }
.location-shortcut:first-child:not(:disabled) { background: var(--dn-cream); color: var(--dn-cream-ink); }
.location-shortcut:hover:not(:disabled) { background: var(--dn-soft); }
.location-shortcut:disabled { background: var(--dn-canvas); color: var(--dn-muted); cursor: default; }
.location-request-alert {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 8px 10px;
  border: 1px solid var(--dn-line);
  border-radius: 8px;
  background: var(--dn-soft);
  color: var(--dn-ink);
  text-align: left;
  font-size: .8125rem;
}
.location-details {
  display: grid;
  gap: 12px;
  max-height: min(37dvh, 300px);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 0 18px 18px;
}
.location-sheet.collapsed .location-details { visibility: hidden; }
.location-position-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding-top: 14px; border-top: 1px solid var(--dn-line); }
.location-position-title h4 { margin: 0; font-size: .875rem; font-weight: 700; }
.location-status-pill { padding: 4px 9px; border-radius: 999px; background: var(--dn-soft); color: var(--dn-muted); font-size: .74rem; font-weight: 600; white-space: nowrap; }
.location-status-pill.is-on { background: var(--dn-cream); color: var(--dn-cream-ink); }
.location-people { display: grid; padding-inline: 12px; border: 1px solid var(--dn-line); border-radius: 18px; }
.location-person { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 54px; border: 0; padding: 9px 4px; background: transparent; color: var(--dn-ink); font: inherit; text-align: left; cursor: pointer; }
.location-person + .location-person { border-top: 1px solid var(--dn-line); }
.location-person:hover:not(:disabled) { background: var(--dn-soft); }
.location-person:disabled { cursor: default; }
.location-person > span:nth-child(2) { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.location-person-note { display: grid; gap: 3px; margin-top: 2px; color: var(--dn-muted); font-size: .8125rem; }
.location-dot { width: 8px; height: 8px; margin-inline: 4px; border-radius: 50%; flex: none; box-shadow: 0 0 0 4px var(--dn-canvas); }
.location-route { width: 100%; }
.location-settings-screen { display: grid; grid-template-rows: auto minmax(0, 1fr); height: 100%; background: var(--dn-bg); }
.location-settings-header {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) 44px;
  align-items: center;
  gap: 8px;
  border-bottom: 1px solid var(--dn-line);
  padding: calc(var(--location-controls-safe-top) + 7px) 12px 7px;
}
.location-settings-header h2 { margin: 0; text-align: center; font: 600 1.375rem/1.2 var(--dn-serif); }
.location-settings-body {
  display: grid;
  align-content: start;
  gap: 12px;
  min-height: 0;
  overflow: auto;
  padding: 16px max(16px, calc((100% - 600px) / 2)) max(24px, env(safe-area-inset-bottom));
}
.location-settings-body > button { justify-self: start; max-width: 100%; }
.location-system-settings { --dn-button-surface: var(--dn-bg); border: 1px solid var(--dn-line); }
.location-permission { display: flex; align-items: flex-start; gap: 10px; padding: 12px; border-radius: 12px; background: var(--dn-soft); }
.location-permission > ion-icon { flex: none; font-size: 1.125rem; }
.location-permission-copy { min-width: 0; display: grid; gap: 2px; }
.location-permission-copy strong { font-size: .84rem; font-weight: 600; color: var(--dn-ink); line-height: 1.3; }
.location-permission-copy p { margin: 0; font-size: .78rem; line-height: 1.42; color: var(--dn-muted); }
.location-error { color: var(--dn-danger); font-size: .83rem; margin: 0; }
.location-request-status { color: var(--dn-muted); font-size: .8125rem; margin: 0; }
.location-note { margin: 0; }
@media (prefers-reduced-motion: reduce) {
  .location-sheet, .location-map-screen::after { transition: none; }
}
</style>
