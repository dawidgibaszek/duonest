<script setup lang="ts">
import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { chevronForwardOutline, imageOutline, keyOutline, locationOutline, lockClosedOutline, personOutline, refreshOutline, timeOutline } from 'ionicons/icons'
import {
  acceptLocationSharing, listSharedTrips, locationSharingStatus, offerLocationSharing, publishSharedFix,
  readSharedTrip, revokeLocationSharing, type LocationSharingStatus, type SharedLocationItem
} from '~/composables/useDuoLocationSharing'
import type { LocationTrip } from '~/composables/useDuoLocationHistory'
import { processDecryptedHistoryTrip } from '~/utils/locationHistoryCrypto'

const props = defineProps<{ pid: string; uid: string; partnerName?: string }>()
const emit = defineEmits<{ changed: []; recovery: [] }>()
const pair = () => ({ pid: props.pid, uid: props.uid })
const status = shallowRef<LocationSharingStatus>()
const transferCode = ref('')
const transferQr = ref('')
const codeInput = ref('')
const keyFormOpen = ref(false)
const shareFix = ref(false)
const shareHistory = ref(false)
const autoHistory = ref(false)
const recoveryOnly = ref(false)
const editing = ref(false)
const busy = ref('')
const error = ref('')
const notice = ref('')
const archiveOpen = ref(false)
const archive = shallowRef<SharedLocationItem[]>([])
const cursor = ref<string | null>(null)
const trip = shallowRef<LocationTrip>()
const labels = {
  stationary: 'Postój', walking: 'Spacer', running: 'Bieg', cycling: 'Rower',
  vehicle: 'Podróż pojazdem', unknown: 'Podróż'
}
const person = computed(() => ({ name: props.partnerName || 'Druga osoba', color: 'var(--dn-ink)' }))
const dateFormat = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium', timeStyle: 'short' })
const active = ref(true)
let generation = 0
let alive = true
let listener: { remove(): Promise<void> } | undefined

function reset() {
  generation++
  busy.value = ''
  error.value = ''
  notice.value = ''
  transferCode.value = ''
  transferQr.value = ''
  codeInput.value = ''
  keyFormOpen.value = false
  trip.value = undefined
  archive.value = []
  cursor.value = null
  archiveOpen.value = false
}

watch(transferCode, async (code, _, onCleanup) => {
  transferQr.value = ''
  if (!code) return
  let cancelled = false
  onCleanup(() => { cancelled = true })
  try {
    const QRCode = (await import('qrcode')).default
    const image = await QRCode.toDataURL('duonest-location:' + code, { width: 240, margin: 4 })
    if (!cancelled) transferQr.value = image
  } catch {
    // The text code remains available.
  }
})

async function readCodeImage(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  await run('scan', async current => {
    if (file.size > 12 * 1024 * 1024) throw new Error('location_qr_too_large')
    const bitmap = await createImageBitmap(file)
    try {
      const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const context = canvas.getContext('2d')
      if (!context) throw new Error('location_qr_unavailable')
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
      const decode = (await import('jsqr')).default
      const code = /^duonest-location:([\w-]{43})$/.exec(decode(pixels.data, pixels.width, pixels.height)?.data ?? '')?.[1]
      if (!code) throw new Error('location_qr_invalid')
      if (current()) codeInput.value = code
    } finally { bitmap.close() }
  }, 'Nie udało się odczytać kodu QR. Wybierz wyraźne zdjęcie lub wpisz kod ręcznie.')
}

async function run(action: string, operation: (track: () => boolean) => Promise<void>, failure: string) {
  if (busy.value || !active.value) return
  const request = generation
  const current = () => alive && request === generation
  busy.value = action
  error.value = ''
  notice.value = ''
  try { await operation(current) } catch { if (current()) error.value = failure }
  finally { if (current()) busy.value = '' }
}

function setStatus(next: LocationSharingStatus) {
  const previous = status.value?.incoming?.keyId
  status.value = next
  if (previous !== next.incoming?.keyId) {
    keyFormOpen.value = false
    codeInput.value = ''
    trip.value = undefined
    archive.value = []
    cursor.value = null
    archiveOpen.value = false
  }
}

async function refresh() {
  return run('refresh', async current => {
    const next = await locationSharingStatus(pair())
    if (current()) setStatus(next)
  }, 'Nie udało się sprawdzić udostępniania. Spróbuj ponownie.')
}

