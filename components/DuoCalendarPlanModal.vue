<template>
  <ion-modal
    :is-open="opened" class="dn-form-sheet-modal dn-pastel-sheet section-page section-page--calendar plan-sheet"
    aria-labelledby="plan-heading" data-no-swipe="true"
    :breakpoints="[0, 1]" :initial-breakpoint="1" :expand-to-scroll="false" :handle="true"
    :can-dismiss="canDismiss" @didDismiss="opened = false" @didPresent="focusTitle"
  >
    <ion-header class="dn-form-sheet-header ion-no-border">
      <div class="dn-form-sheet-handle-spacer" aria-hidden="true"></div>
      <ion-toolbar>
        <div class="dn-form-sheet-heading">
          <div class="dn-form-sheet-title-row">
            <DuoNestIcon name="calendar" tile />
            <h2 id="plan-heading" class="dn-form-sheet-title">{{ editing ? 'Edytuj plan' : 'Nowy plan' }}</h2>
          </div>
          <button type="button" class="dn-form-sheet-close" aria-label="Zamknij" :disabled="saving" @click="opened = false">
            <ion-icon :icon="closeOutline" />
          </button>
        </div>
      </ion-toolbar>
    </ion-header>
    <ion-content class="plan-body">
      <form id="plan-form" class="dn-local-button-colors" @submit.prevent="save">
        <fieldset :disabled="saving">
          <div class="title-row">
            <input ref="titleInput" v-model="draft.title" aria-label="Tytuł planu" placeholder="Co planujecie?"
              maxlength="100" required enterkeyhint="done" autocomplete="off" />
            <button v-if="!editing && !draft.title" type="button" class="ideas-toggle"
              :aria-expanded="ideasOpen" @click="ideasOpen = !ideasOpen">
              <ion-icon :icon="bulbOutline" />Pomysły
            </button>
          </div>
          <div v-if="ideasOpen && !draft.title" class="ideas">
            <button v-for="idea in ideas" :key="idea.title" type="button" @click="useIdea(idea)">
              <DuoIcon :name="'cat-' + idea.category" :size="17" />{{ idea.title }}
            </button>
          </div>

          <div class="schedule-row">
            <label>Data<input v-model="draft.day" required type="date" aria-label="Data rozpoczęcia" @change="moveEnd" /></label>
            <label>Od<input v-model="draft.time" required type="time" aria-label="Godzina rozpoczęcia" @change="moveEnd" /></label>
            <label v-if="withEnd">Do<input v-model="draft.until" required type="time" aria-label="Godzina zakończenia" @change="setEndTime" /></label>
            <button v-else type="button" class="add-end" @click="applyDuration(60)"><ion-icon :icon="addOutline" />Koniec</button>
          </div>
          <div v-if="withEnd" class="end-row">
            <label>Koniec<input v-model="draft.endDay" required :min="draft.day" type="date" aria-label="Data zakończenia" @change="duration = null" /></label>
            <button type="button" @click="withEnd = false; duration = null"><ion-icon :icon="closeOutline" />Usuń koniec</button>
          </div>
          <div class="shortcuts">
            <button v-for="option in quickDays" :key="option.day" type="button" :aria-pressed="draft.day === option.day"
              @click="draft.day = option.day; moveEnd()">{{ option.label }}</button>
            <span aria-hidden="true"></span>
            <button v-for="minutes in [30, 60, 120]" :key="minutes" type="button" :aria-pressed="duration === minutes"
              @click="applyDuration(minutes)">{{ minutes === 30 ? '30 min' : minutes / 60 + ' godz.' }}</button>
          </div>
          <p v-if="timeIssue" class="error" role="alert">{{ timeIssue }}</p>

          <div class="categories" role="group" aria-label="Kategoria">
            <button v-for="cat in planCategories" :key="cat.value" type="button" :aria-pressed="draft.category === cat.value"
              @click="draft.category = cat.value">
              <DuoIcon :name="'cat-' + cat.value" :size="18" />{{ cat.label }}
            </button>
          </div>

          <div class="properties">
            <label><ion-icon :icon="locationOutline" /><input v-model="draft.location" maxlength="100" placeholder="Dodaj miejsce" aria-label="Miejsce" /></label>
            <label><ion-icon :icon="readerOutline" /><textarea v-model="draft.note" maxlength="500" rows="2" placeholder="Dodaj notatkę" aria-label="Notatka"></textarea></label>
            <label><ion-icon :icon="peopleOutline" />Organizuje
              <select v-model="draft.planner" aria-label="Organizator">
                <option v-for="name in planners" :key="name" :value="name">{{ name }}</option>
              </select>
            </label>
            <label class="surprise"><ion-icon :icon="giftOutline" /><span>Niespodzianka<small v-if="draft.surprise">Szczegóły widzicie oboje.</small></span>
              <input v-model="draft.surprise" type="checkbox" role="switch" aria-label="Niespodzianka" :aria-checked="draft.surprise" />
            </label>
          </div>
          <button v-if="editing" class="export" type="button" @click="exportEvent">
            <ion-icon :icon="calendarOutline" />Dodaj do innego kalendarza
          </button>
        </fieldset>
      </form>
    </ion-content>
    <ion-footer class="plan-footer ion-no-border">
      <p v-if="saveIssue" class="error" role="alert">{{ saveIssue }}</p>
      <button form="plan-form" type="submit" class="dn-button-primary" :disabled="saving || !draft.title.trim() || !!timeIssue">
        <ion-spinner v-if="saving" name="crescent" />
        <ion-icon v-else :icon="checkmarkOutline" />
        {{ editing ? 'Zapisz zmiany' : 'Dodaj plan' }}
      </button>
    </ion-footer>
  </ion-modal>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { addOutline, bulbOutline, calendarOutline, checkmarkOutline, closeOutline, giftOutline, locationOutline, peopleOutline, readerOutline } from 'ionicons/icons'
