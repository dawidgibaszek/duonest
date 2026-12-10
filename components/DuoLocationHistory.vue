<script setup lang="ts">
import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { alertCircleOutline, barChartOutline, bicycleOutline, carOutline, chevronBackOutline, chevronForwardOutline, ellipseOutline, footstepsOutline, helpCircleOutline, lockClosedOutline, refreshOutline, walkOutline } from 'ionicons/icons'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { isNativeHistory, locationHistoryApi, nativeHistoryStatus, resumeLocationHistory, startLocationHistory, stopLocationHistory, type StoredLocationTrip, type HistoryActivity, type HistoryProfile, type LocationHistoryStatus, type LocationTrip, type LocationTripSummary, type NativeHistoryStatus } from '~/composables/useDuoLocationHistory'
import { androidBackgroundLocationDisclosure, backgroundLocationAvailable, nativeLocation } from '~/composables/useDuoLocation'
import { useConfirm } from '~/composables/useConfirm'
import { parseTripUpload, processLocationTrip } from '../shared/locationTrip'
import { historyThumbnailPath } from '~/utils/duoHistoryReplay'
import { isMobileUiPreview } from '~/utils/mobileUiPreview'
import { locationPeriodBounds, summarizeLocationTrips, type LocationPeriod } from '../shared/locationSummary'
import type { DuoMapPin } from '~/utils/duoMapPin'

const props = withDefaults(defineProps<{
  person: Omit<DuoMapPin, 'latitude' | 'longitude'>
  partner?: Omit<DuoMapPin, 'latitude' | 'longitude'>
  scope: string
  titleId: string
  embedded?: boolean
  visible?: boolean
  readOnly?: boolean
}>(), { visible: true })
const emit = defineEmits<{ close: []; expand: []; tripVisible: [visible: boolean] }>()
const { confirm } = useConfirm()
const changesAvailabilityId = useId()
const deleteAvailabilityId = useId()
const labels: Record<HistoryActivity, string> = {
  stationary: 'Postój', walking: 'Spacer', running: 'Bieg', cycling: 'Rower', vehicle: 'Podróż pojazdem', unknown: 'Podróż'
}
const icons = { stationary: ellipseOutline, walking: walkOutline, running: footstepsOutline, cycling: bicycleOutline, vehicle: carOutline, unknown: helpCircleOutline }
const dateFormat = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'long', weekday: 'long' })
const timeFormat = new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit' })
const numberFormat = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 1 })
const km = (distance: number) => `${numberFormat.format(distance / 1000)} km`
const tripMinutes = (trip: LocationTripSummary) => Math.max(1, Math.round((trip.endedAt - trip.startedAt) / 60_000))