async function offer() {
  return run('offer', async current => {
    const result = await offerLocationSharing(pair(), {
      shareFix: !recoveryOnly.value && shareFix.value, shareHistory: !recoveryOnly.value && shareHistory.value,
      autoHistory: !recoveryOnly.value && shareHistory.value && autoHistory.value, recoveryOnly: recoveryOnly.value
    })
    if (!current()) return
    setStatus(result.status)
    transferCode.value = result.transferCode
    editing.value = false
    emit('changed')
  }, 'Nie udało się utworzyć klucza. Sprawdź połączenie i spróbuj ponownie.')
}

async function accept() {
  return run('accept', async current => {
    const next = await acceptLocationSharing(pair(), codeInput.value.trim())
    if (!current()) return
    codeInput.value = ''
    keyFormOpen.value = false
    setStatus(next)
    notice.value = 'Klucz został sprawdzony i zapisany na tym telefonie.'
    emit('changed')
  }, 'Nie udało się potwierdzić kodu. Sprawdź, czy pochodzi z bieżącego zaproszenia.')
}

async function publish() {
  return run('publish', async current => {
    await publishSharedFix(pair())
    if (!current()) return
    notice.value = 'Pozycja została zaszyfrowana i wysłana.'
    emit('changed')
    const next = await locationSharingStatus(pair())
    if (current()) setStatus(next)
  }, 'Nie udało się wysłać pozycji. Sprawdź dostęp do lokalizacji i połączenie.')
}

async function revoke(direction: 'incoming' | 'outgoing') {
  return run('revoke', async current => {
    const next = await revokeLocationSharing(pair(), direction, status.value?.[direction]?.keyId, status.value?.peerUid)
    if (!current()) return
    transferCode.value = ''
    setStatus(next)
    notice.value = 'Udostępnianie zostało zakończone.'
    emit('changed')
  }, 'Nie udało się zakończyć udostępniania. Spróbuj ponownie.')
}

async function loadArchive(append = false) {
  return run('archive', async current => {
    const result = await listSharedTrips(pair(), append ? cursor.value ?? undefined : undefined)
    if (!current()) return
    archive.value = [...(append ? archive.value : []), ...result.items]
    cursor.value = result.nextCursor
    archiveOpen.value = true
  }, 'Nie udało się wczytać udostępnionych tras.')
}

async function view(item: SharedLocationItem) {
  return run('trip', async current => {
    const payload = await readSharedTrip(pair(), item.id)
    const decoded = processDecryptedHistoryTrip(item.id, payload)
    if (!decoded) throw new Error('location_trip_invalid')
    if (current()) trip.value = { ...decoded, tripId: item.id }
  }, 'Ta trasa jest niedostępna lub klucz znajduje się na innym urządzeniu.')
}

watch(() => [props.pid, props.uid], () => {
  reset()
  status.value = undefined
  editing.value = false
  shareFix.value = false
  shareHistory.value = false
  autoHistory.value = false
  recoveryOnly.value = false
  void refresh()
}, { immediate: true })

onMounted(() => {
  if (!Capacitor.isNativePlatform()) return
  void App.addListener('appStateChange', state => {
    active.value = state.isActive
    if (!state.isActive) reset()
    else void refresh()
  }).then(handle => {
    if (!alive) return handle.remove()
    listener = handle
  }).catch(() => {})
})

onBeforeUnmount(() => {
  alive = false
  reset()
  void listener?.remove()
})
</script>