import type { EventItem } from '~/types/duo'
import { calendarDay, calendarTime, localPlanDate, planCategories, planRange, shiftDay } from '~/utils/calendarDates'
import { useDuoState } from '~/composables/useDuoState'

const emit = defineEmits<{
  saved: [day: string, category: EventItem['category']]
  export: [event: EventItem]
}>()
const { currentUser, partnerUser, addEvent, updateEvent } = useDuoState()
const opened = ref(false)
const saving = ref(false)
const saveIssue = ref('')
const editing = ref<EventItem | null>(null)
const withEnd = ref(false)
const duration = ref<number | null>(null)
const titleInput = ref<HTMLInputElement>()
const ideasOpen = ref(false)
const today = ref(calendarDay(new Date()))
const draft = reactive({
  title: '', day: '', time: '', endDay: '', until: '',
  category: 'date' as EventItem['category'], location: '', note: '', planner: 'Wspólnie', surprise: false
})
const planners = computed(() => [...new Set(['Wspólnie', currentUser.value?.name, partnerUser.value?.name, draft.planner].filter(Boolean))])
const quickDays = computed(() => [
  { day: today.value, label: 'Dziś' }, { day: shiftDay(today.value, 1), label: 'Jutro' }
])
const ideas = [
  { title: 'Romantyczna kolacja', category: 'date' },
  { title: 'Wieczór filmowy', category: 'home' },
  { title: 'Spacer i kawa', category: 'date' },
  { title: 'Weekendowy wyjazd', category: 'trip' },
  { title: 'Wspólne gotowanie', category: 'home' }
] as const

function useIdea(idea: typeof ideas[number]) {
  draft.title = idea.title
  draft.category = idea.category
  ideasOpen.value = false
}

// Keep the original instant on unrelated edits, including the repeated hour in autumn.
const original = computed(() => editing.value && planRange(editing.value))
const start = computed(() => localPlanDate(draft.day, draft.time, original.value?.start))
const end = computed(() => {
  if (!withEnd.value) return null
  const expected = duration.value && start.value
    ? new Date(start.value.getTime() + duration.value * 60_000)
    : original.value?.end
  return localPlanDate(draft.endDay, draft.until, expected)
})
const timeIssue = computed(() => {
  if (!start.value) return 'Wybierz prawidłową datę i godzinę rozpoczęcia.'
  if (withEnd.value && !end.value) return 'Wybierz prawidłową datę i godzinę zakończenia.'
  if (end.value && end.value <= start.value) return 'Koniec musi wypadać po rozpoczęciu. Sprawdź datę końca.'
  return ''
})

function applyDuration(minutes: number) {
  if (!start.value) return
  const finish = new Date(start.value.getTime() + minutes * 60_000)
  draft.endDay = calendarDay(finish)
  draft.until = calendarTime(finish)
  duration.value = minutes
  withEnd.value = true
}

function moveEnd() {
  if (duration.value) applyDuration(duration.value)
  else if (withEnd.value && draft.endDay < draft.day) draft.endDay = draft.day
}