function dayInput(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
const today = ref(dayInput(new Date()))
const day = ref(today.value)
const activity = ref<HistoryActivity | ''>('')
const status = shallowRef<LocationHistoryStatus>()
const device = shallowRef<NativeHistoryStatus>({ active: false })
const deviceActive = computed(() => device.value.active)
const nativeHistory = isNativeHistory()
const canRecord = computed(() => nativeHistory && backgroundLocationAvailable.value)
const canResume = computed(() => canRecord.value && Capacitor.getPlatform() === 'android' && status.value?.available &&
  status.value.recording && !device.value.active && !device.value.suspended && !!device.value.uid &&
  device.value.uid === getFirebaseBridge().auth.currentUser?.uid && device.value.expiresAt === status.value.expiresAt)
type HistoryRow = LocationTripSummary & { thumbnail: string }
const trips = shallowRef<HistoryRow[]>([])
const cursor = ref<string>()
const detail = shallowRef<LocationTrip>()
const selectedTrip = ref<string>()
const settings = ref(false)
const summaryOpen = ref(false)
const historyRoot = ref<HTMLElement>()
const embeddedBack = ref<HTMLButtonElement>()
const subviewOpen = computed(() => Boolean(settings.value || summaryOpen.value || selectedTrip.value))
const panelTitle = computed(() => settings.value ? 'Prywatność historii' : summaryOpen.value ? 'Podsumowanie' : detail.value ? labels[detail.value.activity] : 'Historia podróży')
const period = ref<LocationPeriod>('week')
const periodSummary = shallowRef<ReturnType<typeof summarizeLocationTrips>>()
const viewing = ref<'self' | 'partner'>('self')
const displayPerson = computed(() => viewing.value === 'partner' && props.partner ? props.partner : props.person)
const shareHistory = ref(false)
const tripShared = ref(false)
const canShareTrip = computed(() => viewing.value === 'self' && !!props.partner && status.value?.shareHistory === false)
const historyAction = (action: 'list' | 'detail', parameters: object) =>
  locationHistoryApi<{ trips: StoredLocationTrip[]; nextCursor?: string; trip?: StoredLocationTrip }>({
    action, scope: viewing.value, ...parameters
  })
const loading = ref(false)
const saving = ref(false)
type HistoryError = { title: string; description?: string; retry?: () => void }
const error = ref<string | HistoryError>('')
const errorMessage = computed<HistoryError>(() => typeof error.value === 'string' ? { title: error.value } : error.value)
const notice = ref('')
const profile = ref<HistoryProfile>('balanced')
const retentionDays = ref<7 | 30 | 90>(30)
const filteredTrips = computed(() => trips.value.filter(trip => !activity.value || trip.activity === activity.value))
const dayLabel = computed(() => dateFormat.format(new Date((day.value || today.value) + 'T12:00:00')))
const dailyDistance = computed(() => trips.value.reduce((sum, trip) => sum + trip.distanceMeters, 0))
const summaryDays = computed(() => periodSummary.value?.days ?? [])
const maxSummaryDay = computed(() => Math.max(1, ...summaryDays.value.map(([, distance]) => distance)))
const dayStamp = new Intl.DateTimeFormat('pl-PL', { month: 'short', day: 'numeric' })
let generation = 0
let alive = true
let active = true
let appListener: { remove(): Promise<void> } | undefined
const syncWindowMs = 7 * 24 * 60 * 60_000
// The API indexes server receipt time. Points may be up to 30 s ahead of receipt,
// and the clock on the device browsing history can lag behind the server.
function receiptWindow(range: { from: number; to: number }) {
  return { from: range.from - 30_000, to: Math.min(Date.now() + 86_400_000, range.to + syncWindowMs) }
}

function dayWindow(value: string) {
  const start = new Date(value + 'T00:00:00')
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  return { from: start.getTime(), to: end.getTime() }
}
function setDay(delta: number) {
  const date = new Date((day.value || today.value) + 'T12:00:00')
  date.setDate(date.getDate() + delta)
  day.value = dayInput(date)
}

function clearDetail() {
  detail.value = undefined
  selectedTrip.value = undefined
  tripShared.value = false
}
function clearData() {
  generation++
  clearDetail()
  trips.value = []
  periodSummary.value = undefined
  cursor.value = undefined
  loading.value = false
  error.value = ''
}
function setStatus(value: LocationHistoryStatus) {
  status.value = value
  retentionDays.value = value.retentionDays
  shareHistory.value = value.shareHistory
}

async function loadStatus() {
  const scope = props.scope
  const [server, nativeStatus] = await Promise.all([
    locationHistoryApi<LocationHistoryStatus>({ action: 'status' }),
    nativeHistoryStatus().catch(() => ({ active: false }))
  ])
  if (!alive || scope !== props.scope) return
  setStatus(server)
  device.value = nativeStatus
}

function readTrip(stored: StoredLocationTrip | undefined): LocationTrip | null {
  if (!stored) return null
  const { tripId, points } = parseTripUpload(stored.payload, stored.receivedAt)
  if (tripId !== stored.tripId) throw new Error('location_history_invalid_trip')
  const trip = processLocationTrip(points)
  return trip ? { ...trip, tripId } : null
}

function summary(trip: LocationTrip): LocationTripSummary {
  const { tripId, startedAt, endedAt, distanceMeters, gapSeconds, activity } = trip
  return { tripId, startedAt, endedAt, distanceMeters, gapSeconds, activity }
}

function readError(reason: unknown, title: string, retry: () => void): HistoryError {
  switch (reason instanceof Error ? reason.message : '') {
    case 'location_history_unavailable':
      return { title: 'Historia chwilowo niedostępna', description: 'Odczyt historii jest teraz wyłączony. Spróbuj ponownie za chwilę.', retry }
    case 'location_history_not_shared':
      return { title: 'Brak dostępu do historii', description: 'Sprawdź, czy macie aktywne Gniazdko i czy druga osoba nadal udostępnia podróże.', retry }
    case 'location_history_trip_missing':
    case 'history_trip_unavailable':
      return { title: 'Podróż jest niedostępna', description: 'Trasa mogła zostać usunięta lub dostęp do niej mógł wygasnąć.' }
    default:
      return { title, description: 'Sprawdź połączenie z internetem i ponów próbę.', retry }
  }
}

async function loadList(append = false) {
  if (!day.value || !alive || !active || !props.visible || settings.value) return
  if (append && loading.value) return
  if (!append) clearData()
  const request = ++generation
  const previous = append ? trips.value : []
  const { from, to } = dayWindow(day.value)
  const receipts = receiptWindow({ from, to })
  let next = append ? cursor.value : undefined
  loading.value = true
  error.value = ''
  try {
    const matches: HistoryRow[] = []
    do {
      const result = await historyAction('list', { ...receipts, cursor: next })
      if (!alive || request !== generation) return
      for (const item of result.trips) {
        const trip = readTrip(item)
        if (!alive || request !== generation) return
        if (trip && trip.startedAt < to && trip.endedAt >= from) {
          matches.push({ ...summary(trip), thumbnail: historyThumbnailPath(trip) })
        }
      }
      const lastCursor = next
      next = result.nextCursor === lastCursor ? undefined : result.nextCursor ?? undefined
    } while (!matches.length && next)
    trips.value = [...previous, ...matches].sort((a, b) => a.startedAt - b.startedAt)
    cursor.value = next
  } catch (reason) {
    if (!alive || request !== generation) return
    error.value = readError(reason, 'Nie udało się wczytać podróży', () => void loadList(append))
  } finally {
    if (request === generation) loading.value = false
  }
}

async function openTrip(tripId: string) {
  const request = ++generation
  selectedTrip.value = tripId
  loading.value = true
  error.value = ''
  try {
    const [{ trip }, ownerStatus] = await Promise.all([
      historyAction('detail', { tripId }),
      viewing.value === 'self' && props.partner
        ? locationHistoryApi<LocationHistoryStatus>({ action: 'status' }).catch(() => undefined)
        : undefined
    ])
    const decoded = readTrip(trip)
    if (!alive || request !== generation) return
    if (!decoded) throw new Error('history_trip_unavailable')
    if (ownerStatus) setStatus(ownerStatus)
    detail.value = decoded
    tripShared.value = trip?.shared === true
  } catch (reason) {
    if (!alive || request !== generation) return
    clearDetail()
    error.value = readError(reason, 'Nie udało się otworzyć podróży', () => void openTrip(tripId))
  } finally {
    if (request === generation) loading.value = false
  }
}
function back() {
  if (selectedTrip.value || settings.value || summaryOpen.value) {
    clearDetail()
    settings.value = false
    summaryOpen.value = false
    void loadList()
  } else emit('close')
}

async function changeTripShare(shared: boolean) {
  const trip = detail.value
  const scope = props.scope
  if (props.readOnly || !canShareTrip.value || !trip || saving.value) return
  if (shared && !await confirm({
    title: 'Udostępnić tę podróż?',
    message: 'Druga osoba będzie mogła zobaczyć trasę, czasy przejazdu i statystyki tej podróży.',
    type: 'primary', confirmText: 'Udostępnij'
  })) return
  if (!alive || !active || scope !== props.scope || detail.value?.tripId !== trip.tripId || !canShareTrip.value) return
  saving.value = true
  notice.value = ''
  error.value = ''
  try {
    await locationHistoryApi({ action: 'shareTrip', tripId: trip.tripId, shared })
    if (alive && scope === props.scope && detail.value?.tripId === trip.tripId) {
      tripShared.value = shared
      notice.value = shared ? 'Podróż została udostępniona.' : 'Dostęp do tej podróży został cofnięty.'
    }
  } catch {
    if (alive && active && scope === props.scope) error.value = 'Nie udało się zmienić dostępu do podróży.'
  } finally { saving.value = false }
}

async function loadPeriod() {
  if (!summaryOpen.value || !alive || !active) return
  clearData()
  const request = generation
  const range = locationPeriodBounds(day.value || today.value, period.value)
  const receipts = receiptWindow(range)
  const measured: Array<Pick<LocationTrip, 'tripId' | 'startedAt' | 'endedAt' | 'distanceMeters' | 'gapSeconds' | 'segments'>> = []
  loading.value = true
  error.value = ''
  try {
    let next: string | undefined
    do {
      if (!alive || request !== generation) return
      if (receipts.to <= receipts.from) break
      const page = await historyAction('list', { ...receipts, cursor: next })
      for (const item of page.trips) {
        if (!alive || request !== generation) return
        const trip = readTrip(item)
        if (!alive || request !== generation) return
        if (trip) measured.push({ ...summary(trip), segments: trip.segments })
      }
      next = page.nextCursor && page.nextCursor !== next ? page.nextCursor : undefined
    } while (next)
    if (alive && request === generation) periodSummary.value = summarizeLocationTrips(measured, range.from, range.to)
  } catch (reason) {
    if (alive && request === generation) error.value = readError(reason, 'Nie udało się obliczyć podsumowania', () => void loadPeriod())
  } finally {
    if (request === generation) loading.value = false
  }
}

function showSummary() {
  summaryOpen.value = true
  void loadPeriod()
}

function confirmHistoryLocation(title: string, confirmText: string) {
  return confirm({
    title,
    message: Capacitor.getPlatform() === 'android'
      ? `${androidBackgroundLocationDisclosure} Dane o ruchu pomagają rozpoznać rodzaj podróży, jeśli udzielisz osobnej zgody.`
      : 'DuoNest pobiera dokładną lokalizację, aby zapisywać Twoje podróże w tle, również gdy nie korzystasz z aplikacji. Dane o ruchu pomagają rozpoznać rodzaj podróży, jeśli udzielisz osobnej zgody. Druga osoba zobaczy trasy po włączeniu udostępniania historii lub wybranej podróży. Rejestrowanie możesz zatrzymać w dowolnym momencie.',
    confirmText,
    cancelText: 'Nie teraz',
    type: 'info'
  })
}

async function openHistoryLocationSettings() {
  const scope = props.scope
  if (!canRecord.value || !await confirmHistoryLocation('Dostęp do lokalizacji dla historii', 'Otwórz ustawienia')) return
  if (alive && active && scope === props.scope) await nativeLocation.openSettings().catch(() => {})
}

async function save(action: 'start' | 'resume' | 'stop' | 'privacy') {
  if (props.readOnly || saving.value) return
  const scope = props.scope
  saving.value = true
  try {
    if (action === 'start' || action === 'resume') {
      if (!canRecord.value || (action === 'resume' && !canResume.value)) return
      const resume = action === 'resume'
      const accepted = await confirmHistoryLocation(resume ? 'Wznowić historię podróży?' : 'Włączyć historię podróży?',
        resume ? 'Wznów rejestrowanie' : 'Włącz rejestrowanie')
      if (!accepted || !alive || !active || props.readOnly || scope !== props.scope) return
    }
    error.value = ''
    notice.value = ''
    if (action === 'resume') {
      if (!canResume.value || !status.value) return
      await resumeLocationHistory(status.value.expiresAt)
    }
    const value = action === 'resume' ? status.value : action === 'start'
      ? await startLocationHistory(profile.value)
      : action === 'stop'
        ? await stopLocationHistory({ revoke: true })
        : await locationHistoryApi<LocationHistoryStatus>({
            action, shareHistory: shareHistory.value, retentionDays: retentionDays.value
          })
    if (!alive || scope !== props.scope) return
    if (value) setStatus(value)
    const nativeStatus = await nativeHistoryStatus().catch(() => ({ active: false }))
    if (!alive || scope !== props.scope) return
    device.value = nativeStatus
    notice.value = action === 'start' ? 'Rejestrowanie włączone.'
      : action === 'resume' ? 'Rejestrowanie wznowione.'
        : action === 'stop' ? 'Rejestrowanie zatrzymane.' : 'Ustawienia zapisane.'
  } catch {
    if (scope !== props.scope) return
    error.value = action === 'start' || action === 'resume'
      ? 'Nie udało się włączyć rejestrowania. Sprawdź dokładną lokalizację i dostęp w tle w ustawieniach telefonu.'
      : action === 'stop'
        ? 'Nie udało się potwierdzić zatrzymania na serwerze. Po odzyskaniu połączenia spróbuj ponownie.'
        : 'Nie udało się zapisać ustawień. Spróbuj ponownie.'
    await loadStatus().catch(() => {})
  } finally {
    saving.value = false
  }
}

async function showSettings() {
  clearData()
  notice.value = ''
  error.value = ''
  settings.value = true
  loading.value = true
  try { await loadStatus() }
  catch { error.value = 'Ustawienia są chwilowo niedostępne.' }
  finally { loading.value = false }
}

function retainedWindow() {
  const start = new Date()
  start.setDate(start.getDate() - 90)
  return receiptWindow({ from: start.getTime(), to: Date.now() })
}

async function confirmDelete(kind: 'trip' | 'day' | 'all') {
  if (props.readOnly || saving.value) return
  const scope = props.scope
  const tripId = detail.value?.tripId
  const date = day.value
  const choice = await confirm({
    title: kind === 'trip' ? 'Usunąć podróż?' : kind === 'day' ? 'Usunąć podróże z wybranego dnia?' : 'Usunąć całą historię?',
    message: kind === 'trip' ? 'Podróż zniknie z Twojej historii.' : 'Rejestrowanie historii zostanie zatrzymane. Możesz je później włączyć.',
    type: 'danger',
    confirmText: 'Usuń'
  })
  if (!choice || !alive || !active || scope !== props.scope || saving.value) return
  saving.value = true
  error.value = ''
  notice.value = ''
  try {
    if (kind === 'trip') {
      if (!tripId) return
      await locationHistoryApi({ action: 'delete', tripId })
    } else {
      const value = await stopLocationHistory({ revoke: true })
      if (value && scope === props.scope) setStatus(value)
      device.value = { active: false }
      if (kind === 'all') {
        if (!alive || scope !== props.scope) return
        await locationHistoryApi({ action: 'deleteAll' })
        await loadStatus().catch(() => {})
      } else {
        const range = dayWindow(date)
        const receipts = receiptWindow(range)
        const matchingIds: string[] = []
        let next: string | undefined
        do {
          const page = await historyAction('list', { ...receipts, cursor: next })
          for (const item of page.trips) {
            const trip = readTrip(item)
            if (!alive || scope !== props.scope) return
            if (trip && trip.startedAt < range.to && trip.endedAt >= range.from) matchingIds.push(trip.tripId)
          }
          next = page.nextCursor ?? undefined
        } while (next)
        for (const tripId of matchingIds) {
          if (!alive || scope !== props.scope) return
          await locationHistoryApi({ action: 'delete', tripId })
        }
      }
    }
    if (!alive || scope !== props.scope) return
    notice.value = 'Wybrane podróże zostały usunięte.'
    if (!settings.value) await loadList()
  } catch {
    if (scope === props.scope) error.value = 'Nie udało się potwierdzić usunięcia wszystkich wybranych danych. Spróbuj ponownie.'
  } finally {
    saving.value = false
  }
}

async function exportHistory() {
  if (saving.value) return
  const scope = props.scope
  saving.value = true
  error.value = ''
  notice.value = ''
  try {
    const fileParts = ['{"version":1,"trips":[']
    let estimatedBytes = 0
    let first = true
    const range = retainedWindow()
    let next: string | undefined
    do {
      const result = await historyAction('list', { ...range, cursor: next })
      for (const item of result.trips) {
        if (!alive || !active || scope !== props.scope || document.hidden) return
        const trip = readTrip(item)
        if (!trip) continue
        const encoded = JSON.stringify(trip)
        estimatedBytes += encoded.length * 2
        if (estimatedBytes > 64 * 1024 * 1024) throw new Error('history_export_limit')
        fileParts.push(first ? encoded : ',' + encoded)
        first = false
      }
      next = result.nextCursor ?? undefined
    } while (next)
    if (!alive || !active || scope !== props.scope || document.hidden) return
    const file = new File([...fileParts, ']}'], 'duonest-historia-lokalizacji.json', { type: 'application/json' })
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] })
    } else {
      const url = URL.createObjectURL(file)
      const link = document.createElement('a')
      link.href = url
      link.download = file.name
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    }
  } catch (reason) {
    if (scope === props.scope && (reason as Error).name !== 'AbortError') error.value = 'Nie udało się wyeksportować historii.'
  } finally {
    saving.value = false
  }
}

