<template>
  <ion-page class="section-page section-page--drawing">
    <ion-header class="ion-no-border" :translucent="true">
      <DuoSectionBack to="/tabs/leisure" label="Wróć do rozrywki" />
      <ion-toolbar>
        <div class="dn-page-header">
          <h1 class="dn-header-title">{{ FEATURE_DETAILS.drawing.label }}</h1>
        </div>
      </ion-toolbar>
    </ion-header>

    <ion-content :fullscreen="true" class="drawing-content">
      <main class="drawing-page">
        <section class="dn-card drawing-calendar" aria-label="Wybierz dzień rysunku">
          <div class="drawing-month">
            <button type="button" class="dn-header-btn dn-header-btn--icon" aria-label="Poprzedni miesiąc" @click="changeMonth(-1)">
              <ion-icon :icon="chevronBackOutline" aria-hidden="true" />
            </button>
            <h2 aria-live="polite">{{ monthFormat.format(displayMonth) }}</h2>
            <button type="button" class="dn-header-btn dn-header-btn--icon" aria-label="Następny miesiąc" :disabled="isCurrentMonth" @click="changeMonth(1)">
              <ion-icon :icon="chevronForwardOutline" aria-hidden="true" />
            </button>
          </div>

          <div ref="dayStrip" class="drawing-days" role="group" aria-label="Dni miesiąca" data-no-swipe>
            <button
              v-for="day in days" :key="day.getTime()" type="button"
              :aria-label="dateFormat.format(day)"
              :aria-pressed="day.getTime() === selectedDay.getTime()"
              :aria-current="day.getTime() === today.getTime() ? 'date' : undefined"
              @click="preferredDay = doodleDayKey(day)"
            >
              <span aria-hidden="true">{{ weekdayFormat.format(day) }}</span>
              <span class="drawing-day-number" aria-hidden="true">{{ day.getDate() }}</span>
            </button>
          </div>
          <p v-if="partnership && loading" role="status">Wczytywanie archiwum…</p>
          <div v-else-if="loadFailed" class="drawing-empty" role="status">
            <p>Nie udało się wczytać archiwum.</p>
            <button type="button" class="dn-header-btn dn-header-btn--soft" @click="retryCount++">Spróbuj ponownie</button>
          </div>
          <p v-else-if="partnership && !days.length" role="status">W tym miesiącu nie ma zapisanych rysunków.</p>
        </section>

        <section v-if="days.length || !partnership" class="dn-card drawing-card" aria-labelledby="drawing-date">
          <div class="drawing-card-heading">
            <DuoNestIcon name="doodle" tile />
            <div>
              <span v-if="isToday" class="drawing-today-label">Dzisiaj</span>
              <h2 id="drawing-date" aria-live="polite">{{ dateFormat.format(selectedDay) }}</h2>
            </div>
            <button v-if="!isToday" type="button" class="dn-header-btn dn-header-btn--soft" @click="selectToday">Wróć do dziś</button>
          </div>
          <div v-if="statusMessage" class="drawing-preview drawing-preview--empty">
            <div class="drawing-empty">
              <p role="status">{{ statusMessage }}</p>
            </div>
          </div>
          <div v-else class="drawing-entries">
            <section v-for="entry in drawingEntries" :key="entry.role" class="drawing-entry">
              <h3>{{ entry.title }}</h3>
              <button
                v-if="entry.doodle?.strokes.length"
                type="button"
                class="drawing-preview drawing-preview-button dn-button-preview"
                :aria-label="`Powiększ: ${entry.title}`"
                @click="openViewer(entry)"
              >
                <canvas
                  v-doodle-preview="entry.doodle.strokes"
                  :width="DOODLE_WIDTH" :height="DOODLE_HEIGHT"
                  aria-hidden="true"
                  @contextrestored="redrawDoodle($event.currentTarget as HTMLCanvasElement, entry.doodle?.strokes ?? [])"
                />
                <span class="drawing-preview-icon" aria-hidden="true">
                  <ion-icon :icon="expandOutline" />
                </span>
              </button>
              <div v-else class="drawing-preview drawing-preview--empty">
                <p class="drawing-empty">{{ entry.emptyMessage }}</p>
              </div>
              <button
                v-if="entry.role === 'own' && isToday"
                type="button"
                class="dn-button-primary drawing-edit"
                :disabled="!ownDoodleLoaded"
                @click="editorOpen = true"
              >
                <ion-icon :icon="brushOutline" aria-hidden="true" />
                {{ entry.doodle?.strokes.length ? 'Edytuj mój rysunek' : 'Narysuj dla drugiej osoby' }}
              </button>
            </section>
          </div>
        </section>
      </main>
    </ion-content>
    <ion-modal
      :is-open="viewerOpen"
      aria-labelledby="drawing-viewer-title"
      class="drawing-viewer dn-pastel-sheet section-page section-page--drawing"
      @didDismiss="closeViewer"
    >
      <div class="drawing-viewer-layout">
        <header class="drawing-viewer-header">
          <div v-if="viewedDrawing">
            <h2 id="drawing-viewer-title">{{ viewedDrawing.title }}</h2>
            <p>{{ dateFormat.format(viewedDrawing.day) }}</p>
          </div>
          <button type="button" class="dn-header-btn dn-header-btn--icon" aria-label="Zamknij podgląd" @click="viewerOpen = false">
            <ion-icon :icon="closeOutline" aria-hidden="true" />
          </button>
        </header>
        <div ref="zoomStage" class="drawing-zoom-stage">
          <canvas
            ref="zoomCanvas"
            :width="DOODLE_WIDTH" :height="DOODLE_HEIGHT"
            :style="{ width: zoom * 100 + '%' }"
            role="img"
            :aria-label="viewedDrawing?.title"
            @contextrestored="renderZoom"
          />
        </div>
        <div class="drawing-zoom-controls" role="group" aria-label="Powiększenie">
          <button type="button" class="dn-header-btn dn-header-btn--icon" aria-label="Pomniejsz" :disabled="zoom === 1" @click="changeZoom(-0.5)">
            <ion-icon :icon="removeOutline" aria-hidden="true" />
          </button>
          <output aria-live="polite">{{ zoom * 100 }}%</output>
          <button type="button" class="dn-header-btn dn-header-btn--icon" aria-label="Przybliż" :disabled="zoom === 3" @click="changeZoom(0.5)">
            <ion-icon :icon="addOutline" aria-hidden="true" />
          </button>
        </div>
      </div>
    </ion-modal>
    <DuoDoodleModal
      :is-open="editorOpen"
      class="dn-pastel-sheet section-page section-page--drawing"
      @close="editorOpen = false"
    />
  </ion-page>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import type { Directive } from 'vue'
