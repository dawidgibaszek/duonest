<script setup lang="ts">
import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { barChartOutline, bicycleOutline, carOutline, chevronBackOutline, chevronForwardOutline, ellipseOutline, footstepsOutline, helpCircleOutline, lockClosedOutline, walkOutline } from 'ionicons/icons'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { locationHistoryApi, nativeHistoryKey, nativeHistoryStatus, openNativeHistoryTrip, resumeLocationHistory, startLocationHistory, stopLocationHistory, type EncryptedLocationTrip, type HistoryActivity, type HistoryProfile, type LocationHistoryStatus, type LocationTrip, type LocationTripSummary, type NativeHistoryStatus } from '~/composables/useDuoLocationHistory'
import { nativeLocation } from '~/composables/useDuoLocation'
import { useConfirm } from '~/composables/useConfirm'
import { processDecryptedHistoryTrip } from '~/utils/locationHistoryCrypto'
import { historyThumbnailPath } from '~/utils/duoHistoryReplay'
import { locationSharingStatus, publishSharedTrip, unpublishSharedTrip } from '~/composables/useDuoLocationSharing'
import { currentUser, partnership } from '~/composables/duo/state'
import { locationPeriodBounds, summarizeLocationTrips, type LocationPeriod } from '../shared/locationSummary'
import type { DuoMapPin } from '~/utils/duoMapPin'

const props = defineProps<{
  person: Omit<DuoMapPin, 'latitude' | 'longitude'>
  scope: string
  titleId: string
}>()
const emit = defineEmits<{ close: [] }>()
const { confirm } = useConfirm()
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
const today = dayInput(new Date())
const day = ref(today)
const activity = ref<HistoryActivity | ''>('')
const status = shallowRef<LocationHistoryStatus>()
const device = shallowRef<NativeHistoryStatus>({ active: false })
const deviceActive = computed(() => device.value.active)
const canResume = computed(() => Capacitor.getPlatform() === 'android' && status.value?.available &&
  status.value.recording && !device.value.active && !device.value.suspended && !!device.value.uid &&
  device.value.uid === getFirebaseBridge().auth.currentUser?.uid && device.value.expiresAt === status.value.expiresAt)
type HistoryRow = LocationTripSummary & { thumbnail: string }
const trips = shallowRef<HistoryRow[]>([])
const cursor = ref<string>()
const detail = shallowRef<LocationTrip>()
const selectedTrip = ref<string>()
const settings = ref(false)
const summaryOpen = ref(false)
const period = ref<LocationPeriod>('week')
const periodSummary = shallowRef<ReturnType<typeof summarizeLocationTrips>>()
const canShareTrip = ref(false)
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const notice = ref('')
const unreadable = ref(false)
const profile = ref<HistoryProfile>('balanced')
const retentionDays = ref<7 | 30 | 90>(30)
const filteredTrips = computed(() => trips.value.filter(trip => !activity.value || trip.activity === activity.value))
const dayLabel = computed(() => dateFormat.format(new Date((day.value || today) + 'T12:00:00')))
const dailyDistance = computed(() => trips.value.reduce((sum, trip) => sum + trip.distanceMeters, 0))
const summaryDays = computed(() => periodSummary.value?.days ?? [])
const maxSummaryDay = computed(() => Math.max(1, ...summaryDays.value.map(([, distance]) => distance)))
const dayStamp = new Intl.DateTimeFormat('pl-PL', { month: 'short', day: 'numeric' })
let generation = 0
let alive = true
let active = true
let appListener: { remove(): Promise<void> } | undefined
const syncWindowMs = 7 * 24 * 60 * 60_000

function dayWindow(value: string) {
  const start = new Date(value + 'T00:00:00')
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  return { from: start.getTime(), to: end.getTime() }
}
function setDay(delta: number) {
  const date = new Date((day.value || today) + 'T12:00:00')
  date.setDate(date.getDate() + delta)
  day.value = dayInput(date)
}