function refreshVisibleHistory() {
  if (!alive || !active || !props.visible) return
  const previousDay = today.value
  today.value = dayInput(new Date())
  if (day.value === previousDay && previousDay !== today.value) {
    day.value = today.value
    // The day watcher reloads the list or summary.
    return
  }
  if (settings.value || selectedTrip.value || saving.value) return
  if (summaryOpen.value) void loadPeriod()
  else void loadList()
}
function activeChanged(isActive: boolean) {
  active = isActive
  if (!isActive) clearData()
  else if (settings.value) void loadStatus().catch(() => {})
  else refreshVisibleHistory()
}
watch(viewing, () => {
  notice.value = ''
  activity.value = ''
  void loadList()
})
watch(day, () => {
  if (selectedTrip.value || settings.value || !props.visible) return
  if (summaryOpen.value) void loadPeriod()
  else void loadList()
})
watch(period, () => { if (summaryOpen.value) void loadPeriod() })
watch(() => props.visible, visible => { if (visible) refreshVisibleHistory() })
watch(() => props.visible && Boolean(detail.value), visible => emit('tripVisible', visible), { flush: 'sync' })
watch([subviewOpen, detail], async ([open], [wasOpen]) => {
  if (!props.embedded || !props.visible) return
  if (open) {
    if (!wasOpen) {
      emit('expand')
      await nextTick()
      if (!props.visible || !subviewOpen.value) return
      embeddedBack.value?.focus({ preventScroll: true })
    }
    embeddedBack.value?.parentElement?.scrollIntoView({ block: 'start' })
  } else if (wasOpen) historyRoot.value?.focus()
}, { flush: 'post' })
watch(() => props.scope, () => {
  clearData()
  emit('close')
}, { flush: 'sync' })
onMounted(() => {
  void loadStatus().catch(() => {})
  refreshVisibleHistory()
  window.addEventListener('online', refreshVisibleHistory)
  void App.addListener('appStateChange', ({ isActive }) => activeChanged(isActive)).then(handle => {
    if (!alive) void handle.remove()
    else appListener = handle
  }).catch(() => {})
})
onBeforeUnmount(() => {
  alive = false
  window.removeEventListener('online', refreshVisibleHistory)
  clearData()
  void appListener?.remove()
})
</script>

