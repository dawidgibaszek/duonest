<script setup lang="ts">
import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { alertCircleOutline, barChartOutline, bicycleOutline, calendarOutline, carOutline, chevronBackOutline, chevronForwardOutline, downloadOutline, ellipseOutline, footstepsOutline, helpCircleOutline, lockClosedOutline, navigateOutline, refreshOutline, settingsOutline, trashOutline, walkOutline } from 'ionicons/icons'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { isNativeHistory, locationHistoryApi, nativeHistoryStatus, resumeLocationHistory, startLocationHistory, stopLocationHistory, type StoredLocationTrip, type HistoryActivity, type LocationHistoryStatus, type LocationTrip, type LocationTripSummary, type NativeHistoryStatus } from '~/composables/useDuoLocationHistory'
import { androidBackgroundLocationDisclosure, backgroundLocationAvailable, nativeLocation } from '~/composables/useDuoLocation'
import { useConfirm } from '~/composables/useConfirm'
import { parseTripUpload, processLocationTrip } from '../shared/locationTrip'
import { historyDistance as km, historyDuration as duration, historyThumbnailPath } from '~/utils/duoHistoryReplay'
import { isMobileUiPreview } from '~/utils/mobileUiPreview'
import { locationPeriodBounds, summarizeLocationTrips, type LocationPeriod } from '../shared/locationSummary'
import type { DuoMapPin } from '~/utils/duoMapPin'

const props = withDefaults(defineProps<{
  person: Omit<DuoMapPin, 'latitude' | 'longitude'>
  partner?: Omit<DuoMapPin, 'latitude' | 'longitude'>
  scope: string
  titleId: string
  embedded?: boolean
  settingsTab?: boolean
  visible?: boolean
  readOnly?: boolean
}>(), { visible: true })
const emit = defineEmits<{ close: []; expand: []; openSettings: []; tripVisible: [visible: boolean] }>()
const { confirm } = useConfirm()
const changesAvailabilityId = useId()
const deleteAvailabilityId = useId()
const retentionGroup = useId()
const labels: Record<HistoryActivity, string> = {
  stationary: 'Postój', walking: 'Spacer', running: 'Bieg', cycling: 'Rower', vehicle: 'Podróż pojazdem', unknown: 'Podróż'
}
const icons = { stationary: ellipseOutline, walking: walkOutline, running: footstepsOutline, cycling: bicycleOutline, vehicle: carOutline, unknown: helpCircleOutline }
const dateFormat = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'long', weekday: 'long' })
const timeFormat = new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit' })
const tripSeconds = (trip: LocationTripSummary) => (trip.endedAt - trip.startedAt) / 1000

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
const standaloneSettings = ref(false)
const settings = computed(() => props.embedded ? props.settingsTab : standaloneSettings.value)
const summaryOpen = ref(false)
const historyRoot = ref<HTMLElement>()
const embeddedBack = ref<HTMLButtonElement>()
const subviewOpen = computed(() => Boolean(summaryOpen.value || selectedTrip.value))
const panelTitle = computed(() => settings.value ? 'Prywatność historii' : summaryOpen.value ? 'Podsumowanie' : detail.value ? labels[detail.value.activity] : 'Historia podróży')
const period = ref<LocationPeriod>('week')
const periodSummary = shallowRef<ReturnType<typeof summarizeLocationTrips>>()
const viewing = ref<'self' | 'partner'>('self')
const displayPerson = computed(() => viewing.value === 'partner' && props.partner ? props.partner : props.person)
const shareHistory = ref(false)
const tripShared = ref(false)
const canShareTrip = computed(() => viewing.value === 'self' && !!props.partner && status.value?.shareHistory === false)
const historyAction = (action: 'list' | 'detail', parameters: object, scope = viewing.value) =>
  locationHistoryApi<{ trips: StoredLocationTrip[]; nextCursor?: string; trip?: StoredLocationTrip }>({
    action, scope, ...parameters
  })
