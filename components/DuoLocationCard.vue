<script setup lang="ts">
import { useDuoAvatars } from '~/composables/useDuoAvatars'
import { Capacitor } from '@capacitor/core'
import { createAnimation } from '@ionic/vue'
import { nativeLocation, useDuoLocation, type DuoPosition } from '~/composables/useDuoLocation'
import { isNativeHistory, locationHistoryApi, type LocationHistoryStatus } from '~/composables/useDuoLocationHistory'
import { bookmarkOutline, chevronDownOutline, chevronUpOutline, locateOutline, refreshOutline, shieldCheckmarkOutline, timeOutline } from 'ionicons/icons'
import { appleMaps } from '~/utils/duoAppleMaps'
import type { DuoMapPin } from '~/utils/duoMapPin'

const { ownAvatarImage, partnerAvatarImage } = useDuoAvatars()

const { authUser, partnership, currentUser, partnerUser, currentUserAccentColor, partnerUserAccentColor } = useDuoState()
const props = defineProps<{ partnerName: string; openFromWidget?: boolean; standalone?: boolean }>()
const emit = defineEmits<{ mapClosed: [] }>()
const {
  mapVisible, nextMapRequestAt, mapRequestBusy, mapRequestPending, refreshAttempt, pendingStop, myPosition, theirPosition, distance, sharing, sharingError, updatingSharing, clock, awaitingFirstFix, deadlineLabel,
  activePair, isLocationAttentionNeeded, locationStatusLabel, locationModeInfo, locationSettingsButtonLabel,
  refreshLocationStatus, openLocationSettings, startSharing, stopSharing, partnerLocationRequestMessage,
  partnerLocationReadFailed, canRetryFirstFix, retryFirstFix
} = useDuoLocation()
const isOpen = ref(false)
const closing = ref(false)
const mapReady = ref(false)
const accountHistoryAvailable = ref(false)
const historyAvailable = computed(() => Boolean(activePair.value) || accountHistoryAvailable.value)
const historyOpen = ref(false)
const historyVisited = ref(false)
const placesVisited = ref(false)
const placesAvailable = isNativeHistory()
const ownDisplayed = myPosition
const partnerDisplayed = theirPosition
const historyScope = computed(() => `${authUser.value?.id ?? ''}|${currentUser.value.id}|${partnership.value?.id ?? ''}`)
const sheet = ref<HTMLElement>()
const sheetHandle = ref<HTMLButtonElement>()
const sheetBody = ref<HTMLElement>()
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
const historyTitleId = useId()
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
let drag: { id: number; y: number; offset: number; limit: number; moved: boolean } | undefined
let suppressTap = false
let sheetObserver: ResizeObserver | undefined

function sheetPeekHeight(panel: HTMLElement) {
  const overview = panel.querySelector<HTMLElement>('.location-sheet-overview')
  return (sheetHandle.value?.offsetHeight ?? 0) + (overview?.offsetHeight ?? 0) +
    parseFloat(getComputedStyle(panel).paddingBottom) + panel.clientTop
}

function measureSheet() {
  const panel = sheet.value
  detailsTop.value = panel?.getBoundingClientRect().top
  if (panel) panel.style.setProperty('--location-sheet-peek', `${sheetPeekHeight(panel)}px`)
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
  const offset = new DOMMatrixReadOnly(getComputedStyle(el).transform).m42
  suppressTap = false
  drag = { id: event.pointerId, y: event.clientY, offset, limit: Math.max(0, el.offsetHeight - sheetPeekHeight(el)), moved: false }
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

watch(expanded, (open) => {
  if (!open && sheetBody.value) sheetBody.value.scrollTop = 0
})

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
  expanded.value = false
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
  if (sheet.value) {
    sheetObserver = new ResizeObserver(trackSnap)
    sheetObserver.observe(sheet.value)
    sheetObserver.observe(sheet.value.parentElement!)
    const overview = sheet.value.querySelector('.location-sheet-overview')
    if (overview) sheetObserver.observe(overview)
    trackSnap()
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
  historyOpen.value = false
  historyVisited.value = false
  placesVisited.value = false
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
])
function mapPin(position: DisplayPosition | null | undefined, identity: Omit<DuoMapPin, 'latitude' | 'longitude'>) {
  return position ? { latitude: position.latitude, longitude: position.longitude, accuracy: position.accuracy, ...identity } : null
}