<template>
  <div ref="historyRoot" class="history-screen" :class="{ 'history-screen--embedded': embedded }"
    :tabindex="embedded ? -1 : undefined" :role="embedded ? 'region' : undefined" :aria-labelledby="embedded ? titleId : undefined">
    <header v-if="!embedded" class="history-header">
      <button type="button" class="history-icon" :aria-label="settings || selectedTrip || summaryOpen ? 'Wróć do historii' : 'Wróć do mapy'" @click="back">
        <ion-icon :icon="chevronBackOutline" aria-hidden="true" />
      </button>
      <h2 :id="titleId">{{ panelTitle }}</h2>
      <button v-if="!settings && !selectedTrip && !summaryOpen && viewing === 'self'" type="button" class="history-icon" aria-label="Prywatność historii" @click="showSettings">
        <ion-icon :icon="lockClosedOutline" aria-hidden="true" />
      </button>
    </header>
    <header v-else-if="subviewOpen" class="history-inline-header">
      <button ref="embeddedBack" type="button" class="history-icon" aria-label="Wróć do listy podróży" @click="back">
        <ion-icon :icon="chevronBackOutline" aria-hidden="true" />
      </button>
      <h4>{{ panelTitle }}</h4>
    </header>
    <div v-if="error" class="history-error">
      <span class="history-error-icon"><ion-icon :icon="alertCircleOutline" aria-hidden="true" /></span>
      <div class="history-error-copy" role="status">
        <strong>{{ errorMessage.title }}</strong>
        <p v-if="errorMessage.description">{{ errorMessage.description }}</p>
      </div>
      <button v-if="errorMessage.retry" type="button" class="dn-button-secondary history-retry" @click="errorMessage.retry()">
        <ion-icon :icon="refreshOutline" aria-hidden="true" /> Spróbuj ponownie
      </button>
    </div>
    <p v-else-if="notice" class="history-message" role="status">{{ notice }}</p>
    <template v-if="detail">
      <DuoLocationTrip :key="detail.tripId" :trip="detail" :person="displayPerson" :labels="labels" :embedded="embedded" :visible="visible" />
      <div v-if="viewing === 'self'" class="detail-tools">
        <p v-if="readOnly" :id="changesAvailabilityId" class="history-availability">Dostęp do podróży zmienisz w aplikacji DuoNest na telefonie. Tam też możesz ją usunąć.</p>
        <button v-if="canShareTrip" type="button" class="dn-button-secondary" :disabled="saving || readOnly"
          :aria-describedby="readOnly ? changesAvailabilityId : undefined" @click="changeTripShare(!tripShared)">{{ tripShared ? 'Cofnij dostęp' : 'Udostępnij podróż' }}</button>
        <button type="button" class="history-danger" :disabled="saving || readOnly"
          :aria-describedby="readOnly ? changesAvailabilityId : undefined" @click="confirmDelete('trip')">Usuń podróż</button>
      </div>
    </template>
    <div v-else-if="summaryOpen" class="history-scroll period-summary" :aria-busy="loading">
      <div class="period-controls">
        <label>Okres
          <select v-model="period">
            <option value="day">Dzień</option><option value="week">Tydzień</option><option value="month">Miesiąc</option>
          </select>
        </label>
        <label>Data odniesienia <input v-model="day" type="date" :max="today"></label>
      </div>
      <div v-if="loading" class="history-skeleton" role="status" aria-label="Obliczam podsumowanie"><span/><span/><span/></div>
      <template v-else-if="periodSummary">
        <p v-if="!periodSummary.count" class="period-empty">Brak dostępnych pomiarów z podróży rozpoczętych w tym okresie.</p>
        <template v-else>
          <h3>Zarejestrowane podróże</h3>
          <dl class="period-totals">
            <div class="period-distance"><dt>Dystans z pomiarów</dt><dd>{{ periodSummary.distanceMeters ? km(periodSummary.distanceMeters) : 'Brak pomiaru' }}</dd></div>
            <div><dt>Podróże</dt><dd>{{ periodSummary.count }}</dd></div>
            <div><dt>Czas podróży</dt><dd>{{ numberFormat.format(periodSummary.durationSeconds / 3600) }} godz.</dd></div>
            <div v-if="periodSummary.longestMeters"><dt>Najdłuższy zmierzony dystans</dt><dd>{{ km(periodSummary.longestMeters) }}</dd></div>
            <div v-if="periodSummary.averageMeters !== undefined"><dt>Średni zmierzony dystans</dt><dd>{{ km(periodSummary.averageMeters) }}</dd></div>
            <div v-if="periodSummary.gapSeconds"><dt>Przerwy w pomiarach</dt><dd>{{ Math.ceil(periodSummary.gapSeconds / 60) }} min</dd></div>
          </dl>
          <h3 v-if="summaryDays.length">Dystans w dniach z pomiarami</h3>
          <ul v-if="summaryDays.length" class="period-chart">
            <li v-for="[date, distance] in summaryDays" :key="date">
              <span>{{ dayStamp.format(date) }}</span>
              <span class="period-bar" aria-hidden="true"><i :style="{ inlineSize: distance * 100 / maxSummaryDay + '%' }" /></span>
              <strong>{{ km(distance) }}</strong>
            </li>
          </ul>
          <h3 v-if="periodSummary.activities.length">Dystans według aktywności</h3>
          <dl v-if="periodSummary.activities.length" class="period-activities">
            <div v-for="[kind, distance] in periodSummary.activities" :key="kind"><dt>{{ labels[kind as HistoryActivity] ?? 'Podróż' }}</dt><dd>{{ km(distance) }}</dd></div>
          </dl>
        </template>
      </template>
    </div>
    <div v-else-if="settings" class="history-scroll history-privacy">
      <div v-if="loading && !status" class="history-skeleton" role="status" aria-label="Wczytuję ustawienia"><span/><span/><span/></div>
      <template v-else-if="status">
        <section v-if="nativeHistory || embedded || isMobileUiPreview" class="history-preferences">
          <div class="history-preference-title">
            <h3>Rejestrowanie podróży</h3>
            <span v-if="deviceActive && status.recording && !device.suspended && device.state !== 'storageUnavailable'" class="history-recording">Włączone</span>
          </div>
          <p v-if="!canRecord" class="history-preference-note">W tej wersji możesz przeglądać zapisane podróże.</p>
          <template v-else>
            <p>Po włączeniu DuoNest zapisuje Twoje podróże także w tle, przy wygaszonym ekranie.</p>
            <p v-if="status.recording && device.state === 'storageUnavailable'" role="status">Rejestrowanie wstrzymane. Telefon spróbuje wznowić je, gdy będzie mógł zapisywać lub zsynchronizować dane.</p>
            <p v-else-if="status.recording && device.suspended" role="status">Rejestrowanie wstrzymane. Sprawdź, czy telefon zezwala na lokalizację w tle.</p>
            <p v-else-if="deviceActive && status.recording" role="status">Rejestrowanie jest włączone na tym urządzeniu.<template v-if="device.state === 'lowPower'"> Tryb oszczędzania energii ogranicza liczbę odczytów.</template></p>
            <p v-else-if="canResume" role="status">Telefon przerwał rejestrowanie. Wznów zapisywanie, aby zachować oczekujące podróże.</p>
            <p v-else-if="status.recording" role="status">Historia jest aktywna na innym urządzeniu lub ten telefon wymaga ponownego włączenia. Włączenie tutaj zakończy poprzednią sesję.</p>
            <p v-if="!status.available">Nowe sesje rejestrowania są obecnie niedostępne.</p>
          </template>
          <label v-if="(canRecord || isMobileUiPreview) && !deviceActive && !canResume">Dokładność rejestrowania
            <select v-model="profile" :disabled="saving || !canRecord">
              <option value="economy">Oszczędna</option>
              <option value="balanced">Zrównoważona</option>
              <option value="precise">Wysoka</option>
            </select>
            <small>{{ { economy: 'Rzadsze odczyty oszczędzają energię i mogą pomijać krótkie odcinki.', balanced: 'Pomiar dostosowuje się do ruchu i dostępnej baterii.', precise: 'Częstsze odczyty mogą zwiększyć zużycie baterii.' }[profile] }}</small>
          </label>
          <div class="history-preference-actions">
            <button v-if="canResume" type="button" class="dn-button-primary" :disabled="saving" @click="save('resume')">Wznów rejestrowanie</button>
            <button v-else-if="(isMobileUiPreview || (canRecord && status.available)) && !(deviceActive && status.recording)" type="button" class="dn-button-primary"
              :disabled="saving || !canRecord" @click="save('start')">Włącz rejestrowanie podróży</button>
            <button v-if="nativeHistory && (status.recording || deviceActive)" type="button" class="dn-button-secondary" :disabled="saving"
              @click="save('stop')">Zatrzymaj rejestrowanie</button>
            <button v-if="canRecord || isMobileUiPreview" type="button" class="dn-button-secondary" :disabled="!canRecord" @click="openHistoryLocationSettings">Otwórz ustawienia telefonu</button>
          </div>
          <small v-if="status.recording && status.expiresAt > 0">Sesja ważna do {{ new Date(status.expiresAt).toLocaleString('pl-PL') }}.</small>
        </section>
        <p v-else class="history-preferences">Rejestrowanie podróży możesz włączyć na telefonie.</p>
        <form class="history-preferences" @submit.prevent="save('privacy')">
          <h3>Dostęp i przechowywanie</h3>
          <p v-if="readOnly" :id="changesAvailabilityId" class="history-preference-note">Dostęp i okres przechowywania zmienisz w aplikacji DuoNest na telefonie.</p>
          <p v-else>Zsynchronizowana historia jest dostępna po zalogowaniu się na konto.</p>
          <label v-if="partner" class="history-sharing-choice">
            <input v-model="shareHistory" type="checkbox" :disabled="saving || readOnly" :aria-describedby="readOnly ? changesAvailabilityId : undefined">
            <span>Udostępniaj historię drugiej osobie<small>Obejmuje wszystkie zapisane trasy, czasy przejazdu i statystyki.</small></span>
          </label>
          <label>Przechowywanie historii
            <select v-model.number="retentionDays" :disabled="saving || readOnly" :aria-describedby="readOnly ? changesAvailabilityId : undefined">
              <option :value="7">7 dni</option><option :value="30">30 dni</option><option :value="90">90 dni</option>
            </select>
          </label>
          <button type="submit" class="dn-button-primary" :disabled="saving || readOnly" :aria-describedby="readOnly ? changesAvailabilityId : undefined">Zapisz ustawienia</button>
        </form>
        <section class="history-preferences">
          <h3>Twoje dane</h3>
          <p v-if="status.hasLegacyHistory">Podróże zapisane w poprzednim trybie nie są dostępne w tym widoku ani w eksporcie. Możesz je usunąć razem z pozostałą historią.</p>
          <p v-if="readOnly" :id="deleteAvailabilityId">Historię możesz usunąć w aplikacji DuoNest na telefonie.</p>
          <div class="history-preference-actions">
            <button type="button" class="dn-button-secondary" :disabled="saving" @click="exportHistory">{{ saving ? 'Przetwarzanie…' : 'Eksportuj moją historię' }}</button>
            <button type="button" class="history-danger" :disabled="saving || readOnly"
              :aria-describedby="readOnly ? deleteAvailabilityId : undefined" @click="confirmDelete('all')">Usuń całą moją historię</button>
          </div>
        </section>
      </template>
    </div>
    <div v-else class="history-scroll" :aria-busy="loading">
      <div v-if="!selectedTrip" class="history-filters">
        <div v-if="partner" class="history-people" role="group" aria-label="Czyje podróże">
          <button type="button" :aria-pressed="viewing === 'self'" @click="viewing = 'self'">Moje podróże</button>
          <button type="button" :aria-pressed="viewing === 'partner'" @click="viewing = 'partner'">{{ partner.name }}</button>
        </div>
        <div class="history-actions">
          <button type="button" class="dn-button-secondary period-open" @click="showSummary">
            <ion-icon :icon="barChartOutline" aria-hidden="true" />
            <span>{{ embedded ? 'Podsumowanie' : 'Zobacz podsumowanie' }}</span>
            <ion-icon v-if="!embedded" :icon="chevronForwardOutline" aria-hidden="true" />
          </button>
          <button v-if="embedded && viewing === 'self'" type="button" class="dn-button-secondary period-open" @click="showSettings">
            <ion-icon :icon="lockClosedOutline" aria-hidden="true" />
            <span>Prywatność historii</span>
          </button>
        </div>
        <div class="history-day">
          <button type="button" class="history-icon" aria-label="Poprzedni dzień" @click="setDay(-1)"><ion-icon :icon="chevronBackOutline" aria-hidden="true" /></button>
          <label>
            <span v-if="!embedded">{{ dayLabel }}</span>
            <input v-model="day" type="date" :max="today" aria-label="Wybierz dzień" @change="day ||= today">
          </label>
          <button type="button" class="history-icon" aria-label="Następny dzień" :disabled="day >= today" @click="setDay(1)"><ion-icon :icon="chevronForwardOutline" aria-hidden="true" /></button>
        </div>
        <label class="history-activity">Aktywność
          <select v-model="activity">
            <option value="">Wszystkie podróże</option>
            <option v-for="(label, kind) in labels" :key="kind" :value="kind">{{ label }}</option>
          </select>
        </label>
      </div>
      <p v-if="viewing === 'self' && status?.hasLegacyHistory" class="history-message">Podróże zapisane w poprzednim trybie nie są wyświetlane.</p>
      <div v-if="loading && !trips.length || selectedTrip" class="history-skeleton" role="status" aria-label="Wczytuję podróże"><span/><span/><span/></div>
      <div v-else-if="!error && !trips.length" class="history-empty">
        <DuoNestIcon v-if="!embedded" name="location" tile />
        <h3>{{ viewing === 'partner' ? 'Brak udostępnionych podróży' : 'Brak zarejestrowanych podróży' }}</h3>
        <p v-if="viewing === 'partner'">Podróże pojawiają się tutaj po zakończeniu i synchronizacji z telefonu.</p>
        <p v-else>{{ canRecord ? 'Wybierz inny dzień lub włącz rejestrowanie podróży w ustawieniach.' : 'Wybierz inny dzień.' }}</p>
        <button type="button" class="dn-button-secondary history-retry" @click="refreshVisibleHistory">
          <ion-icon :icon="refreshOutline" aria-hidden="true" /> Sprawdź ponownie
        </button>
      </div>
      <template v-else>
        <div v-if="!cursor && trips.length" class="history-total">{{ trips.length }}<template v-if="dailyDistance"> · {{ km(dailyDistance) }} z pomiarów</template></div>
        <p v-if="trips.length && !filteredTrips.length" class="history-empty">Brak podróży pasujących do filtra.</p>
        <ol v-if="filteredTrips.length" class="history-timeline">
          <li v-for="trip in filteredTrips" :key="trip.tripId">
            <button type="button" class="history-trip" @click="openTrip(trip.tripId)">
              <span class="history-trip-icon"><ion-icon :icon="icons[trip.activity] ?? helpCircleOutline" aria-hidden="true" /></span>
              <span class="history-trip-copy">
                <small>{{ timeFormat.format(trip.startedAt) }}–{{ timeFormat.format(trip.endedAt) }}</small>
                <strong>{{ labels[trip.activity] ?? labels.unknown }}</strong>
                <span><template v-if="trip.distanceMeters">{{ km(trip.distanceMeters) }} · </template>{{ tripMinutes(trip) }} min<template v-if="trip.gapSeconds"> · przerwy w pomiarach</template></span>
              </span>
              <svg v-if="trip.thumbnail" class="history-trip-route" viewBox="0 0 48 48" aria-hidden="true">
                <path :d="trip.thumbnail" />
              </svg>
              <ion-icon :icon="chevronForwardOutline" aria-hidden="true" />
            </button>
          </li>
        </ol>
        <button v-if="cursor" type="button" class="dn-button-secondary history-more" :disabled="loading" @click="loadList(true)">{{ loading ? 'Wczytuję…' : 'Wczytaj więcej' }}</button>
        <template v-if="trips.length && viewing === 'self'">
          <p v-if="readOnly" :id="changesAvailabilityId" class="history-availability">Podróże z wybranego dnia usuniesz w aplikacji DuoNest na telefonie.</p>
          <button type="button" class="history-danger" :disabled="saving || readOnly"
            :aria-describedby="readOnly ? changesAvailabilityId : undefined" @click="confirmDelete('day')">Usuń podróże z tego dnia</button>
        </template>
      </template>
    </div>
  </div>
