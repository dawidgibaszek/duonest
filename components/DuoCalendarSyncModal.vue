<template>
  <ion-modal
    :is-open="isOpen"
    @didDismiss="handleClose"
    class="dn-form-sheet-modal dn-pastel-sheet section-page section-page--calendar"
    aria-labelledby="calendar-sync-title"
    :expand-to-scroll="false"
    :breakpoints="[0, 0.92, 1]"
    :initial-breakpoint="0.92"
    :handle="true"
  >
    <ion-header class="dn-form-sheet-header ion-no-border">
      <div class="dn-form-sheet-handle-spacer" aria-hidden="true"></div>
      <ion-toolbar>
        <div class="dn-form-sheet-heading">
          <div class="dn-form-sheet-title-row">
            <DuoNestIcon name="calendar" tile />
            <h2 id="calendar-sync-title" class="dn-form-sheet-title">Synchronizacja kalendarza</h2>
          </div>
          <button type="button" class="dn-form-sheet-close" @click="handleClose" aria-label="Zamknij">
            <ion-icon :icon="ioniconsCloseOutline" aria-hidden="true" />
          </button>
        </div>
      </ion-toolbar>

      <div class="sync-tabs-row" role="group" aria-label="Tryb synchronizacji">
        <button
          type="button"
          class="sync-tab-btn"
          :aria-pressed="activeTab === 'sources'"
          @click="activeTab = 'sources'"
        >
          <ion-icon :icon="schoolOutline" aria-hidden="true" />
          <span>Plan zajęć</span>
        </button>
        <button
          type="button"
          class="sync-tab-btn"
          :aria-pressed="activeTab === 'subscription'"
          @click="activeTab = 'subscription'"
        >
          <ion-icon :icon="ioniconsRadioOutline" />
          <span>Udostępnij</span>
        </button>
        <button
          type="button"
          class="sync-tab-btn"
          :aria-pressed="activeTab === 'export'"
          @click="activeTab = 'export'"
        >
          <ion-icon :icon="ioniconsDownloadOutline" />
          <span>Eksport</span>
        </button>
        <button
          type="button"
          class="sync-tab-btn"
          :aria-pressed="activeTab === 'import'"
          @click="activeTab = 'import'"
        >
          <ion-icon :icon="ioniconsCloudUploadOutline" />
          <span>Import</span>
        </button>
      </div>
    </ion-header>

    <ion-content ref="content">
      <DuoCalendarSources v-if="activeTab === 'sources'" :key="`${authUser?.id}-${partnershipId}`" />
      <div v-else-if="activeTab === 'subscription'" class="sync-tab-pane">
        <div class="sync-intro-card">
          <h4>Automatyczna synchronizacja</h4>
          <p>
            Google, Apple lub Outlook pobierają wspólne plany z DuoNest we własnym tempie. Zmiany mogą pojawić się z opóźnieniem. Edytuj plany w DuoNest. Połączone zajęcia pozostają w aplikacji.
          </p>
        </div>

        <div v-if="isLoadingFeed && !feedToken" class="sync-intro-card" aria-live="polite">
          <p>Sprawdzam subskrypcję…</p>
        </div>
        <div v-else-if="!feedToken" class="sync-intro-card">
          <p v-if="feedError">{{ feedError }}</p>
          <button type="button" class="dn-button-primary" :disabled="!partnershipId" @click="changeSubscription('create')">
            Utwórz prywatny link
          </button>
        </div>
        <template v-else>
        <div v-if="localOnly" class="sync-intro-card">
          <h4>Subskrypcja testowa</h4>
          <p>Ten link działa tylko lokalnie. Google, Apple i Outlook nie mają dostępu do emulatora.</p>
          <a :href="feedUrls?.url" download="duonest-test.ics" class="dn-button-secondary">Pobierz plik testowy</a>
        </div>
        <template v-else>
        <h4 class="sync-section-title">Aplikacje kalendarza</h4>
        <div class="quick-providers-grid">
          <!-- 1. APPLE CALENDAR (iOS / Mac) -->
          <a
            :href="webcalFeedUrl"
            class="provider-card"
            target="_blank"
            rel="noopener noreferrer"
          >
            <div class="provider-icon-box">
              <ion-icon :icon="ioniconsLogoApple" />
            </div>
            <div class="provider-info">
              <span class="provider-name">Kalendarz Apple</span>
              <span class="provider-sub">iPhone, iPad, Mac (iCal)</span>
            </div>
            <div class="provider-action-pill">
              <span>Subskrybuj</span>
              <ion-icon :icon="ioniconsOpenOutline" />
            </div>
          </a>

          <!-- 2. GOOGLE CALENDAR -->
          <a
            :href="googleCalendarSubscribeUrl"
            class="provider-card"
            target="_blank"
            rel="noopener noreferrer"
          >
            <div class="provider-icon-box">
              <ion-icon :icon="ioniconsLogoGoogle" />
            </div>
            <div class="provider-info">
              <span class="provider-name">Google Calendar</span>
              <span class="provider-sub">Dodaj na komputerze</span>
            </div>
            <div class="provider-action-pill">
              <span>Subskrybuj</span>
              <ion-icon :icon="ioniconsOpenOutline" />
            </div>
          </a>

          <!-- 3. OUTLOOK -->
          <a
            :href="outlookCalendarSubscribeUrl"
            class="provider-card"
            target="_blank"
            rel="noopener noreferrer"
          >
            <div class="provider-icon-box">
              <ion-icon :icon="ioniconsLogoWindows" />
            </div>
            <div class="provider-info">
              <span class="provider-name">Microsoft Outlook</span>
              <span class="provider-sub">Windows, Office 365, Web</span>
            </div>
            <div class="provider-action-pill">
              <span>Subskrybuj</span>
              <ion-icon :icon="ioniconsOpenOutline" />
            </div>
          </a>
        </div>

        </template>
        <div class="feed-copy-box">
          <h4 class="sync-section-title">Prywatny link subskrypcji</h4>
          <p class="feed-copy-help">
            {{ localOnly ? 'Adres w lokalnej wersji aplikacji' : 'Wklej ten adres w kalendarzu jako subskrypcję z internetu.' }}
          </p>
          <div class="feed-input-group">
            <input
              type="text"
              aria-label="Link do subskrypcji"
              readonly
              ref="feedInput" :value="feedUrls?.url"
              class="feed-url-input"
              @click="copyFeedUrl"
            />
            <button
              type="button"
              class="feed-copy-btn"
              :class="{ copied: isCopied }"
              @click="copyFeedUrl"
            >
              <ion-icon :icon="isCopied ? ioniconsCheckmarkOutline : ioniconsCopyOutline" />
              <span>{{ isCopied ? 'Skopiowano' : 'Kopiuj' }}</span>
            </button>
          </div>
          <p class="feed-copy-help">Każdy, kto ma ten link, może czytać terminarz. Zmień link, aby unieważnić poprzedni.</p>
          <div class="feed-input-group">
            <button type="button" class="dn-button-secondary" :disabled="isLoadingFeed" @click="changeSubscription('rotate')">Zmień link</button>
            <button type="button" class="dn-button-secondary" :disabled="isLoadingFeed" @click="changeSubscription('revoke')">Wyłącz subskrypcję</button>
          </div>
          <p v-if="feedError" class="feed-copy-help" role="alert">{{ feedError }}</p>
        </div>
        <!-- INSTRUCTIONS ACCORDION -->
        <DuoNestDisclosure v-if="!localOnly" v-model:expanded="showInstructions" class="sync-instructions-card"
          label="Jak dodać subskrypcję" trigger-class="sync-instruction-trigger">
          <div class="instruction-steps-list">
            <div class="step-item">
              <span class="step-num">1</span>
              <div>
                <strong>iPhone / iPad:</strong> Stuknij powyższy przycisk „Kalendarz Apple”. System wyświetli okno dialogowe z pytaniem o subskrypcję kalendarza Wspólny Terminarz DuoNest. Zatwierdź stukając „Subskrybuj”.
              </div>
            </div>
            <div class="step-item">
              <span class="step-num">2</span>
              <div>
                <strong>Google Calendar:</strong> Na komputerze w sekcji „Inne kalendarze” wybierz „+”, potem „Z adresu URL” i wklej link.
              </div>
            </div>
            <div class="step-item">
              <span class="step-num">3</span>
              <div>
                <strong>Outlook:</strong> Wybierz „Dodaj kalendarz”, potem „Subskrybuj z sieci Web” i wklej link.
              </div>
            </div>
          </div>
        </DuoNestDisclosure>
        </template>
      </div>

      <!-- ============================================== -->
      <!-- EKSPORT PLIKU .ICS                             -->
      <!-- ============================================== -->
      <div v-else-if="activeTab === 'export'" class="sync-tab-pane">
        <div class="sync-intro-card export-intro">
          <h4>Pobierz plik kalendarza (.ics)</h4>
          <p>Plik zawiera wspólne plany ({{ eventsList.length }}) bez zajęć z połączonych kalendarzy.</p>

          <button
            type="button"
            class="export-download-btn"
            @click="handleExportAllEvents"
          >
            <ion-icon :icon="ioniconsDownloadOutline" />
            <span>Pobierz wszystkie plany (.ics)</span>
          </button>
        </div>

        <!-- LIST OF UPCOMING EVENTS WITH INDIVIDUAL ADD -->
        <h4 class="sync-section-title">Eksport pojedynczych planów</h4>
        <div v-if="upcomingEvents.length > 0" class="events-export-list">
          <div
            v-for="evt in upcomingEvents.slice(0, 8)"
            :key="evt.id"
            class="single-export-item"
          >
            <div class="single-item-left">
              <span class="single-event-title">{{ evt.title }}</span>
              <span class="single-event-date">{{ formatReadableDate(evt.start_time) }}</span>
            </div>
            <div class="single-item-actions">
              <a
                :href="getGoogleUrl(evt)"
                target="_blank"
                rel="noopener noreferrer"
                class="quick-action-pill google-pill"
                title="Dodaj do Kalendarza Google"
              >
                <ion-icon :icon="ioniconsLogoGoogle" />
                <span>Google</span>
              </a>
              <button
                type="button"
                class="quick-action-pill ics-pill"
                @click="handleDownloadSingleEvent(evt)"
                title="Pobierz plik .ics dla tego planu"
              >
                <ion-icon :icon="ioniconsCalendarOutline" />
                <span>Apple / .ics</span>
              </button>
            </div>
          </div>
        </div>
        <div v-else class="empty-export-hint">
          Brak nadchodzących planów w terminarzu. Dodaj nowe plany, aby je wyeksportować!
        </div>
      </div>

      <!-- ============================================== -->
      <!-- IMPORT Z PLIKU .ICS                            -->
      <!-- ============================================== -->
      <div v-else class="sync-tab-pane">
        <div class="sync-intro-card import-intro">
          <h4>Importuj plik .ics</h4>
          <p>Import zapisuje jednorazową kopię we wspólnym terminarzu. Dla serii pobieramy terminy od 7 dni wstecz do 120 dni naprzód. Limit wynosi 600 terminów.</p>
        </div>

        <input ref="fileInputRef" type="file" accept=".ics,text/calendar" class="hidden-file-input" @change="handleFileSelect" />
        <button
          type="button"
          class="file-drop-zone" :disabled="isImporting"
          :class="{ 'is-dragging': isDraggingFile, 'has-file': !!uploadedFileName }"
          @dragover.prevent="isDraggingFile = true"
          @dragleave.prevent="isDraggingFile = false"
          @drop.prevent="handleFileDrop"
          @click="triggerFileInput"
        >
          <span class="drop-zone-icon">
            <ion-icon :icon="uploadedFileName ? ioniconsCheckmarkCircleOutline : ioniconsCloudUploadOutline" />
          </span>
          <span class="drop-zone-texts">
            <span class="drop-zone-title">
              {{ uploadedFileName || 'Wybierz lub przeciągnij plik .ics' }}
            </span>
            <span class="drop-zone-sub">
              {{ uploadedFileName ? `Do importu · ${planCount(parsedEvents.length)}` : 'Format iCalendar z Kalendarza Google, Apple lub Outlook' }}
            </span>
          </span>
        </button>

        <!-- PARSED EVENTS PREVIEW -->
        <div v-if="parsedEvents.length > 0" class="parsed-preview-box">
          <div class="parsed-header-row">
            <span class="parsed-heading">ZNALEZIONE WYDARZENIA ({{ parsedEvents.length }})</span>
            <button type="button" class="clear-file-btn" :disabled="isImporting" @click="clearParsedEvents">
              Wyczyść
            </button>
          </div>

          <div class="parsed-items-list">
            <div
              v-for="(pEvt, idx) in parsedEvents"
              :key="idx"
              class="parsed-event-card"
            >
              <div class="parsed-card-header">
                <span class="parsed-cat-pill">{{ getCategoryLabelPl(pEvt.category) }}</span>
                <span class="parsed-date-text">{{ formatReadableDate(pEvt.startTime) }}</span>
              </div>
              <h5 class="parsed-title">{{ pEvt.title }}</h5>
              <p class="parsed-loc" v-if="pEvt.location">
                <ion-icon :icon="ioniconsLocationOutline" />
                <span>{{ pEvt.location }}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            class="import-submit-btn"
            :disabled="isImporting"
            @click="handleImportParsedEvents"
          >
            <ion-icon :icon="ioniconsCheckmarkOutline" />
            <span>{{ isImporting ? 'Importowanie…' : `Zaimportuj ${planCount(parsedEvents.length)}` }}</span>
          </button>
        </div>
      </div>
    </ion-content>
  </ion-modal>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { schoolOutline } from 'ionicons/icons'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { useDuoState } from '~/composables/useDuoState'