function setEndTime() {
  duration.value = null
  if (start.value && draft.until && draft.until < draft.time && draft.endDay === draft.day) draft.endDay = shiftDay(draft.day, 1)
}

function open(day: string, category: EventItem['category'], event?: EventItem) {
  const now = new Date()
  today.value = calendarDay(now)
  const range = event && planRange(event)
  const nextHour = Math.min(23, Math.max(19, now.getHours() + 1))
  const defaultTime = day === today.value ? (now.getHours() === 23 ? '23:59' : nextHour + ':00') : '19:00'
  editing.value = event ?? null
  Object.assign(draft, {
    title: event?.title ?? '', category, day: range?.first ?? day,
    time: range ? calendarTime(range.start) : defaultTime,
    endDay: range?.end ? calendarDay(range.end) : day,
    until: range?.end ? calendarTime(range.end) : '',
    location: event?.location ?? '', note: event?.description ?? '',
    planner: event?.planner_name || 'Wspólnie', surprise: !!event?.is_surprise
  })
  withEnd.value = !!range?.end
  duration.value = range?.end ? (range.end.getTime() - range.start.getTime()) / 60_000 : null
  ideasOpen.value = false
  saveIssue.value = ''
  opened.value = true
}
defineExpose({ open })

const canDismiss = async () => !saving.value
function focusTitle() {
  if (!editing.value) titleInput.value?.focus({ preventScroll: true })
}
function exportEvent() {
  if (!editing.value) return
  emit('export', editing.value)
}