import { addOutline, brushOutline, chevronBackOutline, chevronForwardOutline, closeOutline, expandOutline, removeOutline } from 'ionicons/icons'
import type { DuoDoodle, DuoDoodleStroke } from '~/types/duo'
import DuoNestIcon from '~/components/DuoNestIcon.vue'
import { DOODLE_HEIGHT, DOODLE_WIDTH, doodleDayKey, doodleForDay, redrawDoodle } from '~/utils/duoDoodle'
import { FEATURE_DETAILS } from '~/utils/duoPersonalizationUi'

const { partnership, currentUser, partnerUser, ownDoodle, partnerDoodle, ownDoodleLoaded, partnerDoodleLoaded, readDoodleMonth } = useDuoState()
const router = useRouter()
const route = router.currentRoute
const active = computed(() => route.value.name === 'tabs-drawing')
const today = useDoodleToday()
const displayMonth = ref(new Date(today.value.getFullYear(), today.value.getMonth(), 1))
const preferredDay = ref(doodleDayKey(today.value))
const editorOpen = ref(false)
const viewerOpen = ref(false)
const zoom = ref(1)
const dayStrip = ref<HTMLDivElement | null>(null)
const zoomStage = ref<HTMLDivElement | null>(null)
const zoomCanvas = ref<HTMLCanvasElement | null>(null)
const archive = shallowRef<Awaited<ReturnType<typeof readDoodleMonth>> | null>(null)
const viewedDrawing = shallowRef<{ title: string; day: Date; doodle: DuoDoodle } | null>(null)
const loading = ref(false)
const loadFailed = ref(false)
const retryCount = ref(0)