import DuoCalendarSources from '~/components/DuoCalendarSources.vue'
import DuoNestDisclosure from '~/components/DuoNestDisclosure.vue'
import DuoNestIcon from '~/components/DuoNestIcon.vue'
import type { EventItem } from '~/types/duo'
import {
  generateIcsCalendar,
  generateSingleEventIcs,
  downloadIcsFile,
  generateGoogleCalendarUrl,
  generateGoogleCalendarSubscribeUrl,
  generateOutlookCalendarSubscribeUrl,
  getCalendarFeedUrls,
  newCalendarEvents,
  getCategoryLabelPl,
  type ParsedIcsEvent
} from '~/utils/calendarSync'

const props = defineProps<{
  isOpen: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const {
  partnership,
  authUser,
  eventsList,
  addEvent,
  triggerToast
} = useDuoState()

const activeTab = ref<'sources' | 'subscription' | 'export' | 'import'>('sources')
const content = ref<{ $el: HTMLIonContentElement }>()
const showInstructions = ref(false)
const isCopied = ref(false)
const fileInputRef = ref<HTMLInputElement | null>(null)
const isDraggingFile = ref(false)
const uploadedFileName = ref('')
const parsedEvents = ref<ParsedIcsEvent[]>([])
const isImporting = ref(false)
const plural = new Intl.PluralRules('pl-PL')
function planCount(count: number) {
  const form = plural.select(count)
  return count + (form === 'one' ? ' plan' : form === 'few' ? ' plany' : ' planów')
}
let fileRequest = 0
const feedInput = ref<HTMLInputElement | null>(null)
const localOnly = import.meta.dev && useAppConfig().firebaseUseEmulators

const partnershipId = computed(() => partnership.value?.id || null)
const feedToken = ref<string | null>(null)
const feedError = ref('')
const isLoadingFeed = ref(false)
let feedRequest = 0

const changeSubscription = async (action: 'status' | 'create' | 'rotate' | 'revoke') => {
  if (!props.isOpen || !partnershipId.value) return
  const request = ++feedRequest
  isLoadingFeed.value = true
  feedError.value = ''
  isCopied.value = false
  try {
    const { token } = await getFirebaseBridge().callApi<{ token: string | null }>('/api/calendar/subscription', { action })
    if (request === feedRequest) feedToken.value = token
  } catch {
    if (request === feedRequest) feedError.value = 'Nie udało się zapisać lub odczytać subskrypcji. Spróbuj ponownie.'
  } finally {
    if (request === feedRequest) isLoadingFeed.value = false
  }
}

watch([() => props.isOpen, partnershipId, () => authUser.value?.id], ([open]) => {
  clearParsedEvents()
  feedRequest++
  feedToken.value = null
  feedError.value = ''
  isLoadingFeed.value = false
  isCopied.value = false
  if (open) activeTab.value = 'sources'
}, { immediate: true })

watch(activeTab, tab => {
  content.value?.$el.scrollToTop(0)
  if (tab === 'subscription' && !feedToken.value && !isLoadingFeed.value) void changeSubscription('status')
}, { flush: 'post' })

const feedUrls = computed(() => feedToken.value ? getCalendarFeedUrls(feedToken.value, localOnly ? window.location.origin : undefined) : null)
const webcalFeedUrl = computed(() => feedUrls.value?.webcalUrl)
const googleCalendarSubscribeUrl = computed(() => webcalFeedUrl.value ? generateGoogleCalendarSubscribeUrl(webcalFeedUrl.value) : undefined)
const outlookCalendarSubscribeUrl = computed(() => feedUrls.value?.webcalUrl ? generateOutlookCalendarSubscribeUrl(feedUrls.value.url) : undefined)

const upcomingEvents = computed(() => {
  if (!props.isOpen || activeTab.value !== 'export') return []
  const now = Date.now()
  return eventsList.value.filter(e => !e.is_completed && Date.parse(e.end_time || e.start_time) >= now)
    .sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time))
})