<template>
  <div class="sharing-panel dn-local-button-colors" :aria-busy="!!busy">
    <div v-if="trip" class="sharing-trip">
      <button type="button" class="dn-button-secondary" @click="trip = undefined">Wróć do udostępnionych podróży</button>
      <DuoLocationTrip :trip="trip" :person="person" :labels="labels" />
    </div>
    <template v-else>
      <header class="sharing-header">
        <span class="sharing-seal"><ion-icon :icon="lockClosedOutline" aria-hidden="true" /></span>
        <div>
          <h3>Szyfrowanie end-to-end</h3>
          <p>Telefon szyfruje pozycje i trasy przed wysłaniem. To Ty wybierasz, co udostępniasz.</p>
        </div>
      </header>
      <p v-if="error" class="sharing-note" role="alert">{{ error }}</p>
      <p v-if="notice" class="sharing-note" role="status">{{ notice }}</p>
      <p v-if="!status && busy" role="status">Sprawdzam udostępnianie…</p>
      <button v-else-if="!status" type="button" class="dn-button-secondary" @click="refresh">Spróbuj ponownie</button>
      <p v-else-if="!status.available">Szyfrowane udostępnianie jest obecnie niedostępne.</p>
      <template v-else>
        <section class="sharing-section">
          <div class="sharing-section-heading">
            <h3><ion-icon :icon="locationOutline" aria-hidden="true" /> Udostępniasz</h3>
            <span class="sharing-status" :class="{ verified: status.outgoing?.accepted }">
              {{ status.outgoing?.accepted ? 'Klucz potwierdzony' : status.outgoing ? 'Oczekuje na kod' : 'Wyłączone' }}
            </span>
          </div>
          <ul v-if="status.outgoing?.accepted" class="sharing-scopes" aria-label="Zakres udostępniania">
            <li v-if="status.outgoing.shareFix">Pozycja na prośbę</li>
            <li v-if="status.outgoing.shareHistory">{{ status.outgoing.autoHistory ? 'Automatyczne wysyłanie podróży' : 'Wybrane podróże' }}</li>
            <li v-if="!status.outgoing.shareFix && !status.outgoing.shareHistory">Tylko odzyskiwanie historii</li>
          </ul>
          <p v-else-if="status.outgoing">Czekamy na potwierdzenie kodu na drugim telefonie.</p>
          <p v-else>Wybierz zakres. Możesz też przygotować samo odzyskiwanie historii.</p>
          <p v-if="status.outgoing?.autoHistory && status.outgoing.accepted" class="sharing-hint">Podróże z czasem i prędkością będą wysyłane od następnej sesji rejestrowania.</p>
          <div v-if="status.fixRequestedAt && status.outgoing?.accepted && status.outgoing.shareFix" class="sharing-request">
            <strong>Prośba o aktualną pozycję</strong>
            <button type="button" class="dn-button-primary" :disabled="!!busy" @click="publish">Wyślij pozycję</button>
          </div>
          <div class="sharing-actions">
            <button v-if="status.outgoing?.accepted && status.outgoing.shareFix && !status.fixRequestedAt" type="button" class="dn-button-primary" :disabled="!!busy" @click="publish">Wyślij pozycję</button>
            <button v-if="!editing && !transferCode" type="button" :class="status.outgoing ? 'dn-button-secondary' : 'dn-button-primary'" :disabled="!!busy" @click="editing = true">{{ status.outgoing ? 'Zmień zgody' : 'Wybierz zakres' }}</button>
          </div>
          <form v-if="editing" class="sharing-form" @submit.prevent="offer">
            <p v-if="status.outgoing">Zmiana zgód wymaga potwierdzenia nowego kodu na drugim telefonie.</p>
            <label class="sharing-option"><span><strong>Tylko odzyskiwanie historii</strong><small>Po zmianie telefonu druga osoba może pomóc odzyskać klucz.</small></span><input v-model="recoveryOnly" type="checkbox" role="switch"></label>
            <label class="sharing-option"><span><strong>Prośby o pozycję</strong><small>Za każdym razem decydujesz, czy wysłać odczyt.</small></span><input v-model="shareFix" type="checkbox" role="switch" :disabled="recoveryOnly"></label>
            <label class="sharing-option"><span><strong>Wybrane podróże</strong><small>Druga osoba może otworzyć trasy, które udostępnisz.</small></span><input v-model="shareHistory" type="checkbox" role="switch" :disabled="recoveryOnly"></label>
            <label v-if="shareHistory && !recoveryOnly" class="sharing-option"><span><strong>Automatyczne wysyłanie</strong><small>Udostępnia ukończone podróże z czasem i prędkością.</small></span><input v-model="autoHistory" type="checkbox" role="switch"></label>
            <div class="sharing-actions">
              <button type="submit" class="dn-button-primary" :disabled="!!busy || (!recoveryOnly && !shareFix && !shareHistory)">Utwórz kod</button>
              <button type="button" class="dn-button-secondary" @click="editing = false">Anuluj</button>
            </div>
          </form>
          <div v-if="transferCode" class="sharing-note sharing-code">
            <h4><ion-icon :icon="keyOutline" aria-hidden="true" /> Kod na drugi telefon</h4>
            <p>Przekaż kod osobiście. Każda osoba, która ma ten kod oraz zaszyfrowaną kopię danych, może ją otworzyć.</p>
            <img v-if="transferQr" :src="transferQr" width="240" height="240" alt="Kod QR udostępniania lokalizacji">
            <code>{{ transferCode }}</code>
            <div class="sharing-actions">
              <button type="button" class="dn-button-secondary" :disabled="!!busy" @click="refresh">Sprawdź połączenie</button>
              <button type="button" class="dn-button-secondary" @click="transferCode = ''">Ukryj kod</button>
            </div>
          </div>
          <button v-if="status.outgoing && !editing" type="button" class="sharing-text sharing-danger" :disabled="!!busy" @click="revoke('outgoing')">Zatrzymaj udostępnianie</button>
        </section>
        <section class="sharing-section">
          <div class="sharing-section-heading">
            <h3><ion-icon :icon="personOutline" aria-hidden="true" /> Odbierasz</h3>
            <span v-if="status.incoming" class="sharing-status" :class="{ verified: status.incoming.accepted }">
              {{ status.incoming.accepted ? 'Klucz potwierdzony' : 'Kod do potwierdzenia' }}
            </span>
          </div>
          <p v-if="!status.incoming">Druga osoba jeszcze niczego nie udostępnia.</p>
          <template v-else>
            <p v-if="status.incoming.accepted">Na nowym telefonie możesz wprowadzić kod ponownie.</p>
            <p v-else>Wpisz kod otrzymany osobiście od drugiej osoby.</p>
            <button v-if="status.incoming.accepted && status.incoming.shareHistory" type="button" class="sharing-archive-open" :disabled="!!busy"
              :aria-expanded="archiveOpen" @click="archiveOpen ? archiveOpen = false : loadArchive()">
              <ion-icon :icon="timeOutline" aria-hidden="true" />
              <span>Udostępnione podróże</span>
              <ion-icon :icon="chevronForwardOutline" aria-hidden="true" />
            </button>
            <form v-if="!status.incoming.accepted || keyFormOpen" class="sharing-form" @submit.prevent="accept">
              <label for="duo-location-code">Kod udostępniania</label>
              <input id="duo-location-code" v-model="codeInput" type="password" maxlength="43" autocomplete="off" autocapitalize="off" spellcheck="false">
              <div class="sharing-actions">
                <label class="sharing-file">
                  <input type="file" accept="image/*" :disabled="!!busy" @change="readCodeImage">
                  <ion-icon :icon="imageOutline" aria-hidden="true" /> Odczytaj QR ze zdjęcia
                </label>
                <button type="submit" class="dn-button-primary" :disabled="!!busy || codeInput.trim().length !== 43">Potwierdź kod</button>
              </div>
            </form>
            <div v-if="archiveOpen" class="sharing-archive">
              <p v-if="!archive.length">Brak udostępnionych podróży.</p>
              <button v-for="item in archive" :key="item.id" type="button" class="sharing-item" :disabled="!!busy" @click="view(item)">
                <strong>Otwórz podróż</strong>
                <small>Udostępniono {{ dateFormat.format(item.receivedAt) }}</small>
              </button>
              <button v-if="cursor" type="button" class="dn-button-secondary" :disabled="!!busy" @click="loadArchive(true)">Wczytaj więcej</button>
            </div>
            <div class="sharing-actions sharing-secondary-actions">
              <button v-if="status.incoming.accepted" type="button" class="sharing-text" :aria-expanded="keyFormOpen" :disabled="!!busy"
                @click="keyFormOpen = !keyFormOpen; codeInput = ''">{{ keyFormOpen ? 'Zamknij formularz kodu' : 'Wprowadź kod ponownie' }}</button>
              <button type="button" class="sharing-text sharing-danger" :disabled="!!busy" @click="revoke('incoming')">Zakończ odbieranie</button>
            </div>
          </template>
        </section>
        <div class="sharing-footer">
          <button type="button" class="sharing-text" :disabled="!!busy" @click="emit('recovery')"><ion-icon :icon="keyOutline" aria-hidden="true" /> Odzyskiwanie historii</button>
          <button type="button" class="sharing-text" :disabled="!!busy" @click="refresh"><ion-icon :icon="refreshOutline" aria-hidden="true" /> Odśwież stan</button>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.sharing-panel { width: 100%; color: var(--dn-ink); }