const monthFormat = new Intl.DateTimeFormat('pl-PL', { month: 'long', year: 'numeric' })
const weekdayFormat = new Intl.DateTimeFormat('pl-PL', { weekday: 'short' })
const dateFormat = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' })
const isCurrentMonth = computed(() => displayMonth.value.getFullYear() === today.value.getFullYear() &&
  displayMonth.value.getMonth() === today.value.getMonth())
const days = computed(() => {
  const year = displayMonth.value.getFullYear()
  const month = displayMonth.value.getMonth()
  const lastDay = isCurrentMonth.value ? today.value.getDate() : new Date(year, month + 1, 0).getDate()
  const available: Date[] = []
  for (let n = 1; n <= lastDay; n++) {
    const day = new Date(year, month, n)
    const entry = archive.value?.get(doodleDayKey(day))
    if (day.getTime() === today.value.getTime() || entry?.own?.strokes.length ||
        entry?.partner?.strokes.length || entry?.legacy?.strokes.length) available.push(day)
  }
  return available
})
const selectedDay = computed(() => days.value.find(day => doodleDayKey(day) === preferredDay.value) ??
  days.value.at(-1) ?? displayMonth.value)
const isToday = computed(() => selectedDay.value.getTime() === today.value.getTime())
const drawings = computed(() => {
  const archived = archive.value?.get(doodleDayKey(selectedDay.value))
  if (!isToday.value) return archived
  const pid = partnership.value?.id
  return {
    own: doodleForDay(ownDoodle.value, today.value, pid, currentUser.value.id) ?? archived?.own,
    partner: doodleForDay(partnerDoodle.value, today.value, pid, partnerUser.value?.id) ?? archived?.partner,
    legacy: null
  }
})

const drawingEntries = computed(() => {
  const { own, partner, legacy } = drawings.value ?? {}
  if (legacy && !own && !partner) return [{ role: 'legacy', title: 'Rysunek archiwalny', doodle: legacy, emptyMessage: '' }]
  const emptyMessage = (loaded: boolean) => {
    if (!isToday.value) return 'Brak rysunku z tego dnia.'
    return loaded ? 'Jeszcze bez rysunku.' : 'Wczytywanie rysunku…'
  }
  return [
    { role: 'own', title: 'Mój rysunek', doodle: own, emptyMessage: emptyMessage(ownDoodleLoaded.value) },
    { role: 'partner', title: 'Rysunek od drugiej osoby', doodle: partner, emptyMessage: emptyMessage(partnerDoodleLoaded.value) }
  ]
})

const statusMessage = computed(() => {
  if (!partnership.value) return 'Połączcie się w parę, aby wysyłać sobie rysunki.'
  return ''
})

function selectToday() {
  if (!isCurrentMonth.value) displayMonth.value = new Date(today.value.getFullYear(), today.value.getMonth(), 1)
  preferredDay.value = doodleDayKey(today.value)
}

function changeMonth(offset: number) {
  displayMonth.value = new Date(displayMonth.value.getFullYear(), displayMonth.value.getMonth() + offset, 1)
  preferredDay.value = ''
}

const vDoodlePreview: Directive<HTMLCanvasElement, readonly DuoDoodleStroke[]> = {
  mounted: (canvas, { value }) => redrawDoodle(canvas, value),
  updated: (canvas, { value, oldValue }) => {
    if (value !== oldValue) redrawDoodle(canvas, value)
  }
}

function openViewer({ title, doodle }: { title: string; doodle?: DuoDoodle | null }) {
  if (!doodle) return
  viewedDrawing.value = { title, doodle, day: selectedDay.value }
  zoom.value = 1
  viewerOpen.value = true
}

function closeViewer() {
  viewerOpen.value = false
  viewedDrawing.value = null
}

function renderZoom() {
  redrawDoodle(zoomCanvas.value, viewedDrawing.value?.doodle.strokes ?? [])
}