const handleClose = () => {
  emit('close')
}

const copyFeedUrl = async () => {
  const url = feedUrls.value?.url
  if (!url) return
  try {
    await navigator.clipboard.writeText(url)
    if (url !== feedUrls.value?.url) return
    isCopied.value = true
    triggerToast('Skopiowano link')
    setTimeout(() => { isCopied.value = false }, 2500)
  } catch {
    feedInput.value?.select()
    triggerToast('Skopiuj zaznaczony link ręcznie')
  }
}

const handleExportAllEvents = async () => {
  try {
    const calendarName = partnership.value?.nest_name
      ? `DuoNest - ${partnership.value.nest_name}`
      : 'DuoNest - Wspólny Terminarz'
    const icsContent = generateIcsCalendar(eventsList.value, calendarName)
    await downloadIcsFile('duonest-terminarz.ics', icsContent)
  } catch (err) {
    if ((err as Error).name === 'AbortError') return
    triggerToast('Błąd pobierania pliku')
  }
}

const handleDownloadSingleEvent = async (event: EventItem) => {
  try {
    const icsContent = generateSingleEventIcs(event)
    const filename = `${event.title.replace(/[^a-zA-Z0-9żźćńółęąśŻŹĆŃÓŁĘĄŚ_-]/g, '_')}.ics`
    await downloadIcsFile(filename, icsContent)
  } catch (err) {
    if ((err as Error).name === 'AbortError') return
    triggerToast('Błąd pobierania planu')
  }
}