function clearDetail() {
  detail.value = undefined
  selectedTrip.value = undefined
  canShareTrip.value = false
}
function clearData() {
  generation++
  clearDetail()
  trips.value = []
  periodSummary.value = undefined
  unreadable.value = false
  cursor.value = undefined
  loading.value = false
}
function setStatus(value: LocationHistoryStatus) {
  status.value = value
  retentionDays.value = value.retentionDays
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

async function localKey() {
  const uid = String(getFirebaseBridge().auth.currentUser?.uid || '')
  if (!uid) throw new Error('history_account_required')
  const key = await nativeHistoryKey(uid).catch(() => undefined)
  return { uid, key }
}

async function decryptTrip(context: Awaited<ReturnType<typeof localKey>>, encrypted: EncryptedLocationTrip) {
  if (context.key?.ownerKeyId !== encrypted.owner.keyId) throw new Error('history_key_unavailable')
  const { payload } = await openNativeHistoryTrip(context.uid, encrypted)
  const trip = processDecryptedHistoryTrip(encrypted.tripId, payload)
  return trip ? { ...trip, tripId: encrypted.tripId } as LocationTrip : null
}

function summary(trip: LocationTrip): LocationTripSummary {
  const { tripId, startedAt, endedAt, distanceMeters, gapSeconds, activity } = trip
  return { tripId, startedAt, endedAt, distanceMeters, gapSeconds, activity }
}

async function loadList(append = false) {
  if (!day.value || !alive || !active || settings.value) return
  if (append && loading.value) return
  if (!append) clearData()
  const request = ++generation
  const previous = append ? trips.value : []
  const { from, to } = dayWindow(day.value)
  let next = append ? cursor.value : undefined
  loading.value = true
  error.value = ''
  try {
    const key = await localKey()
    const matches: HistoryRow[] = []
    do {
      const result: { trips: EncryptedLocationTrip[]; nextCursor?: string } = await locationHistoryApi({
        action: 'list', owner: 'self', from, to: Math.min(Date.now() + 60_000, to + syncWindowMs), cursor: next
      })
      if (!alive || request !== generation) return
      for (const encrypted of result.trips) {
        const trip = await decryptTrip(key, encrypted).catch(() => undefined)
        if (!alive || request !== generation) return
        if (trip === undefined) unreadable.value = true
        else if (trip && trip.startedAt < to && trip.endedAt >= from) {
          matches.push({ ...summary(trip), thumbnail: historyThumbnailPath(trip) })
        }
      }
      const lastCursor = next
      next = result.nextCursor === lastCursor ? undefined : result.nextCursor ?? undefined
    } while (!matches.length && next)
    trips.value = [...previous, ...matches].sort((a, b) => a.startedAt - b.startedAt)
    cursor.value = next
  } catch {
    if (!alive || request !== generation) return
    error.value = 'Nie udało się wczytać podróży. Spróbuj ponownie.'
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
    const [context, result] = await Promise.all([
      localKey(),
      locationHistoryApi<{ trip: EncryptedLocationTrip }>({ action: 'detail', owner: 'self', tripId })
    ])
    const decoded = await decryptTrip(context, result.trip)
    if (!alive || request !== generation) return
    if (!decoded) throw new Error('history_key_unavailable')
    detail.value = decoded
    const pair = sharingPair()
    if (pair) {
      const state = await locationSharingStatus(pair).catch(() => undefined)
      if (alive && request === generation) canShareTrip.value = !!(state?.outgoing?.accepted && state.outgoing.shareHistory)
    }
  } catch {
    if (request !== generation) return
    clearDetail()
    error.value = 'Ta podróż jest niedostępna.'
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

function sharingPair() {
  const uid = getFirebaseBridge().auth.currentUser?.uid
  const pid = partnership.value?.id
  return uid && pid && currentUser.value.partnership_id === pid ? { uid, pid } : null
}

async function changeTripShare(send: boolean) {
  const pair = sharingPair()
  const trip = detail.value
  if (!pair || !trip || saving.value) return
  if (send && !await confirm({
    title: 'Udostępnić tę podróż?',
    message: 'Druga osoba otrzyma zaszyfrowaną trasę, czasy pomiarów oraz dane potrzebne do obliczenia prędkości.',
    type: 'primary', confirmText: 'Udostępnij'
  })) return
  if (!alive || !active || detail.value?.tripId !== trip.tripId || sharingPair()?.pid !== pair.pid) return
  saving.value = true
  notice.value = ''
  error.value = ''
  try {
    if (send) await publishSharedTrip(pair, trip)
    else await unpublishSharedTrip(pair, trip.tripId)
    if (alive && active) notice.value = send ? 'Podróż została zaszyfrowana i udostępniona.' : 'Dostęp do tej podróży został cofnięty.'
  } catch {
    if (alive && active) error.value = 'Nie udało się zmienić dostępu do podróży.'
  } finally { saving.value = false }
}

async function loadPeriod() {
  if (!summaryOpen.value || !alive || !active) return
  clearData()
  const request = generation
  const range = locationPeriodBounds(day.value || today, period.value)
  const through = Math.min(Date.now() + 60_000, range.to + syncWindowMs)
  const measured: Array<Pick<LocationTrip, 'tripId' | 'startedAt' | 'endedAt' | 'distanceMeters' | 'gapSeconds' | 'segments'>> = []
  loading.value = true
  error.value = ''
  try {
    const context = await localKey()
    let next: string | undefined
    do {
      if (!alive || request !== generation) return
      if (through <= range.from) break
      const page: { trips: EncryptedLocationTrip[]; nextCursor?: string } = await locationHistoryApi({
        action: 'list', owner: 'self', from: range.from, to: through, cursor: next
      })
      for (const encrypted of page.trips) {
        if (!alive || request !== generation) return
        const trip = await decryptTrip(context, encrypted).catch(() => undefined)
        if (!alive || request !== generation) return
        if (trip === undefined) unreadable.value = true
        if (trip) measured.push({ ...summary(trip), segments: trip.segments })
      }
      next = page.nextCursor && page.nextCursor !== next ? page.nextCursor : undefined
    } while (next)
    if (alive && request === generation) periodSummary.value = summarizeLocationTrips(measured, range.from, range.to)
  } catch {
    if (alive && request === generation) error.value = 'Nie udało się obliczyć podsumowania.'
  } finally {
    if (request === generation) loading.value = false
  }
}

function showSummary() {
  summaryOpen.value = true
  void loadPeriod()
}

async function save(action: 'start' | 'resume' | 'stop' | 'privacy') {
  if (saving.value) return
  const scope = props.scope
  saving.value = true
  error.value = ''
  notice.value = ''
  try {
    if (action === 'resume') {
      if (!canResume.value || !status.value) return
      await resumeLocationHistory(status.value.expiresAt)
    }
    const value = action === 'resume' ? status.value : action === 'start'
      ? await startLocationHistory(profile.value)
      : action === 'stop'
        ? await stopLocationHistory({ revoke: true })
        : await locationHistoryApi<LocationHistoryStatus>({
            action, shareHistory: false, shareSpeed: false, retentionDays: retentionDays.value
          })
    if (!alive || scope !== props.scope) return
    if (value) setStatus(value)
    const nativeStatus = await nativeHistoryStatus().catch(() => ({ active: false }))
    if (!alive || scope !== props.scope) return
    device.value = nativeStatus
    notice.value = action === 'start' ? 'Rejestrowanie włączone.'
      : action === 'resume' ? 'Rejestrowanie wznowione.'
        : action === 'stop' ? 'Rejestrowanie zatrzymane.' : 'Ustawienia zapisane.'
  } catch (reason) {
    if (scope !== props.scope) return
    error.value = reason instanceof Error && reason.message === 'history_restore_required'
      ? 'Najpierw odzyskaj klucz w widoku Lokalizacja, w sekcji Kod i odzyskiwanie historii.'
      : action === 'start' || action === 'resume'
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
  return { from: start.getTime(), to: Date.now() + 60_000 }
}

async function confirmDelete(kind: 'trip' | 'day' | 'all') {
  if (saving.value) return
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
      } else {
        const range = dayWindow(date)
        // The server can query only upload dates. Decrypt and verify capture dates first.
        const context = await localKey()
        const matchingIds: string[] = []
        let missingKey = false
        let next: string | undefined
        do {
          const page: { trips: EncryptedLocationTrip[]; nextCursor?: string } = await locationHistoryApi({
            action: 'list', owner: 'self', from: range.from, to: Math.min(Date.now() + 60_000, range.to + syncWindowMs), cursor: next
          })
          for (const encrypted of page.trips) {
            const trip = await decryptTrip(context, encrypted).catch(() => undefined)
            if (!alive || scope !== props.scope) return
            if (trip === undefined) missingKey = true
            else if (trip && trip.startedAt < range.to && trip.endedAt >= range.from) matchingIds.push(trip.tripId)
          }
          next = page.nextCursor ?? undefined
        } while (next)
        if (missingKey) throw new Error('history_key_unavailable')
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
    const context = await localKey()
    const fileParts = ['{"version":1,"trips":[']
    let estimatedBytes = 0
    let first = true
    let unavailable = false
    const range = retainedWindow()
    let next: string | undefined
    do {
      const result: { trips: EncryptedLocationTrip[]; nextCursor?: string } = await locationHistoryApi({
        action: 'list', owner: 'self', ...range, cursor: next
      })
      for (const encrypted of result.trips) {
        if (!alive || !active || scope !== props.scope || document.hidden) return
        const trip = await decryptTrip(context, encrypted).catch(() => undefined)
        if (trip === undefined) {
          unavailable = true
          continue
        }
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
    if (unavailable) notice.value = 'Eksport obejmuje podróże dostępne dla klucza na tym telefonie.'
  } catch (reason) {
    if (scope === props.scope && (reason as Error).name !== 'AbortError') error.value = 'Nie udało się wyeksportować historii.'
  } finally {
    saving.value = false
  }
}

function activeChanged(isActive: boolean) {
  active = isActive
  if (!isActive) clearData()
  else if (settings.value) void loadStatus().catch(() => {})
  else if (summaryOpen.value) void loadPeriod()
  else void loadList()
}
watch(day, () => { if (summaryOpen.value) void loadPeriod(); else void loadList() })
watch(period, () => { if (summaryOpen.value) void loadPeriod() })
watch(() => props.scope, () => {
  clearData()
  emit('close')
}, { flush: 'sync' })
onMounted(() => {
  void loadList()
  void App.addListener('appStateChange', ({ isActive }) => activeChanged(isActive)).then(handle => {
    if (!alive) void handle.remove()
    else appListener = handle
  }).catch(() => {})
})
onBeforeUnmount(() => {
  alive = false
  clearData()
  void appListener?.remove()
})
</script>

<template>
  <div class="history-screen">
    <header class="history-header">
      <button type="button" class="history-icon" :aria-label="settings || selectedTrip || summaryOpen ? 'Wróć do historii' : 'Wróć do mapy'" @click="back">
        <ion-icon :icon="chevronBackOutline" aria-hidden="true" />
      </button>
      <h2 :id="titleId">{{ settings ? 'Prywatność historii' : summaryOpen ? 'Podsumowanie' : detail ? labels[detail.activity] : 'Historia podróży' }}</h2>
      <button v-if="!settings && !selectedTrip && !summaryOpen" type="button" class="history-icon" aria-label="Prywatność historii" @click="showSettings">
        <ion-icon :icon="lockClosedOutline" aria-hidden="true" />
      </button>
    </header>
    <div v-if="error || notice" class="history-message" role="status">
      {{ error || notice }}
      <button v-if="error && !settings && !detail" type="button" @click="summaryOpen ? loadPeriod() : loadList()">Odśwież</button>
    </div>
    <template v-if="detail">
      <DuoLocationTrip :key="detail.tripId" :trip="detail" :person="person" :labels="labels" />
      <div class="detail-tools">
        <button v-if="canShareTrip" type="button" class="dn-button-secondary" :disabled="saving" @click="changeTripShare(true)">Udostępnij podróż</button>
        <button v-if="canShareTrip" type="button" class="dn-button-secondary" :disabled="saving" @click="changeTripShare(false)">Cofnij dostęp</button>
        <button type="button" class="history-danger" :disabled="saving" @click="confirmDelete('trip')">Usuń podróż</button>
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
        <p v-if="unreadable" role="status">Część podróży wymaga klucza z innego telefonu.</p>
        <p v-if="!periodSummary.count">Brak dostępnych pomiarów z podróży rozpoczętych w tym okresie.</p>
        <template v-else>
          <h3>Zarejestrowane podróże</h3>
          <dl class="period-totals">
            <div class="period-distance"><dt>Dystans</dt><dd>{{ km(periodSummary.distanceMeters) }}</dd></div>
            <div><dt>Podróże</dt><dd>{{ periodSummary.count }}</dd></div>
            <div><dt>Czas podróży</dt><dd>{{ numberFormat.format(periodSummary.durationSeconds / 3600) }} godz.</dd></div>
            <div><dt>Najdłuższa podróż</dt><dd>{{ km(periodSummary.longestMeters) }}</dd></div>
            <div><dt>Średnia długość</dt><dd>{{ km(periodSummary.averageMeters ?? 0) }}</dd></div>
            <div v-if="periodSummary.gapSeconds"><dt>Przerwy w pomiarach</dt><dd>{{ Math.ceil(periodSummary.gapSeconds / 60) }} min</dd></div>
          </dl>
          <h3>Dystans w dniach z pomiarami</h3>
          <ul class="period-chart">
            <li v-for="[date, distance] in summaryDays" :key="date">
              <span>{{ dayStamp.format(date) }}</span>
              <span class="period-bar" aria-hidden="true"><i :style="{ inlineSize: distance * 100 / maxSummaryDay + '%' }" /></span>
              <strong>{{ km(distance) }}</strong>
            </li>
          </ul>
          <h3>Dystans według aktywności</h3>
          <dl class="period-activities">
            <div v-for="[kind, distance] in periodSummary.activities" :key="kind"><dt>{{ labels[kind as HistoryActivity] ?? 'Podróż' }}</dt><dd>{{ km(distance) }}</dd></div>
          </dl>
        </template>
      </template>
    </div>
    <div v-else-if="settings" class="history-scroll">
      <div v-if="loading && !status" class="history-skeleton" role="status" aria-label="Wczytuję ustawienia"><span/><span/><span/></div>
      <template v-else-if="status">
        <section class="history-preferences">
          <div class="history-preference-title">
            <h3>Rejestrowanie na tym urządzeniu</h3>
            <span v-if="deviceActive && status.recording && !device.suspended && device.state !== 'storageUnavailable'" class="history-recording">Włączone</span>
          </div>
          <p>Po włączeniu DuoNest zapisuje Twoje podróże także w tle, przy wygaszonym ekranie. Podróże są szyfrowane na tym telefonie przed wysłaniem.</p>
          <p v-if="status.recording && device.state === 'storageUnavailable'" role="status">Rejestrowanie wstrzymane. Telefon spróbuje wznowić je, gdy będzie mógł zapisywać lub zsynchronizować dane.</p>
          <p v-else-if="status.recording && device.suspended" role="status">Rejestrowanie wstrzymane. Sprawdź, czy telefon zezwala na lokalizację w tle.</p>
          <p v-else-if="deviceActive && status.recording" role="status">Rejestrowanie jest włączone na tym urządzeniu.<template v-if="device.state === 'lowPower'"> Tryb oszczędzania energii ogranicza liczbę odczytów.</template></p>
          <p v-else-if="canResume" role="status">Telefon przerwał rejestrowanie. Wznów zapisywanie, aby zachować oczekujące podróże.</p>
          <p v-else-if="status.recording" role="status">Historia jest aktywna na innym urządzeniu lub ten telefon wymaga ponownego włączenia. Włączenie tutaj zakończy poprzednią sesję.</p>
          <p v-if="!status.available">Nowe sesje rejestrowania są obecnie niedostępne.</p>
          <label v-if="!deviceActive && !canResume">Dokładność rejestrowania
            <select v-model="profile" :disabled="saving">
              <option value="economy">Oszczędna</option>
              <option value="balanced">Zrównoważona</option>
              <option value="precise">Wysoka</option>
            </select>
            <small>{{ { economy: 'Rzadsze odczyty oszczędzają energię i mogą pomijać krótkie odcinki.', balanced: 'Pomiar dostosowuje się do ruchu i dostępnej baterii.', precise: 'Częstsze odczyty mogą zwiększyć zużycie baterii.' }[profile] }}</small>
          </label>
          <button v-if="canResume" type="button" class="dn-button-primary" :disabled="saving" @click="save('resume')">Wznów rejestrowanie</button>
          <button v-else-if="status.available && !(deviceActive && status.recording)" type="button" class="dn-button-primary" :disabled="saving" @click="save('start')">Włącz rejestrowanie podróży</button>
          <button v-if="status.recording || deviceActive" type="button" class="dn-button-secondary" :disabled="saving" @click="save('stop')">Zatrzymaj rejestrowanie</button>
          <button type="button" class="dn-button-secondary" @click="nativeLocation.openSettings().catch(() => {})">Otwórz ustawienia telefonu</button>
          <small v-if="status.recording && status.expiresAt > 0">Sesja ważna do {{ new Date(status.expiresAt).toLocaleString('pl-PL') }}.</small>
        </section>
        <form class="history-preferences" @submit.prevent="save('privacy')">
          <h3>Dostęp i przechowywanie</h3>
          <p>Historię odczytasz na telefonie, na którym masz klucz. Okres przechowywania dotyczy zsynchronizowanych podróży.</p>
          <label>Przechowywanie historii
            <select v-model.number="retentionDays" :disabled="saving">
              <option :value="7">7 dni</option><option :value="30">30 dni</option><option :value="90">90 dni</option>
            </select>
          </label>
          <button type="submit" class="dn-button-primary" :disabled="saving">Zapisz ustawienia</button>
        </form>
        <section class="history-preferences">
          <h3>Twoje dane</h3>
          <button type="button" class="dn-button-secondary" :disabled="saving" @click="exportHistory">{{ saving ? 'Przetwarzanie…' : 'Eksportuj moją historię' }}</button>
          <button type="button" class="history-danger" :disabled="saving" @click="confirmDelete('all')">Usuń całą moją historię</button>
        </section>
      </template>
    </div>
    <div v-else class="history-scroll" :aria-busy="loading">
      <div v-if="!selectedTrip" class="history-filters">
        <button type="button" class="dn-button-secondary period-open" @click="showSummary">
          <ion-icon :icon="barChartOutline" aria-hidden="true" />
          <span>Zobacz podsumowanie</span>
          <ion-icon :icon="chevronForwardOutline" aria-hidden="true" />
        </button>
        <div class="history-day">
          <button type="button" class="history-icon" aria-label="Poprzedni dzień" @click="setDay(-1)"><ion-icon :icon="chevronBackOutline" aria-hidden="true" /></button>
          <label><span>{{ dayLabel }}</span><input v-model="day" type="date" :max="today" aria-label="Wybierz dzień" @change="day ||= today"></label>
          <button type="button" class="history-icon" aria-label="Następny dzień" :disabled="day >= today" @click="setDay(1)"><ion-icon :icon="chevronForwardOutline" aria-hidden="true" /></button>
        </div>
        <label class="history-activity">Aktywność
          <select v-model="activity">
            <option value="">Wszystkie podróże</option>
            <option v-for="(label, kind) in labels" :key="kind" :value="kind">{{ label }}</option>
          </select>
        </label>
      </div>
      <p v-if="unreadable" class="history-message">Część podróży zapisano z kluczem niedostępnym na tym telefonie.</p>
      <div v-if="loading && !trips.length || selectedTrip" class="history-skeleton" role="status" aria-label="Wczytuję podróże"><span/><span/><span/></div>
      <div v-else-if="!error && !trips.length" class="history-empty">
        <DuoNestIcon name="location" tile />
        <h3>Brak zarejestrowanych podróży</h3>
        <p>Wybierz inny dzień lub sprawdź ustawienia rejestrowania.</p>
      </div>
      <template v-else>
        <div v-if="!cursor && trips.length" class="history-total">{{ trips.length }} · {{ km(dailyDistance) }} w zapisanych podróżach</div>
        <p v-if="trips.length && !filteredTrips.length" class="history-empty">Brak podróży pasujących do filtra.</p>
        <ol v-if="filteredTrips.length" class="history-timeline">
          <li v-for="trip in filteredTrips" :key="trip.tripId">
            <button type="button" class="history-trip" @click="openTrip(trip.tripId)">
              <span class="history-trip-icon"><ion-icon :icon="icons[trip.activity] ?? helpCircleOutline" aria-hidden="true" /></span>
              <span class="history-trip-copy">
                <small>{{ timeFormat.format(trip.startedAt) }}–{{ timeFormat.format(trip.endedAt) }}</small>
                <strong>{{ labels[trip.activity] ?? labels.unknown }}</strong>
                <span>{{ km(trip.distanceMeters) }} · {{ tripMinutes(trip) }} min<template v-if="trip.gapSeconds"> · przerwy w pomiarach</template></span>
              </span>
              <svg v-if="trip.thumbnail" class="history-trip-route" viewBox="0 0 48 48" aria-hidden="true">
                <path :d="trip.thumbnail" />
              </svg>
              <ion-icon :icon="chevronForwardOutline" aria-hidden="true" />
            </button>
          </li>
        </ol>
        <button v-if="cursor" type="button" class="dn-button-secondary history-more" :disabled="loading" @click="loadList(true)">{{ loading ? 'Wczytuję…' : 'Wczytaj więcej' }}</button>
        <button v-if="trips.length" type="button" class="history-danger" :disabled="saving || unreadable" @click="confirmDelete('day')">Usuń podróże z tego dnia</button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.history-screen { position: absolute; inset: 0; z-index: 620; display: flex; flex-direction: column; isolation: isolate; background: var(--dn-bg); color: var(--dn-ink); }
.history-screen .dn-button-primary { --dn-button-surface: var(--dn-ink); --dn-button-ink: var(--dn-bg); }
.history-screen .dn-button-secondary { --dn-button-surface: var(--dn-bg); border: 1px solid var(--dn-line); }
.history-header { display: grid; grid-template-columns: 44px minmax(0, 1fr) 44px; align-items: center; gap: 8px; padding: calc(var(--location-controls-safe-top, env(safe-area-inset-top)) + 6px) max(env(safe-area-inset-right), 12px) 7px max(env(safe-area-inset-left), 12px); border-bottom: 1px solid var(--dn-line); background: var(--dn-bg); }
.history-header h2 { margin: 0; text-align: center; font: 600 clamp(1.25rem, 5vw, 1.65rem)/1.1 var(--dn-serif); }
.history-icon { min-width: 44px; min-height: 44px; display: grid; place-items: center; border: 1px solid var(--dn-line); border-radius: 50%; color: var(--dn-ink); background: var(--dn-canvas); font-size: 19px; }
.history-icon:disabled { opacity: .42; }
.history-scroll { min-height: 0; flex: 1; overflow: auto; overscroll-behavior: contain; background: var(--dn-bg); padding: 18px max(16px, calc((100% - 680px) / 2)) max(24px, env(safe-area-inset-bottom)); }
.history-filters { display: grid; gap: 14px; }
.period-open { width: 100%; justify-content: start; gap: 10px; min-height: 48px; padding: 8px 12px; border-radius: 15px; }
.history-screen .period-open { --dn-button-surface: var(--dn-canvas); }
.period-open span { flex: 1; text-align: start; }
.period-open ion-icon { font-size: 18px; }
.period-controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(128px, 1fr)); gap: 10px; margin-block-end: 20px; }
.period-controls label { display: grid; gap: 4px; min-width: 0; }
.period-controls :is(select, input) { min-height: 42px; padding: 4px 8px; }
.period-summary h3 { margin: 20px 0 8px; font-size: 1rem; }
.period-totals { display: grid; grid-template-columns: repeat(auto-fit, minmax(114px, 1fr)); gap: 8px 14px; }
.period-totals { gap: 8px; }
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
.history-message button { min-height: 44px; text-decoration: underline; }
.history-skeleton { display: grid; gap: 10px; margin-top: 16px; }
.history-skeleton span { height: 54px; border-radius: 12px; background: var(--dn-soft); }
.history-preferences { display: grid; justify-items: start; gap: 12px; padding: 14px; margin-block-end: 10px; border: 1px solid var(--dn-line); border-radius: 18px; }
.history-preferences:first-child { background: var(--dn-canvas); }
.history-preferences select { width: 100%; background: var(--dn-bg); }
.history-preference-title { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.history-recording { padding: 4px 9px; border-radius: 999px; color: #295142; background: #e7f1ea; font-size: .75rem; font-weight: 650; }
.history-preferences label { display: grid; gap: 4px; }
.detail-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 8px max(16px, calc((100% - 660px) / 2)) max(8px, env(safe-area-inset-bottom)); background: var(--dn-bg); border-top: 1px solid var(--dn-line); }
.history-danger { --dn-button-surface: transparent; --dn-button-ink: var(--dn-danger); min-height: 44px; color: var(--dn-danger); padding: 2px 6px; border: 0; background: transparent; text-align: start; }
</style>