async function changeZoom(step: number) {
  const stage = zoomStage.value
  const image = zoomCanvas.value
  if (!stage || !image) return

  const stageBounds = stage.getBoundingClientRect()
  const imageBounds = image.getBoundingClientRect()
  const x = (stageBounds.left + stage.clientWidth / 2 - imageBounds.left) / imageBounds.width
  const y = (stageBounds.top + stage.clientHeight / 2 - imageBounds.top) / imageBounds.height
  zoom.value += step
  await nextTick()
  stage.scrollLeft = x * image.offsetWidth - stage.clientWidth / 2
  stage.scrollTop = y * image.offsetHeight - stage.clientHeight / 2
}

function centerSelectedDay() {
  const strip = dayStrip.value
  if (!active.value || !strip?.clientWidth) return
  const button = strip.querySelector<HTMLElement>('[aria-pressed="true"]')
  if (button) strip.scrollLeft = button.offsetLeft - (strip.clientWidth - button.offsetWidth) / 2
}

watch(active, (visible) => {
  if (visible) selectToday()
  else {
    viewerOpen.value = false
    editorOpen.value = false
  }
}, { immediate: true })
watch(() => active.value && route.value.query.day === 'today', (requested) => {
  if (!requested) return
  selectToday()
  closeViewer()
  const { day, ...query } = route.value.query
  void router.replace({ path: route.value.path, query, hash: route.value.hash })
}, { immediate: true })
watch(() => partnership.value?.id, () => {
  viewerOpen.value = false
  editorOpen.value = false
})
watch(today, (_next, previous) => {
  if (preferredDay.value === doodleDayKey(previous)) selectToday()
})
watch([active, selectedDay, dayStrip], centerSelectedDay, { flush: 'post' })
watch(dayStrip, (strip, _, onCleanup) => {
  if (!strip) return
  const observer = new ResizeObserver(centerSelectedDay)
  observer.observe(strip)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })

watch([active, displayMonth, () => partnership.value?.id, () => currentUser.value.id, () => partnership.value?.partner1_id,
  () => partnership.value?.partner2_id, today, retryCount], async ([visible, month, pid, ownId], _, onCleanup) => {
  archive.value = null
  loading.value = false
  loadFailed.value = false
  if (!visible || !pid || !ownId) return

  let stale = false
  onCleanup(() => { stale = true })
  loading.value = true
  try {
    const archived = await readDoodleMonth(pid, month)
    if (!stale) archive.value = archived
  } catch {
    if (!stale) loadFailed.value = true
  } finally {
    if (!stale) loading.value = false
  }
}, { immediate: true })
watch([zoomCanvas, viewedDrawing], renderZoom, { flush: 'post' })
</script>

<style scoped>
.drawing-content { --padding-bottom: calc(105px + env(safe-area-inset-bottom, 0px)); }
.dn-page-header,.drawing-page {
  max-width: 680px;
  margin-inline: auto;
  padding-inline: clamp(12px, 4vw, 24px);
}
.dn-page-header h1 { margin: 0; font-size: clamp(25px, 7vw, 32px); }
.drawing-page {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  padding-block: 12px 20px;
}

.drawing-calendar,.drawing-card {
  margin: 0;
  padding: clamp(10px, 3.8vw, 18px);
  border-radius: 28px;
}
.drawing-month {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
}

.drawing-month h2,
.drawing-card-heading h2 {
  margin: 0;
  font-size: clamp(16px, 4.6vw, 20px);
  font-weight: 750;
}
.drawing-month button { width: 44px; min-height: 44px; border-radius: 50%; flex: none; }

.drawing-month h2::first-letter {
  text-transform: uppercase;
}

.drawing-month button:disabled {
  opacity: 0.4;
}

.drawing-days {
  position: relative;
  display: flex;
  gap: 2px;
  overflow-x: auto;
  overscroll-behavior-inline: contain;
  padding-block: 4px 6px;
}

.drawing-days button {
  --dn-button-surface: var(--dn-button-state, transparent);
  display: grid;
  justify-items: center;
  align-content: center;
  gap: 3px;
  flex: 0 0 44px;
  min-height: 58px;
  padding: 3px 0;
  border-radius: 15px;
  font-weight: 600;
}

.drawing-days button span:first-child {
  color: var(--dn-muted);
  font-size: 11px;
  font-weight: 700;
}
.drawing-day-number {
  display: grid;
  place-items: center;
  width: 34px;
  aspect-ratio: 1;
  border: 2px solid color-mix(in srgb, var(--dn-icon-coral) 50%, var(--dn-bg));
  border-radius: 50%;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}