const getGoogleUrl = (event: EventItem) => {
  return generateGoogleCalendarUrl(event)
}

const formatReadableDate = (dateStr: string) => {
  if (!dateStr) return ''
  try {
    const d = new Date(dateStr)
    if (isNaN(d.getTime())) return dateStr
    return d.toLocaleDateString('pl-PL', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    })
  } catch (_) {
    return dateStr
  }
}

const triggerFileInput = () => {
  fileInputRef.value?.click()
}

const handleFileSelect = (event: Event) => {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (file) processIcsFile(file)
}

const handleFileDrop = (event: DragEvent) => {
  isDraggingFile.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) processIcsFile(file)
}

const processIcsFile = async (file: File) => {
  if (isImporting.value) return
  clearParsedEvents()
  const request = fileRequest
  if (file.size > 2 * 1024 * 1024) {
    triggerToast('Limit pliku to 2 MB.', { type: 'warning' })
    return
  }
  uploadedFileName.value = file.name
  try {
    const [text, { parseIcsContent }] = await Promise.all([file.text(), import('~/utils/calendarImport')])
    if (request !== fileRequest) return
    const events = parseIcsContent(text)
    const parsed = newCalendarEvents(events, eventsList.value)
    if (parsed.length === 0) {
      triggerToast(events.length ? 'Te plany są już w terminarzu' : 'Brak wydarzeń w pliku')
    } else {
      parsedEvents.value = parsed
      if (events.length !== parsed.length) triggerToast(`Pominięto powtarzające się plany (${events.length - parsed.length}).`)
    }
  } catch (err) {
    if (request !== fileRequest) return
    clearParsedEvents()
    triggerToast('Sprawdź format pliku .ics, daty i liczbę terminów.', { type: 'warning' })
  }
}