.sharing-header { display: flex; align-items: center; gap: 14px; padding: 16px; border: 1px solid var(--dn-line); border-radius: 22px; background: var(--dn-canvas); }
.sharing-seal { display: grid; flex: 0 0 44px; height: 44px; place-items: center; border-radius: 50%; color: var(--dn-bg); background: var(--dn-ink); font-size: 20px; }
.sharing-header h3 { margin: 0 0 4px; font: 600 1.2rem/1.2 var(--dn-serif); }
.sharing-panel p { margin: 0; color: var(--dn-muted); font-size: .88rem; line-height: 1.45; }
.sharing-section { display: grid; gap: 10px; padding-block: 18px; border-block-end: 1px solid var(--dn-line); }
.sharing-section-heading { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
.sharing-section h3, .sharing-code h4 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 1rem; font-weight: 700; }
.sharing-section-heading h3 ion-icon { font-size: 19px; }
.sharing-status { border-radius: 999px; padding: 4px 9px; background: var(--dn-soft); color: var(--dn-muted); font-size: .75rem; font-weight: 650; }
.sharing-status.verified { color: #295142; background: #e7f1ea; }
.sharing-scopes { display: flex; flex-wrap: wrap; gap: 5px 8px; list-style: none; margin: 0; padding: 0; }
.sharing-scopes li { display: flex; align-items: center; gap: 7px; color: var(--dn-ink); font-size: .88rem; }
.sharing-scopes li::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--dn-muted); }
.sharing-panel .sharing-hint { font-size: .8rem; }
.sharing-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.sharing-secondary-actions { gap: 4px 14px; }
.sharing-footer { display: flex; justify-content: space-between; flex-wrap: wrap; column-gap: 12px; }
.sharing-panel button { min-height: 44px; }
.sharing-panel .dn-button-primary { padding-inline: 16px; color: var(--dn-bg); background: var(--dn-ink); }
.sharing-panel .dn-button-secondary, .sharing-file { padding-inline: 14px; border: 1px solid var(--dn-line); background: var(--dn-bg); color: var(--dn-ink); }
.sharing-panel button:disabled { opacity: .48; }
.sharing-panel :is(button, input):focus-visible, .sharing-file:focus-within { outline: 2px solid var(--dn-ink); outline-offset: 2px; }
.sharing-text { display: inline-flex; align-items: center; gap: 6px; justify-self: start; padding: 0; border: 0; background: transparent; color: var(--dn-ink); font-size: .83rem; text-decoration: underline; text-underline-offset: .2em; }
.sharing-danger { color: var(--dn-danger); }
.sharing-request { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; padding: 10px 12px; border-radius: 15px; background: var(--dn-cream); }
.sharing-request strong { font-size: .86rem; }
.sharing-form, .sharing-archive { display: grid; align-items: start; gap: 8px; }
.sharing-form { padding: 12px; border: 1px solid var(--dn-line); border-radius: 16px; background: var(--dn-canvas); }
.sharing-form label { font-size: .85rem; }
.sharing-option { display: grid; grid-template-columns: minmax(0, 1fr) 42px; align-items: center; gap: 10px; min-height: 48px; }
.sharing-option + .sharing-option { border-block-start: 1px solid var(--dn-line); padding-block-start: 8px; }
.sharing-option small { display: block; margin-top: 2px; color: var(--dn-muted); font-size: .78rem; line-height: 1.35; }
.sharing-option input { appearance: none; position: relative; width: 42px; height: 25px; margin: 0; border-radius: 999px; border: 1px solid var(--dn-muted); background: var(--dn-bg); cursor: pointer; }
.sharing-option input::after { content: ''; position: absolute; top: 3px; inset-inline-start: 3px; width: 17px; height: 17px; border-radius: 50%; background: var(--dn-muted); }
.sharing-option input:checked { background: var(--dn-ink); border-color: var(--dn-ink); }
.sharing-option input:checked::after { inset-inline-start: 20px; background: var(--dn-bg); }
.sharing-option:has(input:disabled) { opacity: .55; }
.sharing-form input[type=password] { width: 100%; min-height: 44px; border: 1px solid var(--dn-line); border-radius: 12px; padding: 4px 10px; color: var(--dn-ink); background: var(--dn-bg); }
.sharing-panel .sharing-note { margin: 10px 0; padding: 12px; background: var(--dn-cream); color: var(--dn-cream-ink); border-radius: 14px; }
.sharing-archive-open { display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 12px; border: 1px solid var(--dn-line); border-radius: 14px; background: var(--dn-canvas); color: var(--dn-ink); text-align: start; font-weight: 650; }
.sharing-archive-open span { flex: 1; }
.sharing-archive-open[aria-expanded=true] ion-icon:last-child { transform: rotate(90deg); }
.sharing-code p { color: inherit; }
.sharing-code img { display: block; max-width: 100%; height: auto; margin: 12px auto; border-radius: 14px; }
.sharing-file { position: relative; display: inline-flex; gap: 6px; align-items: center; min-height: 44px; border-radius: 999px; cursor: pointer; }
.sharing-file input { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: inherit; }
.sharing-code code { display: block; margin-block: 10px; overflow-wrap: anywhere; font-family: ui-monospace, monospace; user-select: text; }
.sharing-item { width: 100%; padding: 10px 13px; display: grid; text-align: left; gap: 4px; color: inherit; border: 1px solid var(--dn-line); border-radius: 14px; background: var(--dn-bg); }
.sharing-item:hover { background: var(--dn-canvas); }
.sharing-item small { color: var(--dn-muted); }
.sharing-trip { display: grid; gap: 12px; }
</style>