async function save() {
  if (saving.value || !draft.title.trim() || !start.value || timeIssue.value) return
  saving.value = true
  saveIssue.value = ''
  const data = {
    title: draft.title.trim(), category: draft.category, start_time: start.value.toISOString(),
    end_time: end.value?.toISOString() ?? null, description: draft.note.trim() || null,
    location: draft.location.trim() || null, planner_name: draft.planner, is_surprise: draft.surprise
  }
  try {
    const saved = editing.value
      ? await updateEvent(editing.value.id, data)
      : await addEvent(data.title, data.category, data.start_time, data.description ?? '', data.location ?? '',
        data.end_time ?? '', data.is_surprise, data.planner_name)
    if (!saved) {
      saveIssue.value = 'Nie zapisano planu. Sprawdź połączenie i spróbuj ponownie.'
      return
    }
    emit('saved', draft.day, draft.category)
    opened.value = false
  } catch {
    saveIssue.value = 'Nie zapisano planu. Spróbuj ponownie.'
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.plan-sheet { --height: min(810px, 94%); }
#plan-form, .plan-footer { padding-inline: clamp(14px, 4vw, 24px); background: var(--dn-canvas); color: var(--dn-ink); }
.dn-form-sheet-title, .properties label { color: var(--dn-accent-ink); }
fieldset { min-width: 0; padding: 4px 0 16px; margin: 0; border: 0; }
input, textarea, select, button { font: inherit; color: inherit; }
input, textarea, select { margin: 0; min-width: 0; border: 0; background: transparent; padding: 0; font-size: 16px; color: var(--dn-ink); caret-color: var(--dn-accent-ink); }
input::placeholder, textarea::placeholder { opacity: 1; color: var(--dn-accent-ink); }
button, .title-row, .properties label, .end-row, .shortcuts {
  display: flex; align-items: center; gap: 8px;
}
button { justify-content: center; background: transparent; font-size: 14px; font-weight: 750; padding: 0; }
button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible {
  outline: 2px solid var(--dn-accent-ink); outline-offset: 2px; border-radius: 8px;
}
ion-icon { flex: none; font-size: 19px; color: var(--dn-accent-ink); }
.title-row { min-height: 65px; }
.title-row input { flex: 1; font-weight: 850; font-size: clamp(21px, 5vw, 26px); padding: 8px 4px; letter-spacing: -.025em; }
.title-row input:focus-visible, .properties textarea:focus-visible, .properties input:not([type=checkbox]):focus-visible {
  outline: 0; border-radius: 0; box-shadow: inset 0 -2px var(--dn-accent-ink);
}
.ideas-toggle, .end-row button, .export { color: var(--dn-accent-ink); min-height: 42px; gap: 5px; }
.ideas { margin-bottom: 12px; }
.ideas button { justify-content: flex-start; min-height: 40px; width: 100%; }
.schedule-row { display: grid; grid-template-columns: minmax(0, 1.65fr) repeat(2, minmax(0, 1fr)); gap: 7px; align-items: end; }
.schedule-row label, .end-row label { font-size: 13px; font-weight: 750; color: var(--dn-accent-ink); min-width: 0; }
.schedule-row input, .end-row input, .add-end {
  display: block; width: 100%; min-width: 0; height: 45px; text-align: center; margin-top: 5px; padding: 0 3px;
  background: var(--dn-bg); color: var(--dn-ink); border: 1px solid var(--dn-field-line); border-radius: 12px;
  font-variant-numeric: tabular-nums; font-size: clamp(14px, 3.8vw, 16px); font-weight: 750; appearance: none;
}
input::-webkit-date-and-time-value { text-align: center; }
input::-webkit-calendar-picker-indicator { margin: 0 2px 0 4px; padding: 0; width: 14px; cursor: pointer; }
input[type=time] { position: relative; }
input[type=time]::-webkit-calendar-picker-indicator { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; }
.add-end { display: flex; gap: 2px; color: var(--dn-accent-ink); background: var(--dn-bg); font-size: 13px; }
.add-end ion-icon { font-size: 16px; }
.end-row { margin-top: 8px; justify-content: space-between; }
.end-row label { display: flex; align-items: center; gap: 8px; }
.end-row input { width: 145px; margin: 0; height: 40px; }
.end-row button { flex-shrink: 0; }
.end-row button, .end-row input { font-size: 14px; }
.shortcuts { margin-top: 7px; gap: 2px; }
.shortcuts span { flex: 1; }
.shortcuts button { min-height: 38px; padding: 0 clamp(4px, 1.6vw, 10px); border-radius: 10px; font-size: 13px; color: var(--dn-accent-ink); }
.shortcuts button[aria-pressed=true] { background: var(--dn-accent-deep); }
.categories { display: grid; grid-template-columns: 1fr 1.22fr 1fr; gap: 6px; margin: 16px 0; }
.categories button { min-height: 43px; padding: 4px; gap: 5px; border-radius: 12px; border: 1px solid var(--dn-line); font-size: 13px; line-height: 1.16; background: var(--dn-bg); color: var(--dn-accent-ink); }
.categories button[aria-pressed=true] { background: var(--dn-accent-deep); border-color: var(--dn-accent-ink); box-shadow: inset 0 0 0 .5px var(--dn-accent-ink); }
.properties { background: var(--dn-bg); border: 1px solid var(--dn-line); padding-inline: 12px; border-radius: 16px; }
.properties label:first-child { border-top: 0; }
.properties label { gap: 12px; min-height: 51px; border-top: 1px solid var(--dn-line); font-size: 15px; font-weight: 650; }
.properties input:not([type=checkbox]), textarea { flex: 1; width: 100%; padding: 10px 0; resize: none; }
.properties select { max-width: 55%; text-overflow: ellipsis; margin-left: auto; font-size: 15px; color: var(--dn-accent-ink); height: 42px; }
.surprise input { margin-left: auto; flex: none; width: 44px; height: 26px; border-radius: 24px; appearance: none; background: var(--dn-line); padding: 3px; }
.surprise input::after { content: ''; display: block; width: 20px; height: 20px; border-radius: 50%; background: white; box-shadow: 0 1px 3px #0003; }
.surprise input:checked { background: var(--dn-accent-ink); }
.surprise input:checked::after { transform: translateX(18px); }
.surprise small { display: block; color: var(--dn-muted); font-weight: 500; }
.export { width: 100%; }
.plan-footer { padding-block: 10px calc(12px + var(--ion-safe-area-bottom, 0px)); border-top: 1px solid var(--dn-line); }
.plan-footer button { width: 100%; min-height: 49px; font-size: 16px; --dn-button-surface: var(--dn-accent-ink); --dn-button-ink: var(--dn-bg); }
.plan-footer ion-icon { color: inherit; }
.error { color: var(--dn-danger); margin: 6px 0; font-size: 14px; font-weight: 700; }
@media (max-width: 379px) {
  .end-row input { width: 118px; }
  .end-row button { font-size: 12px; }
  .categories button { flex-direction: column; font-size: 12px; }
  .shortcuts button { font-size: 12px; }
  input::-webkit-calendar-picker-indicator { width: 10px; margin: 0; }
  .schedule-row { gap: 4px; }
}
@media (hover: hover) {
  fieldset button:hover { background: var(--dn-accent); }
}
</style>