function clearParsedEvents() {
  fileRequest++
  parsedEvents.value = []
  uploadedFileName.value = ''
  if (fileInputRef.value) fileInputRef.value.value = ''
}

const handleImportParsedEvents = async () => {
  if (parsedEvents.value.length === 0 || isImporting.value) return
  isImporting.value = true
  const request = fileRequest
  let count = 0
  try {
    parsedEvents.value = newCalendarEvents(parsedEvents.value, eventsList.value)
    for (const evt of parsedEvents.value) {
      if (request !== fileRequest) return
      const saved = await addEvent(
        evt.title,
        evt.category,
        evt.startTime,
        evt.description || '',
        evt.location || '',
        evt.endTime || '',
        false,
        'Import z kalendarza',
        true
      )
      if (request !== fileRequest) return
      if (!saved) throw new Error()
      count++
    }
    triggerToast(`Zaimportowano ${planCount(count)}`)
    clearParsedEvents()
    emit('close')
  } catch (err) {
    if (request !== fileRequest) return
    parsedEvents.value = parsedEvents.value.slice(count)
    triggerToast(`Zapisano ${count}. Spróbuj ponownie zaimportować pozostałe plany.`, { type: 'warning' })
  } finally {
    isImporting.value = false
  }
}
</script>

<style scoped>
.sync-tabs-row {
  display: grid;
  grid-template-columns: 1.15fr 1.2fr 1fr 1fr;
  gap: 3px;
  margin: 0 clamp(8px, 3vw, 20px) 10px;
  padding: 3px;
  border-radius: 16px;
  background: var(--dn-accent);
}
.sync-tab-btn {
  --dn-button-surface: var(--dn-button-state, transparent);
  --dn-button-ink: var(--dn-accent-ink);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 0;
  min-height: 44px;
  padding: 3px;
  border-radius: 13px;
  font-size: clamp(11px, 3.2vw, 13px);
  font-weight: 700;
  line-height: 1.2;
}
.sync-tab-btn > ion-icon {
  position: relative;
  inset-block-start: -1px;
  display: block;
  flex: none;
  width: 1em;
  height: 1em;
  font-size: 14px;
  color: var(--dn-accent-ink);
}
.sync-tab-btn[aria-pressed="true"] { --dn-button-surface: var(--dn-bg); }
@media (max-width: 520px) {
  .sync-tab-btn { flex-direction: column; min-height: 48px; }
  .sync-tab-btn > ion-icon { font-size: 17px; }
}