const ownMarker = computed(() => mapPin(ownDisplayed.value, ownIdentity.value))
const partnerMarker = computed(() => mapPin(partnerDisplayed.value, partnerIdentity.value))
const partnerStatus = computed(() => {
  if (partnerDisplayed.value) return age(partnerDisplayed.value)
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
    <div class="location-map-screen" :class="{ 'is-covering': coveringMap, 'has-expanded-sheet': expanded }">
      <DuoLocationMap v-if="mapReady" class="location-map-full" :mine="ownMarker" :partner="partnerMarker"
        :details-top="detailsTop" :sheet="sheet" :controls="mapControls" :interactive="!closing" :focus-request="focusRequest" />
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
        <div ref="sheetBody" class="location-sheet-body">
          <div class="location-sheet-overview">
            <div class="location-details-heading">
              <span class="location-profile-avatar" :style="{ '--location-profile-color': partnerIdentity.color }" aria-hidden="true">
                {{ partnerIdentity.name.slice(0, 1).toLocaleUpperCase('pl-PL') }}
                <img v-if="partnerIdentity.avatar" :src="partnerIdentity.avatar" alt="" />
              </span>
              <div class="location-heading-title">
                <h3 :id="detailsTitleId">{{ partnerIdentity.name }}</h3>
                <p aria-live="polite">
                  {{ partnerStatus }}<template v-if="distanceLabel"> · <span :aria-label="'Odległość między ostatnimi odczytami: ' + distanceLabel">{{ distanceLabel }}</span></template>
                </p>
              </div>
              <button type="button" class="location-refresh" :disabled="requestDisabled" aria-label="Odśwież pozycję"
                :aria-describedby="!native ? webRefreshId : cooldownMessage ? cooldownId : undefined" @click="refreshPosition">
                <ion-icon :icon="refreshOutline" aria-hidden="true" />
                <span>Odśwież</span>
              </button>
            </div>
            <p v-if="routeError" class="location-error" role="status">{{ routeError }}</p>
            <p v-if="!native" :id="webRefreshId" class="location-request-status">O nowy odczyt możesz poprosić w aplikacji DuoNest na telefonie.</p>
            <p v-else-if="cooldownMessage" :id="cooldownId" class="location-request-status" role="status">{{ cooldownMessage }}</p>
            <p v-else-if="partnerLocationRequestMessage" class="location-request-status" role="status">{{ partnerLocationRequestMessage }}</p>
          </div>
          <div :id="detailsBodyId" :inert="!expanded" class="location-details">
            <section class="location-positions">
              <h4>Wasze pozycje</h4>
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
                    <span v-else-if="person.role === 'mine' && awaitingFirstFix" class="location-person-note" role="status">Ustalam pozycję…</span>
                    <span v-else class="location-person-note">Brak aktualnego odczytu</span>
                  </span>
                  <ion-icon v-if="person.point" :icon="locateOutline" aria-hidden="true" />
                </button>
              </div>
              <button v-if="partnerMarker" type="button" class="dn-button-secondary location-route" @click="navigateToPartner">
                <ion-icon :icon="ioniconsNavigateOutline" aria-hidden="true" />
                {{ native ? 'Nawiguj do ostatniej pozycji' : 'Otwórz pozycję w OpenStreetMap' }}
              </button>
            </section>
            <div class="location-sections">
              <DuoNestDisclosure class="location-section">
                <template #summary>
                  <span class="location-section-icon"><ion-icon :icon="shieldCheckmarkOutline" aria-hidden="true" /></span>
                  <span>Prywatność lokalizacji <small>{{ native || sharing ? locationStatusLabel : 'Zarządzaj w aplikacji' }}</small></span>
                </template>
                <div class="location-section-content location-privacy">
                  <div v-if="native" class="location-permission">
                    <ion-icon v-if="isLocationAttentionNeeded" :icon="ioniconsAlertCircleOutline" aria-hidden="true" />
                    <div class="location-permission-copy">
                      <strong>{{ locationModeInfo.title }}</strong>
                      <p>{{ locationModeInfo.sub }}</p>
                      <p v-if="deadlineLabel">Udostępnianie do {{ deadlineLabel }}</p>
                    </div>
                  </div>
                  <p v-else :id="webPrivacyId" class="location-availability">Udostępnianie wymaga uprawnień do lokalizacji w tle. Zgodą możesz zarządzać w aplikacji DuoNest na iOS lub Androidzie.</p>
                  <p v-if="native && sharingError" class="location-error" role="status">{{ sharingError }}</p>
                  <button v-if="native && canRetryFirstFix" type="button" class="dn-button-secondary" :disabled="stopping || updatingSharing" @click="retryFirstFix">
                    Ponów odczyt mojej pozycji
                  </button>
                  <button v-if="sharing || myPosition || pendingStop || sharingError.startsWith('Telefon przestał')" type="button" class="dn-button-secondary"
                    :disabled="!native || stopping || updatingSharing" :aria-describedby="!native ? webPrivacyId : undefined" @click="stop">
                    {{ stopping ? 'Zatrzymuję…' : (sharing || myPosition) ? 'Zatrzymaj udostępnianie' : 'Usuń ostatni odczyt' }}
                  </button>
                  <button v-else type="button" class="dn-button-primary" :disabled="!native || updatingSharing"
                    :aria-describedby="!native ? webPrivacyId : undefined" @click="startSharing">
                    {{ updatingSharing ? 'Włączam…' : 'Włącz udostępnianie' }}
                  </button>
                  <button type="button" class="dn-button-secondary" :disabled="!native"
                    :aria-describedby="!native ? webPrivacyId : undefined" @click="openSystemLocationSettings">
                    <ion-icon :icon="ioniconsSettingsOutline" aria-hidden="true" />
                    {{ native ? locationSettingsButtonLabel : 'Ustawienia lokalizacji w telefonie' }}
                  </button>
                  <p v-if="settingsError" class="location-error" role="status">{{ settingsError }}</p>
                </div>
              </DuoNestDisclosure>
              <DuoNestDisclosure v-if="historyAvailable" v-model:expanded="historyOpen" class="location-section"
                @update:expanded="historyVisited ||= $event">
                <template #summary>
                  <span class="location-section-icon"><ion-icon :icon="timeOutline" aria-hidden="true" /></span>
                  <span :id="historyTitleId">Historia podróży</span>
                </template>
                <div class="location-section-content">
                  <LazyDuoLocationHistory v-if="historyVisited && !closing" embedded :scope="historyScope" :title-id="historyTitleId"
                    :visible="expanded && historyOpen" :read-only="!native" :person="ownIdentity" :partner="activePair ? partnerIdentity : undefined" @close="closeMap" />
                </div>
              </DuoNestDisclosure>
              <DuoNestDisclosure v-if="activePair" class="location-section" @update:expanded="placesVisited ||= $event">
                <template #summary>
                  <span class="location-section-icon"><ion-icon :icon="bookmarkOutline" aria-hidden="true" /></span>
                  <span>Moje miejsca</span>
                </template>
                <div class="location-section-content">
                  <DuoLocationPlaces v-if="placesVisited && !closing" :uid="activePair.uid" :available="placesAvailable" />
                </div>
              </DuoNestDisclosure>
            </div>
          </div>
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
.location-map-screen.is-covering::after { opacity: 1; pointer-events: auto; }
.location-map-screen > .location-map-full { position: absolute; inset: 0; height: 100%; --duo-map-controls-offset: 65px; }
.location-map-screen.has-expanded-sheet > .location-map-full { --duo-map-controls-offset: 60px; }
.has-expanded-sheet .location-map-full :deep(.leaflet-top.leaflet-right) {
  top: calc(var(--location-controls-safe-top) + var(--duo-map-controls-offset));
  right: 54px;
}
.has-expanded-sheet .location-map-full :deep(.leaflet-control-zoom) { display: flex; }
.has-expanded-sheet .location-map-full :deep(.leaflet-control-zoom a) { border-bottom: 0; }
.has-expanded-sheet .location-map-full :deep(.leaflet-control-zoom a + a) { border-inline-start: 1px solid var(--dn-line); }
.has-expanded-sheet .location-map-full :deep(.leaflet-bottom.leaflet-right) { left: 0; right: auto; }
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
  position: absolute;
  bottom: 0;
  inset-inline: 0;
  margin-inline: auto;
  width: min(520px, 100%);
  --location-sheet-max-height: min(83dvh, 760px, calc(100% - var(--location-controls-safe-top) - 114px));
  min-height: min(60dvh, 520px, var(--location-sheet-max-height));
  max-height: var(--location-sheet-max-height);
  display: flex;
  flex-direction: column;
  z-index: 610;
  padding-bottom: max(env(safe-area-inset-bottom, 0px), var(--ion-safe-area-bottom, 0px));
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
  flex: 0 0 44px;
  border: 0;
  border-radius: 27px 27px 0 0;
  color: var(--dn-muted);
  background: transparent;
  font-size: 1.15rem;
  touch-action: none;
  user-select: none;
}
.sheet-handle:hover { color: var(--dn-ink); }
.location-sheet button:focus-visible,
.location-section :deep(.nest-disclosure-trigger:focus-visible) { outline: 2px solid var(--dn-ink); outline-offset: -3px; }
.location-sheet-body {
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scroll-padding-block: 12px;
}
.location-sheet.collapsed .location-sheet-body { overflow: hidden; }
.location-sheet-overview, .location-details {
  padding: 0 max(18px, env(safe-area-inset-right)) 16px max(18px, env(safe-area-inset-left));
}
.location-sheet-overview { display: grid; gap: 8px; }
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
.location-refresh {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
  min-height: 44px;
  padding: 6px 11px;
  border: 1px solid var(--dn-line);
  border-radius: 999px;
  background: var(--dn-cream);
  color: var(--dn-cream-ink);
  font: 700 .8125rem/1.2 var(--dn-sans, system-ui);
}
.location-refresh ion-icon { font-size: 1rem; }
.location-refresh:hover:not(:disabled) { background: var(--dn-soft); }
.location-refresh:disabled { background: var(--dn-canvas); color: var(--dn-muted); }
.location-sheet.collapsed .location-details { visibility: hidden; }
.location-positions {
  display: grid;
  gap: 6px;
  padding: 14px 0;
  border-top: 1px solid var(--dn-line);
}
.location-positions h4 { margin: 0; font-size: .875rem; font-weight: 700; }
.location-people { display: grid; }
.location-person { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 54px; border: 0; padding: 9px 4px; background: transparent; color: var(--dn-ink); font: inherit; text-align: left; cursor: pointer; }
.location-person + .location-person { border-top: 1px solid var(--dn-line); }
.location-person:hover:not(:disabled) { background: var(--dn-soft); }
.location-person:disabled { cursor: default; }
.location-person > span:nth-child(2) { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.location-person-note { display: grid; gap: 3px; margin-top: 2px; color: var(--dn-muted); font-size: .8125rem; }
.location-dot { width: 8px; height: 8px; margin-inline: 6px; border-radius: 50%; flex: none; }
.location-route { width: 100%; }
.location-sections { display: grid; gap: 8px; }
.location-section { border: 1px solid var(--dn-line); border-radius: 15px; }
.location-section :deep(.nest-disclosure-trigger) {
  min-height: 54px;
  padding: 8px 10px;
  gap: 10px;
  border: 0;
  border-radius: 14px;
  font-size: .9375rem;
  font-weight: 700;
}
.location-section small { display: block; font-weight: 500; }
.location-section-icon {
  display: grid;
  flex: 0 0 34px;
  height: 34px;
  place-items: center;
  border-radius: 10px;
  background: var(--dn-cream);
  color: var(--dn-cream-ink);
  font-size: 1.125rem;
}
.location-section[data-expanded="true"] .location-section-icon { background: var(--dn-ink); color: var(--dn-bg); }
.location-section :deep(.nest-disclosure-chevron) { font-size: 1rem; color: var(--dn-muted); }
.location-section-content { margin: 0 11px; padding: 12px 0 14px; border-top: 1px solid var(--dn-line); }
@media (hover: hover) {
  .location-section :deep(.nest-disclosure-trigger:hover) { background: var(--dn-canvas); }
}
@media (prefers-reduced-motion: no-preference) {
  .location-section :deep(.nest-disclosure-trigger),
  .location-section-icon { transition: background-color 160ms ease, color 160ms ease; }
  .location-section :deep(.nest-disclosure-panel) { transition-timing-function: cubic-bezier(.22, 1, .36, 1), ease; }
}
.location-privacy {
  display: grid;
  justify-items: start;
  gap: 10px;
}
.location-privacy > button { max-width: 100%; min-height: 44px; }
.location-privacy .dn-button-primary { background: var(--dn-ink); color: var(--dn-bg); }
.location-privacy .dn-button-secondary, .location-route { background: var(--dn-bg); border: 1px solid var(--dn-line); }
.location-privacy .dn-button-secondary:hover:not(:disabled), .location-route:hover { background: var(--dn-soft); }
.location-privacy > button:disabled { background: var(--dn-canvas); color: var(--dn-muted); opacity: 1; cursor: default; }
.location-availability { margin: 0; color: var(--dn-muted); font-size: .8125rem; line-height: 1.5; }
.location-permission { display: flex; align-items: flex-start; gap: 8px; }
.location-permission > ion-icon { flex: none; font-size: 1.125rem; }
.location-permission-copy { min-width: 0; display: grid; gap: 2px; }
.location-permission-copy strong { font-size: .84rem; font-weight: 600; color: var(--dn-ink); line-height: 1.3; }
.location-permission-copy p { margin: 0; font-size: .78rem; line-height: 1.42; color: var(--dn-muted); }
.location-error { color: var(--dn-danger); font-size: .83rem; margin: 0; }
.location-request-status { color: var(--dn-muted); font-size: .8125rem; margin: 0; }
@media (prefers-reduced-motion: reduce) {
  .location-sheet, .location-map-screen::after { transition: none; }
}
</style>