.drawing-days button[aria-current="date"] .drawing-day-number { border-color: var(--dn-accent-ink); }
.drawing-days button[aria-pressed="true"] { --dn-button-surface: transparent; }
.drawing-days button[aria-pressed="true"]:not(:focus-visible) { outline: 0; }
.drawing-days button[aria-pressed="true"] .drawing-day-number { border-color: var(--dn-accent-ink); background: var(--dn-accent-deep); font-weight: 800; }

.drawing-days button:disabled {
  opacity: 0.4;
}

.drawing-card {
  display: grid;
  gap: 12px;
}
.drawing-card-heading {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
}
.drawing-card-heading > .nest-icon { font-size: 19px; }
.drawing-card-heading button { padding-inline: 9px; min-height: 44px; font-size: 12px; }
.drawing-today-label { display: block; color: var(--dn-muted); font-size: 11px; font-weight: 700; }

.drawing-entries {
  display: grid;
  gap: 16px;
}

@media (min-width: 520px) {
  .drawing-entries {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.drawing-entry {
  display: grid;
  align-content: start;
  gap: 6px;
  min-width: 0;
}

.drawing-entry h3 {
  margin: 0;
  font-size: 0.9rem;
  font-weight: 750;
}

.drawing-preview {
  display: grid;
  place-items: center;
  aspect-ratio: 2 / 1;
  border: 1px solid var(--dn-line);
  border-radius: 20px;
  background: var(--dn-bg);
}
.drawing-preview--empty {
  min-height: 104px;
  padding: 8px;
  background: radial-gradient(circle, var(--dn-accent-deep) 1px, transparent 1.5px) 0 0 / 14px 14px, var(--dn-canvas);
}

.drawing-preview canvas {
  display: block;
  width: 100%;
  height: auto;
}

.drawing-preview-button {
  position: relative;
  width: 100%;
  padding: 0;
  overflow: hidden;
  color: var(--dn-ink);
  cursor: zoom-in;
}

.drawing-preview-icon {
  position: absolute;
  right: 8px;
  bottom: 8px;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border: 1px solid var(--dn-line);
  border-radius: 50%;
  background: var(--dn-bg);
}

.drawing-viewer {
  --width: min(100%, 1100px);
  --height: 100%;
  --border-radius: 0;
  --background: var(--dn-canvas);
}

.drawing-viewer-layout {
  display: grid;
  grid-template: auto minmax(0, 1fr) auto / minmax(0, 1fr);
  height: 100%;
  padding: max(8px, env(safe-area-inset-top)) 12px max(8px, env(safe-area-inset-bottom));
}

.drawing-viewer-header,
.drawing-zoom-controls {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 10px;
  border: 1px solid var(--dn-line);
  border-radius: 20px;
  background: var(--dn-bg);
}

.drawing-viewer-header {
  justify-content: space-between;
  background: var(--dn-accent);
}

.drawing-viewer-header h2 {
  margin: 0;
  font: 600 clamp(1rem, 4.6vw, 1.25rem) var(--dn-serif);
}

.drawing-viewer-header p {
  margin: 2px 0 0;
  color: var(--dn-muted);
  font-size: 0.8rem;
}

.drawing-viewer-header button {
  flex: none;
}

.drawing-zoom-stage {
  display: flex;
  overflow: auto;
  overscroll-behavior: contain;
}

.drawing-zoom-stage canvas {
  flex: none;
  height: auto;
  margin-block: auto;
  background: var(--dn-bg);
  border-radius: 16px;
}

.drawing-zoom-controls {
  justify-content: center;
}

.drawing-zoom-controls output {
  min-width: 4em;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.drawing-zoom-controls button:disabled {
  opacity: 0.4;
}

.drawing-empty {
  display: grid;
  justify-items: center;
  gap: 6px;
  margin: 0;
  padding: 12px;
  border-radius: 16px;
  background: var(--dn-bg);
  text-align: center;
  color: var(--dn-muted);
}

.drawing-empty p {
  margin: 0;
}

.drawing-edit {
  display: inline-flex;
  min-height: 44px;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin: 0;
  border-radius: 999px;
}
</style>