.sync-tab-pane {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding-bottom: 40px;
}

/* Intro cards */
.sync-intro-card {
  background: var(--dn-bg);
  border: 1px solid var(--dn-line);
  border-radius: 18px;
  padding: 16px;
  box-shadow: none;
}

.sync-intro-card h4 {
  margin: 0 0 6px 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--dn-ink);
}

.sync-intro-card p {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--dn-muted);
}

.sync-section-title { margin: 0; color: var(--dn-ink); font-size: 15px; font-weight: 750; }

/* Quick Providers List */
.quick-providers-grid {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.provider-card {
  display: flex;
  align-items: center;
  gap: 14px;
  background: var(--dn-bg);
  border: 1px solid var(--dn-line);
  border-radius: 16px;
  padding: 12px 14px;
  text-decoration: none;
  color: inherit;
  transition: all 0.2s ease;
  box-shadow: none;
}

.provider-card:active {
  transform: scale(0.98);
}

.provider-icon-box {
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
  width: 42px;
  height: 42px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22px;
  flex-shrink: 0;
}

.provider-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.provider-name {
  font-size: 14px;
  font-weight: 700;
  color: var(--dn-ink);
}

.provider-sub {
  font-size: 11.5px;
  color: var(--dn-muted);
  margin-top: 2px;
}

.provider-action-pill {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 500;
  color: var(--dn-ink);
  background: var(--dn-soft);
  padding: 6px 12px;
  border-radius: 999px;
  flex-shrink: 0;
}

/* Feed Copy Box */
.feed-copy-box {
  display: grid;
  gap: 8px;
  background: var(--dn-bg);
  border: 1px solid var(--dn-line);
  border-radius: 16px;
  padding: 14px;
}

.feed-copy-help {
  margin: 0 0 10px 0;
  font-size: 12px;
  color: var(--dn-muted);
  line-height: 1.4;
}

.feed-input-group {
  display: flex;
  gap: 8px;
}

.feed-url-input {
  flex: 1;
  min-width: 0;
  border: 1px solid var(--dn-field-line);
  border-radius: 10px;
  padding: 9px 12px;
  font-size: 12px;
  color: var(--dn-accent-ink);
  background: var(--dn-canvas);
  font-family: monospace;
}

.feed-copy-btn {
  --dn-button-ink: var(--dn-accent-ink);
  min-height: 44px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 9px 16px;
  border-radius: 10px;
  border: none;
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.2s ease;
  white-space: nowrap;
  flex-shrink: 0;
}

.feed-copy-btn.copied {
  --dn-button-state: var(--dn-accent-deep);
}

/* Instructions card */
.sync-instructions-card {
  background: var(--dn-bg);
  border: 1px solid var(--dn-line);
  border-radius: 16px;
  overflow: hidden;
}

.sync-instructions-card :deep(.sync-instruction-trigger) {
  --dn-button-surface: var(--dn-button-state, var(--dn-accent));
  --dn-button-ink: var(--dn-accent-ink);
  min-height: 44px;
  padding: 8px 10px;
  border-radius: 13px;
  font-weight: 700;
}

.instruction-steps-list {
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  border-top: 1px solid var(--dn-line);
}

.step-item {
  display: flex;
  gap: 10px;
  font-size: 12px;
  color: var(--dn-muted);
  line-height: 1.45;
}

.step-num {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--dn-line);
  color: var(--dn-ink);
  font-size: 11px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin-top: 1px;
}