const loading = ref(false)
const saving = ref(false)
type HistoryError = { title: string; description?: string; retry?: () => void }
const error = ref<string | HistoryError>('')
const errorMessage = computed<HistoryError>(() => typeof error.value === 'string' ? { title: error.value } : error.value)
const notice = ref('')
const retentionDays = ref<7 | 30 | 90>(30)
const filteredTrips = computed(() => trips.value.filter(trip => !activity.value || trip.activity === activity.value))
const dayLabel = computed(() => {
  const date = new Date((day.value || today.value) + 'T12:00:00')
  const label = dateFormat.format(date)
  return day.value === today.value ? 'Dzisiaj, ' + label.slice(label.indexOf(' ') + 1) : label
})
const dailyDistance = computed(() => filteredTrips.value.reduce((sum, trip) => sum + trip.distanceMeters, 0))
const dailySeconds = computed(() => filteredTrips.value.reduce((sum, trip) => sum + tripSeconds(trip), 0))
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

let supportsCaptureWindow = true
async function listPage(range: { from: number; to: number }, cursor?: string) {
  const query = { ...receiptWindow(range), cursor }
  const scope = props.scope
  const owner = viewing.value
  if (supportsCaptureWindow) {
    try {
      return await historyAction('list', { ...query, capturedFrom: range.from, capturedTo: range.to })
    } catch (reason) {
      // Older API revisions reject additional fields. Keep filtering locally on those servers.
      if (!(reason instanceof Error) || reason.message !== 'location_history_request_invalid' ||
          !alive || !active || scope !== props.scope || owner !== viewing.value) throw reason
      supportsCaptureWindow = false
    }
  }
  return historyAction('list', query)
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

let statusRevision = 0
async function loadStatus() {
  const revision = ++statusRevision
  const scope = props.scope
  const [server, nativeStatus] = await Promise.all([
    locationHistoryApi<LocationHistoryStatus>({ action: 'status' }),
    nativeHistoryStatus().catch(() => ({ active: false }))
  ])
  if (!alive || scope !== props.scope || revision !== statusRevision) return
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
  let next = append ? cursor.value : undefined
  loading.value = true
  error.value = ''
  try {
    const matches: HistoryRow[] = []
    do {
      const result = await listPage({ from, to }, next)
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
      viewing.value === 'self' && props.partner && !props.readOnly
        ? locationHistoryApi<LocationHistoryStatus>({ action: 'status' }).catch(() => undefined)
        : undefined
    ])
    if (!alive || request !== generation) return
    const decoded = readTrip(trip)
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
    const reuseList = !!detail.value && viewing.value === 'self' && trips.value.length > 0
    generation++
    loading.value = false
    notice.value = ''
    error.value = ''
    clearDetail()
    standaloneSettings.value = false
    summaryOpen.value = false
    if (!reuseList) void loadList()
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
      const page = await listPage(range, next)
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
  statusRevision++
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
      ? await startLocationHistory()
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

function showSettings() {
  if (props.embedded) return emit('openSettings')
  standaloneSettings.value = true
  void loadSettings()
}

async function loadSettings() {
  clearData()
  summaryOpen.value = false
  const request = generation
  notice.value = ''
  if (saving.value) return
  loading.value = true
  try { await loadStatus() }
  catch (reason) { if (request === generation) error.value = readError(reason, 'Nie udało się wczytać ustawień historii', loadSettings) }
  finally { if (request === generation) loading.value = false }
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
        const matchingIds: string[] = []
        let next: string | undefined
        do {
          if (!alive || scope !== props.scope || viewing.value !== 'self') return
          const page = await listPage(range, next)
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
      const result = await historyAction('list', { ...range, cursor: next }, 'self')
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
  if (!settings.value && !selectedTrip.value && day.value === previousDay && previousDay !== today.value) {
    day.value = today.value
    // The day watcher reloads the list or summary.
    return
  }
  if (settings.value || selectedTrip.value || saving.value) return
  if (summaryOpen.value) void loadPeriod()
  else void loadList()
}
function activeChanged(isActive: boolean) {
  if (active === isActive) return
  active = isActive
  if (!isActive) clearData()
  else if (settings.value && props.visible && !saving.value) void loadStatus().catch(() => {})
  else refreshVisibleHistory()
}
const visibilityChanged = () => activeChanged(!document.hidden)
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
watch([() => props.visible, () => props.settingsTab], ([visible, preferences], [, wasPreferences]) => {
  if (preferences) {
    if (visible) void loadSettings()
    return
  }
  if (wasPreferences) notice.value = ''
  if (!visible) {
    if (viewing.value === 'partner' || loading.value || wasPreferences) clearData()
  } else if (wasPreferences && saving.value) void loadList()
  else refreshVisibleHistory()
})
watch(() => props.visible && Boolean(detail.value), visible => emit('tripVisible', visible), { flush: 'sync' })
watch([subviewOpen, detail], async ([open], [wasOpen]) => {
  if (!props.embedded || !props.visible || settings.value) return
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
  if (settings.value) void loadSettings()
  else {
    void loadStatus().catch(() => {})
    refreshVisibleHistory()
  }
  window.addEventListener('online', refreshVisibleHistory)
  document.addEventListener('visibilitychange', visibilityChanged)
  void App.addListener('appStateChange', ({ isActive }) => activeChanged(isActive)).then(handle => {
    if (!alive) void handle.remove()
    else appListener = handle
  }).catch(() => {})
})
onBeforeUnmount(() => {
  alive = false
  window.removeEventListener('online', refreshVisibleHistory)
  document.removeEventListener('visibilitychange', visibilityChanged)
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
        <label>Data odniesienia <input v-model="day" type="date" :max="today" @change="day ||= today"></label>
      </div>
      <div v-if="loading" class="history-skeleton" role="status" aria-label="Obliczam podsumowanie"><span/><span/><span/></div>
      <template v-else-if="periodSummary">
        <p v-if="!periodSummary.count" class="period-empty">Brak dostępnych pomiarów z podróży rozpoczętych w tym okresie.</p>
        <template v-else>
          <h3>Zarejestrowane podróże</h3>
          <dl class="period-totals">
            <div class="period-distance"><dt>Dystans z pomiarów</dt><dd>{{ periodSummary.distanceMeters ? km(periodSummary.distanceMeters) : 'Brak pomiaru' }}</dd></div>
            <div><dt>Podróże</dt><dd>{{ periodSummary.count }}</dd></div>
            <div><dt>Czas podróży</dt><dd>{{ duration(periodSummary.durationSeconds) }}</dd></div>
            <div v-if="periodSummary.longestMeters"><dt>Najdłuższa trasa</dt><dd>{{ km(periodSummary.longestMeters) }}</dd></div>
            <div v-if="periodSummary.averageMeters !== undefined"><dt>Średni dystans</dt><dd>{{ km(periodSummary.averageMeters) }}</dd></div>
            <div v-if="periodSummary.gapSeconds"><dt>Przerwy w pomiarach</dt><dd>{{ Math.ceil(periodSummary.gapSeconds / 60) }} min</dd></div>
          </dl>
          <h3 v-if="summaryDays.length">Dystans według dnia</h3>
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
    <div v-else-if="settings" class="history-scroll history-privacy" :aria-busy="loading || saving">
      <div v-if="loading" class="history-skeleton" role="status" aria-label="Wczytuję ustawienia"><span/><span/><span/></div>
      <template v-else-if="status && !errorMessage.retry">
        <section v-if="nativeHistory || embedded || isMobileUiPreview" class="history-preferences">
          <div class="history-preference-title">
            <ion-icon :icon="navigateOutline" aria-hidden="true" />
            <h3>Rejestrowanie</h3>
            <span v-if="!status.recording" class="history-recording">Wyłączone</span>
            <span v-else-if="device.suspended || device.state === 'storageUnavailable' || canResume" class="history-recording">Wstrzymane</span>
            <span v-else class="history-recording is-on">Włączone</span>
          </div>
          <p v-if="!canRecord">Rejestrowaniem podróży zarządzasz w aplikacji na telefonie.</p>
          <template v-else>
            <p>DuoNest zapisuje podróże także przy wygaszonym ekranie. Podczas ruchu częściej sprawdza pozycję, a na postoju ogranicza pomiary.</p>
            <p v-if="status.recording && device.state === 'storageUnavailable'" role="status">Rejestrowanie wstrzymane. Telefon spróbuje wznowić je, gdy będzie mógł zapisywać lub zsynchronizować dane.</p>
            <p v-else-if="status.recording && device.suspended" role="status">Rejestrowanie wstrzymane. Sprawdź, czy telefon zezwala na lokalizację w tle.</p>
            <p v-else-if="deviceActive && status.recording" role="status">Rejestrowanie jest włączone na tym urządzeniu.<template v-if="device.state === 'lowPower'"> Tryb oszczędzania energii ogranicza liczbę odczytów.</template></p>
            <p v-else-if="canResume" role="status">Telefon przerwał rejestrowanie. Wznów zapisywanie, aby zachować oczekujące podróże.</p>
            <p v-else-if="status.recording" role="status">Historia jest aktywna na innym urządzeniu lub ten telefon wymaga ponownego włączenia. Włączenie tutaj zakończy poprzednią sesję.</p>
            <p v-if="!status.available">Nowe sesje rejestrowania są obecnie niedostępne.</p>
          </template>
          <div v-if="canRecord || isMobileUiPreview || (nativeHistory && (status.recording || deviceActive))" class="history-preference-actions">
            <button v-if="canResume" type="button" class="dn-button-primary" :disabled="saving" @click="save('resume')">Wznów rejestrowanie</button>
            <button v-else-if="(isMobileUiPreview || (canRecord && status.available)) && !(deviceActive && status.recording)" type="button" class="dn-button-primary"
              :disabled="saving || !canRecord" @click="save('start')">Włącz rejestrowanie podróży</button>
            <button v-if="nativeHistory && (status.recording || deviceActive)" type="button" class="dn-button-secondary" :disabled="saving"
              @click="save('stop')">Zatrzymaj rejestrowanie</button>
            <button v-if="canRecord || isMobileUiPreview" type="button" class="dn-button-secondary" :disabled="!canRecord || saving" @click="openHistoryLocationSettings">
              <ion-icon :icon="settingsOutline" aria-hidden="true" /> Ustawienia telefonu
            </button>
          </div>
          <small v-if="status.recording && status.expiresAt > 0">Sesja ważna do {{ new Date(status.expiresAt).toLocaleString('pl-PL') }}.</small>
        </section>
        <p v-else class="history-preferences">Rejestrowanie podróży możesz włączyć na telefonie.</p>
        <form class="history-preferences" @submit.prevent="save('privacy')">
          <div class="history-preference-title">
            <ion-icon :icon="lockClosedOutline" aria-hidden="true" />
            <h3>Prywatność historii</h3>
          </div>
          <ion-toggle v-if="partner" class="history-sharing-choice" justify="space-between"
            :checked="shareHistory" :disabled="saving || readOnly" :aria-describedby="readOnly ? changesAvailabilityId : undefined"
            @ionChange="shareHistory = $event.detail.checked">
            <span>Udostępniaj historię drugiej osobie<small>Obejmuje wszystkie zapisane trasy, czasy przejazdu i statystyki.</small></span>
          </ion-toggle>
          <fieldset class="history-retention" :disabled="saving || readOnly" :aria-describedby="readOnly ? changesAvailabilityId : undefined">
            <legend>Przechowywanie historii</legend>
            <div>
              <label v-for="days in [7, 30, 90]" :key="days">
                <input v-model="retentionDays" type="radio" :name="retentionGroup" :value="days">
                <span>{{ days }} dni</span>
              </label>
            </div>
          </fieldset>
          <p v-if="readOnly" :id="changesAvailabilityId">Dostęp i okres przechowywania zmienisz w aplikacji na telefonie.</p>
          <p v-else>Po zalogowaniu na konto masz dostęp do zsynchronizowanej historii.</p>
          <button type="submit" class="dn-button-primary" :disabled="saving || readOnly" :aria-describedby="readOnly ? changesAvailabilityId : undefined">Zapisz ustawienia</button>
        </form>
        <section class="history-preferences history-data">
          <h3>Twoje dane</h3>
          <p v-if="status.hasLegacyHistory">Podróże zapisane w poprzednim trybie nie są dostępne w tym widoku ani w eksporcie. Możesz je usunąć razem z pozostałą historią.</p>
          <button type="button" :disabled="saving" @click="exportHistory">
            <ion-icon :icon="downloadOutline" aria-hidden="true" /> Eksportuj moją historię
          </button>
          <button type="button" class="history-danger" :disabled="saving || readOnly"
            :aria-describedby="readOnly ? deleteAvailabilityId : undefined" @click="confirmDelete('all')">
            <ion-icon :icon="trashOutline" aria-hidden="true" /> Usuń całą moją historię
          </button>
          <p v-if="readOnly" :id="deleteAvailabilityId">Historię możesz usunąć w aplikacji na telefonie.</p>
        </section>
      </template>
    </div>
    <div v-else class="history-scroll" :aria-busy="loading">
      <div v-if="!selectedTrip" class="history-filters">
        <div v-if="partner" class="history-people" role="group" aria-label="Czyje podróże">
          <button type="button" :aria-pressed="viewing === 'self'" @click="viewing = 'self'">Moje podróże</button>
          <button type="button" :aria-pressed="viewing === 'partner'" @click="viewing = 'partner'">{{ partner.name }}</button>
        </div>
        <div class="history-day">
          <button type="button" class="history-icon" aria-label="Poprzedni dzień" @click="setDay(-1)"><ion-icon :icon="chevronBackOutline" aria-hidden="true" /></button>
          <label>
            <span><ion-icon :icon="calendarOutline" aria-hidden="true" />{{ dayLabel }}</span>
            <input v-model="day" type="date" :max="today" aria-label="Wybierz dzień" @change="day ||= today">
          </label>
          <button type="button" class="history-icon" aria-label="Następny dzień" :disabled="day >= today" @click="setDay(1)"><ion-icon :icon="chevronForwardOutline" aria-hidden="true" /></button>
        </div>
        <div class="history-actions">
          <label class="history-activity">
            <select v-model="activity" aria-label="Aktywność">
              <option value="">Wszystkie podróże</option>
              <option v-for="(label, kind) in labels" :key="kind" :value="kind">{{ label }}</option>
            </select>
          </label>
          <button type="button" class="period-open" @click="showSummary">
            <ion-icon :icon="barChartOutline" aria-hidden="true" /> Podsumowanie
          </button>
        </div>
      </div>
      <p v-if="viewing === 'self' && status?.hasLegacyHistory" class="history-message">Podróże zapisane w poprzednim trybie nie są wyświetlane.</p>
      <div v-if="loading && !trips.length || selectedTrip" class="history-skeleton" role="status" aria-label="Wczytuję podróże"><span/><span/><span/></div>
      <div v-else-if="!error && !trips.length" class="history-empty">
        <DuoNestIcon name="location" tile />
        <h3>{{ viewing === 'partner' ? 'Brak udostępnionych podróży' : 'Brak zarejestrowanych podróży' }}</h3>
        <p v-if="viewing === 'partner'">Podróże pojawiają się tutaj po zakończeniu i synchronizacji z telefonu.</p>
        <p v-else-if="deviceActive && status?.recording">Trasa pojawi się po zakończeniu podróży i synchronizacji z telefonu.</p>
        <p v-else>Wybierz inny dzień, aby zobaczyć wcześniejsze podróże.</p>
        <button v-if="viewing === 'self' && canRecord && !status?.recording && !readOnly" type="button" class="dn-button-primary" @click="showSettings">Ustaw rejestrowanie</button>
        <button type="button" class="dn-button-secondary history-retry" @click="refreshVisibleHistory">
          <ion-icon :icon="refreshOutline" aria-hidden="true" /> Sprawdź ponownie
        </button>
      </div>
      <template v-else>
        <dl v-if="!cursor && filteredTrips.length" class="history-total">
          <div><dt>Dystans</dt><dd>{{ dailyDistance ? km(dailyDistance) : '–' }}</dd></div>
          <div><dt>Czas w trasie</dt><dd>{{ duration(dailySeconds) }}</dd></div>
          <div><dt>Podróże</dt><dd>{{ filteredTrips.length }}</dd></div>
        </dl>
        <p v-if="trips.length && !filteredTrips.length" class="history-empty">Brak podróży pasujących do filtra.</p>
        <ol v-if="filteredTrips.length" class="history-timeline">
          <li v-for="trip in filteredTrips" :key="trip.tripId" :data-activity="trip.activity">
            <button type="button" class="history-trip" @click="openTrip(trip.tripId)">
              <span class="history-trip-icon"><ion-icon :icon="icons[trip.activity] ?? helpCircleOutline" aria-hidden="true" /></span>
              <span class="history-trip-copy">
                <strong>{{ labels[trip.activity] ?? labels.unknown }}</strong>
                <small>{{ timeFormat.format(trip.startedAt) }} – {{ timeFormat.format(trip.endedAt) }}</small>
                <span><template v-if="trip.distanceMeters">{{ km(trip.distanceMeters) }} · </template>{{ duration(tripSeconds(trip)) }}</span>
                <small v-if="trip.gapSeconds">Przerwy w pomiarach</small>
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
.history-actions { display: flex; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: 4px 8px; }
.history-activity { min-width: 0; flex: 1 1 9rem; }
.history-activity select { width: 100%; padding-inline: 5px; background: transparent; border: 0; font-size: .875rem; font-weight: 700; }
.period-open { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 44px; margin-inline-start: auto; padding: 6px 10px; border: 0; border-radius: 14px; background: var(--dn-cream); color: var(--dn-ink); font-size: .8125rem; font-weight: 750; }
.period-open ion-icon { font-size: 17px; }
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
.history-day { display: flex; align-items: center; justify-content: space-between; text-align: center; }
.history-day label { flex: 1; position: relative; min-width: 0; display: grid; place-items: center; min-height: 44px; font-size: .9375rem; font-weight: 750; }
.history-day label span { display: flex; align-items: center; gap: 7px; }
.history-day label ion-icon { flex: none; font-size: 1.125rem; }
.history-day input { position: absolute; inset: 0; width: 100%; height: 100%; min-width: 0; opacity: 0; cursor: pointer; }
.history-day input::-webkit-calendar-picker-indicator { position: absolute; inset: 0; width: 100%; height: 100%; cursor: pointer; }
.history-day label:focus-within { outline: 2px solid var(--dn-ink); border-radius: 12px; }
select { max-width: 100%; min-height: 44px; padding: 5px 10px; color: var(--dn-ink); border: 1px solid var(--dn-line); border-radius: 12px; background: var(--dn-canvas); }
.history-empty { display: grid; justify-items: start; gap: 8px; margin: 18px 0 0; padding: 16px; border: 1px solid var(--dn-line); border-radius: 17px; background: var(--dn-canvas); }
.history-empty h3, .history-preferences h3 { margin: 0; font: 600 1.45rem/1.15 var(--dn-serif); }
.history-empty p, .history-preferences p, .history-preferences small { color: var(--dn-muted); margin: 0; line-height: 1.45; }
.history-total {
  display: grid;
  grid-template-columns: 1fr 1.15fr .85fr;
  margin: 12px 0 6px;
  padding: 14px 0;
  background: color-mix(in srgb, var(--dn-cream) 63%, var(--dn-bg));
  border-radius: 18px;
  text-align: center;
}
.history-total div { display: flex; flex-direction: column-reverse; gap: 3px; justify-content: end; padding-inline: 4px; min-width: 0; overflow-wrap: anywhere; }
.history-total div + div { border-inline-start: 1px solid color-mix(in srgb, var(--dn-ink) 12%, transparent); }
.history-total dt { font-size: .75rem; color: var(--location-glass-muted, var(--dn-muted)); }
.history-total dd { margin: 0; font-size: clamp(1rem, 4.7vw, 1.22rem); font-weight: 800; font-variant-numeric: tabular-nums; line-height: 1.2; }
.history-timeline { list-style: none; padding: 0; margin: 4px 0 12px; }
.history-timeline li { position: relative; --route-tone: var(--dn-glyph-rose); }
.history-timeline [data-activity="walking"] { --route-tone: var(--dn-glyph-mint); }
.history-timeline [data-activity="cycling"] { --route-tone: var(--dn-glyph-lilac); }
.history-timeline [data-activity="vehicle"] { --route-tone: var(--dn-glyph-sky); }
.history-timeline [data-activity="running"] { --route-tone: var(--dn-glyph-peach); }
.history-timeline li:not(:last-child)::after {
  content: "";
  position: absolute;
  left: 23px;
  top: calc(50% + 24px);
  height: calc(100% - 48px);
  border-left: 2px dotted var(--dn-accent-press);
  pointer-events: none;
}
.history-trip {
  display: flex;
  align-items: center;
  text-align: left;
  gap: 12px;
  width: 100%;
  min-height: 94px;
  padding: 12px 4px;
  background: transparent;
  border: 0;
  border-radius: 14px;
  color: var(--dn-ink);
}
.history-trip > ion-icon { color: var(--dn-muted); flex: none; }
.history-trip-route { flex: 0 0 62px; width: 62px; height: 62px; border-radius: 16px; background: color-mix(in srgb, var(--route-tone) 7%, var(--dn-bg)); }
.history-trip-route path { fill: none; stroke: color-mix(in srgb, var(--route-tone) 74%, var(--dn-ink)); stroke-width: 2.2; stroke-linejoin: round; stroke-linecap: round; }
.history-trip-icon { display: grid; place-items: center; flex: 0 0 40px; aspect-ratio: 1; border-radius: 50%; background: color-mix(in srgb, var(--route-tone) 14%, var(--dn-bg)); color: color-mix(in srgb, var(--route-tone) 70%, var(--dn-ink)); font-size: 21px; }
.history-trip-copy { flex: 1; min-width: 0; display: grid; gap: 2px; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.history-trip-copy strong { font-size: 1rem; line-height: 1.24; font-weight: 800; }
.history-trip-copy span { font-size: .875rem; font-weight: 650; }
.history-trip-copy small { color: var(--location-glass-muted, var(--dn-muted)); font-size: .8125rem; }
.history-trip:active { background: var(--dn-soft); }
@media (max-width: 365px) {
  .history-trip { gap: 7px; }
  .history-trip-route { flex-basis: 44px; width: 44px; height: 44px; border-radius: 12px; }
  .period-open { flex: 1 1 auto; }
}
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
.history-screen--embedded .history-empty .history-retry { justify-self: center; }
.history-screen--embedded .history-empty {
  gap: 8px;
  justify-items: center;
  text-align: center;
  margin: 12px 0 0;
  padding: 12px;
  border: 1px solid var(--location-glass-edge);
  border-radius: 16px;
  background: var(--location-glass-control);
  color: var(--location-glass-muted);
  font-size: .875rem;
}
.history-screen--embedded .history-empty h3 { color: var(--dn-ink); font: 750 .9375rem/1.35 var(--dn-sans, system-ui); }
@media (hover: hover) {
  .history-trip:hover, .period-open:hover { background: var(--dn-canvas); }
}
.history-screen--embedded .period-controls {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 116px), 1fr));
  margin-bottom: 14px;
}
.history-screen--embedded .period-controls label { font-size: .8125rem; font-weight: 650; }
.history-screen--embedded .period-controls :is(select, input) {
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
.history-privacy { display: grid; align-content: start; gap: 10px; }
.history-preferences {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  padding: 14px;
  min-width: 0;
  border: 1px solid var(--location-glass-edge, var(--dn-line));
  border-radius: 18px;
  background: var(--location-glass-control, var(--dn-bg));
  font-size: .875rem;
}
.history-preferences h3 { font: 800 .9375rem/1.3 var(--dn-sans, system-ui); }
.history-preference-title { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.history-preference-title ion-icon, .history-data ion-icon { flex: none; font-size: 19px; }
.history-recording {
  margin-left: auto;
  padding: 4px 9px;
  border-radius: 999px;
  color: var(--dn-ink-soft);
  background: var(--dn-canvas);
  font-size: .75rem;
  font-weight: 750;
}
.history-recording.is-on { color: #295142; background: #e7f1ea; }
.history-preference-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.history-preference-actions button { flex: 1 1 auto; }
.history-preferences button { min-height: 44px; padding: 6px 12px; border-radius: 14px; font-size: .85rem; line-height: 1.3; }
.history-sharing-choice {
  --track-background-checked: var(--dn-ink);
  --handle-background-checked: var(--dn-bg);
  width: 100%;
  min-height: 44px;
  font-weight: 700;
}
.history-sharing-choice::part(label) { white-space: normal; line-height: 1.35; }
.history-sharing-choice.toggle-disabled { opacity: 1; }
.history-sharing-choice small { display: block; margin-top: 4px; font-size: .8125rem; font-weight: 500; color: var(--location-glass-muted, var(--dn-muted)); }
.history-retention { min-width: 0; padding: 0; border: 0; margin: 0; }
.history-retention legend { padding: 0; margin-bottom: 7px; font-weight: 700; }
.history-retention div { display: flex; gap: 3px; padding: 3px; border-radius: 16px; background: var(--dn-canvas); }
.history-retention label { position: relative; flex: 1; }
.history-retention input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; }
.history-retention input:enabled { cursor: pointer; }
.history-retention span { display: grid; place-items: center; min-height: 44px; border-radius: 13px; font-weight: 700; }
.history-retention input:checked + span { background: var(--dn-ink); color: var(--dn-bg); }
.history-retention input:focus-visible + span { outline: 2px solid var(--dn-ink); outline-offset: 2px; }
.history-data { gap: 4px; }
.history-data button { display: flex; align-items: center; gap: 10px; border: none; background: transparent; text-align: left; padding-inline: 0; font-weight: 700; }
.history-data button:not(.history-danger) { color: var(--dn-ink); }
.history-data button + button { border-top: 1px solid var(--location-glass-edge, var(--dn-line)); border-radius: 0; }
</style>