</template>

<style scoped>
.history-screen { position: absolute; inset: 0; z-index: 620; display: flex; flex-direction: column; isolation: isolate; background: var(--dn-bg); color: var(--dn-ink); }
.history-screen--embedded { position: static; display: block; background: transparent; }
.history-screen--embedded .history-scroll { overflow: visible; padding: 0; background: transparent; }
.history-screen--embedded .history-message { border: 1px solid var(--location-glass-edge); border-radius: 12px; background: var(--location-glass-control); }
.history-screen--embedded .detail-tools { padding: 10px 0 0; background: transparent; }
.history-inline-header { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
.history-inline-header h4 { margin: 0; font-size: 1.125rem; font-weight: 750; }
.history-inline-header .history-icon { background: var(--location-glass-control); border-color: var(--location-glass-edge); }
.history-screen .dn-button-primary { --dn-button-surface: var(--dn-ink); --dn-button-ink: var(--dn-bg); }
.history-screen .dn-button-secondary { --dn-button-surface: var(--dn-bg); border: 1px solid var(--dn-line); }
.history-header { display: grid; grid-template-columns: 44px minmax(0, 1fr) 44px; align-items: center; gap: 8px; padding: calc(var(--location-controls-safe-top, env(safe-area-inset-top)) + 6px) max(env(safe-area-inset-right), 12px) 7px max(env(safe-area-inset-left), 12px); border-bottom: 1px solid var(--dn-line); background: var(--dn-bg); }
.history-header h2 { margin: 0; text-align: center; font: 600 clamp(1.25rem, 5vw, 1.65rem)/1.1 var(--dn-serif); }
.history-icon { min-width: 44px; min-height: 44px; display: grid; place-items: center; border: 1px solid var(--dn-line); border-radius: 50%; color: var(--dn-ink); background: var(--dn-canvas); font-size: 19px; }
.history-icon:disabled { opacity: .42; }
.history-scroll { min-height: 0; flex: 1; overflow: auto; overscroll-behavior: contain; background: var(--dn-bg); padding: 18px max(16px, calc((100% - 680px) / 2)) max(24px, env(safe-area-inset-bottom)); }
.history-filters { display: grid; gap: 14px; }
.history-people { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; background: var(--dn-canvas); padding: 4px; border: 1px solid var(--dn-line); border-radius: 22px; }
.history-people button { min-height: 44px; padding: 8px; border: 0; border-radius: 18px; background: transparent; color: var(--dn-ink); overflow-wrap: anywhere; }
.history-people button[aria-pressed="true"] { background: var(--dn-ink); color: var(--dn-bg); font-weight: 600; }
.history-preferences .history-sharing-choice { display: flex; align-items: flex-start; gap: 11px; }
.history-sharing-choice input { inline-size: 20px; block-size: 20px; flex: 0 0 auto; accent-color: var(--dn-ink); }
.history-sharing-choice small { display: block; margin-top: 4px; }
.period-open { width: 100%; justify-content: start; gap: 10px; min-height: 48px; padding: 8px 12px; border-radius: 15px; }
.history-screen .period-open { --dn-button-surface: var(--dn-canvas); }
.period-open span { flex: 1; text-align: start; }
.period-open ion-icon { font-size: 18px; }
.period-controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(128px, 1fr)); gap: 10px; margin-block-end: 20px; }
.period-controls label { display: grid; gap: 4px; min-width: 0; }
.period-controls :is(select, input) { min-height: 42px; padding: 4px 8px; }
.period-summary h3 { margin: 20px 0 8px; font-size: 1rem; }
.period-totals { display: grid; grid-template-columns: repeat(auto-fit, minmax(114px, 1fr)); gap: 8px; }
.period-totals div { padding: 10px 12px; border: 1px solid var(--dn-line); border-radius: 14px; }
.period-totals .period-distance { grid-column: 1 / -1; padding: 14px; background: var(--dn-canvas); }
.period-distance dd { font: 600 1.65rem/1.2 var(--dn-serif); }
.period-activities div { border-block-start: 1px solid var(--dn-line); padding-block: 8px; }
.period-summary dd { margin: 0; font-weight: 700; }
.period-summary dt { color: var(--dn-muted); }
.period-activities div { display: flex; justify-content: space-between; gap: 12px; }
.period-chart { padding: 0; list-style: none; }
.period-chart li { display: grid; align-items: center; grid-template-columns: 58px minmax(35px, 1fr) max-content; gap: 8px; padding-block: 4px; }
.period-bar { display: block; block-size: 8px; border-radius: 999px; background: var(--dn-canvas); overflow: hidden; }
.period-bar i { display: block; block-size: 100%; background: var(--dn-ink); border-radius: inherit; }
.history-day { display: flex; align-items: center; justify-content: space-between; gap: 8px; text-align: center; }
.history-day label { flex: 1; min-width: 0; display: grid; justify-items: center; gap: 4px; font: 600 1.4rem/1.1 var(--dn-serif); }
.history-day input { font: 500 .9rem/1.2 var(--dn-sans, system-ui); padding: 4px 10px; min-height: 44px; }
select, .history-day input { max-width: 100%; color: var(--dn-ink); border: 1px solid var(--dn-line); border-radius: 12px; background: var(--dn-canvas); }
select { min-height: 44px; padding: 5px 10px; }
.history-activity { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.history-empty { display: grid; justify-items: start; gap: 8px; margin: 18px 0 0; padding: 16px; border: 1px solid var(--dn-line); border-radius: 17px; background: var(--dn-canvas); }
.history-empty h3, .history-preferences h3 { margin: 0; font: 600 1.45rem/1.15 var(--dn-serif); }
.history-empty p, .history-preferences p, .history-preferences small { color: var(--dn-muted); margin: 0; line-height: 1.45; }
.history-total { padding: 18px 0 10px; color: var(--dn-muted); font-size: .85rem; }
.history-timeline { display: grid; gap: 8px; list-style: none; padding: 0; margin: 8px 0; }
.history-trip { --dn-button-surface: var(--dn-bg); display: flex; align-items: center; text-align: left; gap: 10px; width: 100%; min-height: 78px; padding: 10px; border: 1px solid var(--dn-line); border-radius: 17px; color: var(--dn-ink); }
.history-trip:hover { --dn-button-surface: var(--dn-canvas); }
.history-trip-route { flex: 0 0 48px; height: 48px; border-radius: 12px; background: var(--dn-canvas); }
.history-trip-route path { fill: none; stroke: var(--dn-ink); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
.history-trip-icon { display: grid; place-items: center; flex: 0 0 43px; aspect-ratio: 1; border-radius: 50%; background: var(--dn-cream); color: var(--dn-cream-ink); font-size: 20px; }
.history-trip-copy { flex: 1; min-width: 0; display: grid; gap: 3px; }
.history-trip-copy span, .history-trip-copy small { color: var(--dn-muted); font-size: .83rem; }
.history-trip-copy small { font-variant-numeric: tabular-nums; }
.history-more { margin-top: 12px; width: 100%; }
.history-message { background: var(--dn-cream); color: var(--dn-cream-ink); padding: 10px 16px; font-size: .87rem; }
.history-error {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: start;
  gap: 8px 11px;
  margin: 10px max(16px, calc((100% - 680px) / 2));
  padding: 12px;
  border: 1px solid var(--dn-line);
  border-radius: 14px;
  background: var(--dn-canvas);
}
.history-screen--embedded .history-error { margin: 0 0 10px; }
.history-error-icon {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: var(--dn-bg);
  color: var(--dn-danger);
  font-size: 21px;
}
.history-error-copy { padding-top: 1px; font-size: .9rem; line-height: 1.4; }
.history-error-copy strong { font-weight: 750; }
.history-error-copy p { margin: 3px 0 0; color: var(--dn-muted); font-size: .8125rem; }
.history-screen .history-retry {
  display: inline-flex;
  align-items: center;
  justify-self: start;
  gap: 7px;
  min-height: 44px;
  padding: 5px 12px;
  font-size: .8125rem;
}
.history-error .history-retry { grid-column: 2; }
.history-skeleton { display: grid; gap: 10px; margin-top: 16px; }
.history-skeleton span { height: 54px; border-radius: 12px; background: var(--dn-soft); }
.history-preferences { display: grid; justify-items: start; gap: 12px; padding: 14px; margin-block-end: 10px; border: 1px solid var(--dn-line); border-radius: 18px; }
.history-preferences:first-child { background: var(--dn-canvas); }
.history-preferences select { width: 100%; background: var(--dn-bg); }
.history-preference-title { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.history-recording { padding: 4px 9px; border-radius: 999px; color: #295142; background: #e7f1ea; font-size: .75rem; font-weight: 650; }
.history-preferences label { display: grid; gap: 4px; }
.history-preference-actions { display: contents; }
.detail-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 8px max(16px, calc((100% - 660px) / 2)) max(8px, env(safe-area-inset-bottom)); background: var(--dn-bg); border-top: 1px solid var(--dn-line); }
.history-danger { --dn-button-surface: transparent; --dn-button-ink: var(--dn-danger); min-height: 44px; color: var(--dn-danger); padding: 2px 6px; border: 0; background: transparent; text-align: start; }
.history-screen--embedded .history-filters { gap: 8px; }
.history-screen--embedded .history-people {
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--location-glass-edge);
  border-radius: 24px;
  background: var(--location-glass-control);
}
.history-screen--embedded .history-people button {
  border: 1px solid transparent;
  border-radius: 20px;
  font-size: .875rem;
  font-weight: 650;
}
.history-screen--embedded .history-people button[aria-pressed="true"] {
  border-color: var(--location-glass-edge);
  background: var(--dn-cream);
  color: var(--dn-ink);
  font-weight: 750;
}
.history-screen--embedded .history-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.history-screen--embedded .history-actions .period-open {
  width: auto;
  flex: 1 1 auto;
  justify-content: center;
  min-height: 44px;
  padding: 4px 10px;
  gap: 6px;
  border: 1px solid var(--location-glass-edge);
  border-radius: 999px;
  background: var(--location-glass-control);
  font-size: .8125rem;
}
.history-screen--embedded .period-open span { flex: initial; }
.history-screen--embedded .period-open ion-icon { font-size: 1rem; }
.history-screen--embedded .history-day {
  gap: 2px;
  border: 1px solid var(--location-glass-edge);
  border-radius: 16px;
  background: var(--location-glass-control);
}
.history-screen--embedded .history-day .history-icon {
  height: 44px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  font-size: 1rem;
}
.history-screen--embedded .history-day input {
  width: min(100%, 10rem);
  min-width: 0;
  padding: 4px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  font-size: .9375rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.history-screen--embedded .history-activity { gap: 8px; color: var(--location-glass-muted); font-size: .8125rem; }
.history-screen--embedded .history-activity select {
  min-width: 0;
  max-width: 72%;
  background: var(--location-glass-control);
  font-size: .875rem;
}
.history-screen--embedded :is(input[type="date"], select):focus-visible {
  outline: 2px solid var(--dn-ink);
  outline-offset: -2px;
}
@media (hover: hover) {
  .history-screen--embedded .history-actions .period-open:hover,
  .history-screen--embedded .history-day .history-icon:hover:not(:disabled),
  .history-screen--embedded .history-people button[aria-pressed="false"]:hover { background: var(--dn-canvas); }
}
.history-screen--embedded .dn-button-primary { background: var(--dn-ink); color: var(--dn-bg); }
.history-screen--embedded .dn-button-secondary { background: var(--location-glass-control); border-color: var(--location-glass-edge); }
.history-screen--embedded :is(.history-empty, .history-preferences) p { color: var(--location-glass-muted); font-size: .8125rem; }
.history-screen--embedded .dn-button-secondary:hover:not(:disabled) { background: var(--dn-soft); }
.history-screen--embedded :is(.dn-button-primary, .dn-button-secondary):disabled {
  background: var(--dn-canvas);
  color: var(--dn-muted);
  opacity: 1;
  cursor: default;
}
.history-screen--embedded .history-danger:disabled { color: var(--dn-muted); padding-inline: 0; cursor: default; }
.history-availability { flex-basis: 100%; margin: 0; color: var(--dn-muted); font-size: .8125rem; line-height: 1.45; }
.history-screen--embedded .history-empty {
  gap: 4px;
  margin: 12px 0 0;
  padding: 12px;
  border: 1px solid var(--location-glass-edge);
  border-radius: 16px;
  background: var(--location-glass-control);
  color: var(--location-glass-muted);
  font-size: .875rem;
}
.history-screen--embedded .history-empty h3 { color: var(--dn-ink); font: 750 .9375rem/1.35 var(--dn-sans, system-ui); }
.history-screen--embedded .history-total { padding: 10px 0 4px; }
.history-screen--embedded .history-timeline {
  gap: 0;
  margin-bottom: 4px;
  overflow: hidden;
  border: 1px solid var(--location-glass-edge);
  border-radius: 18px;
  background: var(--location-glass-control);
}
.history-screen--embedded .history-timeline li + li { border-top: 1px solid var(--location-glass-edge); }
.history-screen--embedded .history-trip { min-height: 66px; padding: 9px 11px; border: 0; border-radius: 0; background: transparent; }
.history-screen--embedded .history-trip-route { flex-basis: 40px; height: 40px; }
.history-screen--embedded .history-trip-icon { flex-basis: 36px; font-size: 18px; }
@media (hover: hover) {
  .history-screen--embedded .history-trip:hover { background: var(--dn-canvas); }
}
.history-screen--embedded .period-controls {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 116px), 1fr));
  margin-bottom: 14px;
}
.history-screen--embedded .period-controls label,
.history-screen--embedded .history-preferences label { font-size: .8125rem; font-weight: 650; }
.history-screen--embedded .period-controls :is(select, input),
.history-screen--embedded .history-preferences select {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  border: 1px solid var(--location-glass-edge);
  border-radius: 12px;
  color: var(--dn-ink);
  background: var(--location-glass-control);
  font-size: .875rem;
  font-weight: 500;
}
.history-screen--embedded .period-summary h3 { margin: 16px 0 8px; font-size: .9375rem; font-weight: 750; }
.history-screen--embedded .period-totals { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 12px; margin: 0; font-size: .875rem; }
.history-screen--embedded .period-totals > div {
  padding: 8px 2px;
  border: 0;
  border-bottom: 1px solid var(--dn-line);
  border-radius: 0;
}
.history-screen--embedded .period-totals > .period-distance {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 12px;
  padding: 12px;
  border-bottom: 0;
  border-radius: 16px;
  background: var(--location-glass-control);
}
.history-screen--embedded .period-distance dt { color: var(--dn-ink); font-weight: 700; }
.history-screen--embedded .period-distance dd { margin: 0; font: 800 1.75rem/1.1 var(--dn-sans, system-ui); }
.history-screen--embedded .period-summary :is(dd, .period-chart strong) { font-variant-numeric: tabular-nums; }
.history-screen--embedded :is(.period-chart, .period-activities) { margin: 0; font-size: .8125rem; }
.history-screen--embedded .period-chart li { grid-template-columns: 2.85rem minmax(0, 1fr) max-content; }
.history-screen--embedded .period-chart li > span:first-child,
.history-screen--embedded .period-empty { color: var(--dn-muted); }
.history-screen--embedded .period-activities dd { text-align: end; }
.history-screen--embedded .period-empty {
  margin: 0;
  padding: 10px 0 0;
  border-top: 1px solid var(--dn-line);
  font-size: .875rem;
  line-height: 1.45;
}
.history-screen--embedded .history-preferences {
  padding: 12px;
  margin: 0 0 8px;
  border: 1px solid var(--location-glass-edge);
  border-radius: 16px;
  background: var(--location-glass-control);
  gap: 8px;
  font-size: .875rem;
}
.history-screen--embedded .history-preferences h3 { font: 750 .9375rem/1.35 var(--dn-sans, system-ui); }
.history-screen--embedded .history-preference-note { padding: 8px 10px; border-radius: 10px; background: var(--dn-canvas); }
.history-screen--embedded .history-preferences label { width: min(100%, 18rem); }
.history-screen--embedded .history-preferences label small { font-size: .75rem; font-weight: 500; }
.history-screen--embedded .history-sharing-choice {
  width: 100%;
  padding: 10px;
  border: 1px solid var(--dn-line);
  border-radius: 12px;
}
.history-screen--embedded .history-sharing-choice input { margin-top: 0; }
.history-screen--embedded .history-preferences :is(button, .history-preference-actions) { max-width: 100%; }
.history-screen--embedded .history-preferences button {
  min-height: 44px;
  padding-inline: 12px;
  border-radius: 10px;
  font-size: .8125rem;
  line-height: 1.3;
}
.history-screen--embedded .history-preference-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.history-screen--embedded .history-privacy .history-danger:disabled { background: transparent; }
</style>