/* Export tab */
.export-download-btn {
  --dn-button-ink: var(--dn-accent-ink);
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  margin-top: 14px;
  padding: 12px 16px;
  border-radius: 12px;
  border: none;
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.2s ease;
}

.export-download-btn:active {
  transform: scale(0.98);
}

.events-export-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.single-export-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: var(--dn-bg);
  border: 1px solid var(--dn-line);
  border-radius: 12px;
  padding: 10px 14px;
}

.single-item-left {
  display: flex;
  flex-direction: column;
  min-width: 0;
  margin-right: 10px;
}

.single-event-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--dn-ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.single-event-date {
  font-size: 11px;
  color: var(--dn-muted);
  margin-top: 2px;
}

.single-item-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}

.quick-action-pill {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 700;
  padding: 5px 9px;
  border-radius: 8px;
  border: 1px solid var(--dn-line);
  background: var(--dn-canvas);
  color: var(--dn-accent-ink);
  text-decoration: none;
  cursor: pointer;
  transition: all 0.15s ease;
}

.quick-action-pill:active {
  transform: scale(0.96);
}

.google-pill {
  background: var(--dn-accent);
  border-color: var(--dn-field-line);
  color: var(--dn-accent-ink);
}

.empty-export-hint {
  text-align: center;
  padding: 24px 16px;
  color: var(--dn-muted);
  font-size: 13px;
  background: var(--dn-bg);
  border: 1px dashed var(--dn-field-line);
  border-radius: 14px;
}

/* Import tab */
.file-drop-zone {
  --dn-button-surface: var(--dn-button-state, var(--dn-accent));
  --dn-button-ink: var(--dn-accent-ink);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 28px 16px;
  background: var(--dn-bg);
  border: 2px dashed var(--dn-accent-press);
  border-radius: 18px;
  cursor: pointer;
  transition: all 0.2s ease;
}

.file-drop-zone.is-dragging {
  border-color: var(--dn-accent-ink);
  background: var(--dn-canvas);
}

.file-drop-zone.has-file {
  border-color: var(--dn-accent-ink);
  background: var(--dn-canvas);
}

.hidden-file-input {
  display: none;
}

.drop-zone-icon {
  font-size: 38px;
  color: var(--dn-muted);
  margin-bottom: 8px;
}

.file-drop-zone.has-file .drop-zone-icon {
  color: var(--dn-accent-ink);
}

.drop-zone-title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--dn-ink);
  display: block;
}

.drop-zone-sub {
  font-size: 11.5px;
  color: var(--dn-muted);
  margin-top: 3px;
  display: block;
}

.parsed-preview-box {
  background: var(--dn-bg);
  border: 1px solid var(--dn-line);
  border-radius: 18px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.parsed-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.parsed-heading {
  font-size: 11px;
  font-weight: 700;
  color: var(--dn-muted);
  letter-spacing: 0.5px;
}

.clear-file-btn {
  background: transparent;
  border: none;
  color: var(--dn-accent-ink);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.parsed-items-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 240px;
  overflow-y: auto;
}

.parsed-event-card {
  background: var(--dn-canvas);
  border: 1px solid var(--dn-line);
  border-radius: 12px;
  padding: 10px 12px;
}

.parsed-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 4px;
}

.parsed-cat-pill {
  font-size: 10px;
  font-weight: 700;
  color: var(--dn-ink);
  background: var(--dn-line);
  padding: 2px 6px;
  border-radius: 4px;
}

.parsed-date-text {
  font-size: 11px;
  color: var(--dn-muted);
}

.parsed-title {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
  color: var(--dn-ink);
}

.parsed-loc {
  margin: 4px 0 0 0;
  font-size: 11px;
  color: var(--dn-muted);
  display: flex;
  align-items: center;
  gap: 4px;
}

.import-submit-btn {
  --dn-button-ink: var(--dn-accent-ink);
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  padding: 12px 16px;
  border-radius: 12px;
  border: none;
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.2s ease;
}

.import-submit-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
</style>
