<template>
  <ion-page class="section-page section-page--calendar calendar-page">
    <ion-header class="ion-no-border">
      <ion-toolbar>
        <div class="topbar dn-local-button-colors">
          <NuxtLink v-if="mode !== 'agenda'" to="/tabs/daily" replace aria-label="Wróć do organizacji"><ion-icon :icon="arrowBackOutline" /></NuxtLink>
          <button v-else aria-label="Wróć do kalendarza" @click="mode = lastView"><ion-icon :icon="arrowBackOutline" /></button>
          <h1 v-if="mode === 'agenda'">Lista planów</h1>
          <button v-else class="month-toggle" :aria-expanded="mode === 'month'" aria-controls="calendar-days"
            @click="mode = mode === 'month' ? 'week' : 'month'">
            <strong aria-live="polite">{{ period }}</strong>
            <ion-icon :icon="mode === 'month' ? chevronUpOutline : chevronDownOutline" />
          </button>
          <div class="steps" v-if="mode !== 'agenda'">
            <button :aria-label="mode === 'week' ? 'Poprzedni tydzień' : 'Poprzedni miesiąc'" @click="navigate(-1)"><ion-icon :icon="chevronBackOutline" /></button>
            <button :aria-label="mode === 'week' ? 'Następny tydzień' : 'Następny miesiąc'" @click="navigate(1)"><ion-icon :icon="chevronForwardOutline" /></button>
          </div>
          <span class="space" />
          <button v-if="mode !== 'agenda'" aria-label="Szukaj planu" @click="search"><ion-icon :icon="searchOutline" /></button>
          <button v-else aria-label="Filtruj plany" @click="filtersOpen = !filtersOpen"><ion-icon :icon="optionsOutline" /></button>
          <button class="today" aria-label="Przejdź do dzisiaj" @click="goToday"><span>{{ now.getDate() }}</span></button>
        </div>
      </ion-toolbar>
    </ion-header>
    <ion-content class="planner-bg dn-refreshable" :scroll-y="mode === 'agenda'">
      <ion-refresher v-if="mode === 'agenda'" slot="fixed" @ionRefresh="handleRefresh">
        <ion-refresher-content pulling-text="Przeciągnij, aby odświeżyć" refreshing-spinner="crescent" />
      </ion-refresher>
      <main class="planner dn-local-button-colors" :class="{ 'list-mode': mode === 'agenda' }">
        <div v-if="filtersOpen" id="plan-filters" class="filters" role="group" aria-label="Filtr kategorii" data-no-swipe>
          <button :aria-pressed="!filter" @click="setFilter(null)">Wszystkie</button>
          <button v-if="sources.length || lessons.length" :aria-pressed="filter === 'classes'" @click="setFilter('classes')">
            <ion-icon :icon="schoolOutline" />Zajęcia
          </button>
          <button v-for="cat in planCategories" :key="cat.value" :aria-pressed="filter === cat.value" @click="setFilter(cat.value)">
            <DuoIcon :name="'cat-' + cat.value" :size="16" />{{ cat.label }}
          </button>
        </div>
        <button v-else-if="filter" class="clear-filter" @click="setFilter(null)">
          {{ filter === 'classes' ? 'Zajęcia' : category(filter).label }} <ion-icon :icon="closeOutline" aria-label="Usuń filtr" />
        </button>
        <button v-if="sources.length && (offline || sources.some(source => source.failed))" class="sync-warning" @click="showSync = true">
          <ion-icon :icon="syncOutline" />Plan zajęć może być nieaktualny
        </button>

        <div v-if="mode !== 'agenda'" class="workspace">
          <section class="calendar-card" aria-label="Kalendarz" @touchstart.passive="touchStart" @touchend.passive="touchEnd" @touchcancel="touch = null">
            <div class="days" id="calendar-days">
              <span v-for="name in weekdays" :key="name" class="weekday">{{ name }}</span>
              <button v-for="cell in cells" :key="cell.day" class="day" :class="{ outside: cell.outside }"
                :aria-label="cell.label" :aria-pressed="cell.day === selected" :aria-current="cell.day === today ? 'date' : undefined"
                :data-day="cell.day" :tabindex="cell.day === selected ? 0 : -1"
                @click="chooseDay(cell.day)" @keydown="dayKey($event, cell.day)">
                <span class="number">{{ cell.number }}</span>
                <span class="marks" aria-hidden="true">
                  <i v-for="plan in cell.items.slice(0, 3)" :key="plan.event.id" :style="plan.style" :class="{ done: plan.event.is_completed }" />
                </span>
              </button>
            </div>
            <div class="desktop-tools">
              <button @click="showSync = true"><ion-icon :icon="syncOutline" />Synchronizacja</button>
              <button @click="filtersOpen = !filtersOpen"><ion-icon :icon="optionsOutline" />Filtry</button>
              <label><ion-icon :icon="calendarOutline" />Przejdź do daty<input type="date" :value="selected" aria-label="Przejdź do daty" @change="jump" /></label>
            </div>
          </section>
          <DuoCalendarTimeline ref="timeline" :items="dayItems" :label="fullDay(selected)" :day="selected" :now="now"
            :today="today === selected" @add="addPlan(selected, $event)" @details="openDetails" />
        </div>
        <section v-else class="agenda-tools" aria-label="Wyszukiwanie planów">
          <label><ion-icon :icon="searchOutline" /><input ref="searchInput" v-model="query" type="search" aria-label="Szukaj planu" placeholder="Nazwa, miejsce lub notatka" /></label>
          <div role="group" aria-label="Status planu">
            <button v-for="tab in lists" :key="tab.id" :aria-pressed="list === tab.id" @click="list = tab.id">{{ tab.label }}</button>
          </div>
        </section>

        <DuoCalendarDaySheet ref="details" :as-sheet="mode !== 'agenda'" :open="dayOpen" :label="fullDay(selected)" @close="dayOpen = false">
          <section class="schedule dn-local-button-colors" aria-label="Plany">
            <div v-for="group in groups" :key="group.day" class="day-group">
              <div class="day-header">
                <h2>{{ fullDay(group.day) }}</h2>
                <button :aria-label="'Dodaj plan na ' + fullDay(group.day)" @click="addPlan(group.day)">
                  <ion-icon :icon="addOutline" />Dodaj
                </button>
              </div>
              <div v-if="!group.items.length" class="empty">
                <DuoIcon name="calendar-heart" :size="29" />
                <span>{{ filter ? 'Brak planów w tej kategorii' : 'Ten dzień jest wolny' }}</span>
                <button v-if="filter" @click="setFilter(null)">Pokaż wszystkie</button>
              </div>
              <article v-for="plan in group.items" :key="plan.event.id" class="plan" :style="plan.style"
                :class="{ completed: plan.event.is_completed }">
                <component :is="plan.lesson ? 'div' : 'button'" class="event-main" :class="{ lesson: plan.lesson }"
                  :aria-label="plan.lesson ? undefined : 'Edytuj plan ' + plan.event.title" @click="!plan.lesson && editPlan(plan.event)">
                  <span v-if="plan.allDay" class="time all-day">Cały dzień</span>
                  <span v-else class="time">{{ calendarTime(plan.start) }}<small v-if="plan.end">{{ calendarTime(plan.end) }}</small></span>
                  <span class="summary">
                    <strong>{{ plan.event.title }}</strong>
                    <span class="metadata">
                      <span class="tag"><ion-icon v-if="plan.lesson" :icon="schoolOutline" />{{ plan.cat.label }}</span>
                      <span v-if="plan.event.is_surprise"><ion-icon :icon="giftOutline" /> Niespodzianka</span>
                      <span v-if="plan.event.planner_name && plan.event.planner_name !== 'Wspólnie'">{{ plan.event.planner_name }}</span>
                    </span>
                    <small v-if="plan.span">{{ plan.span }}</small>
                  </span>
                </component>
                <button v-if="plan.event.description" class="note" @click="editPlan(plan.event)">{{ plan.event.description }}</button>
                <a v-if="plan.event.location" :href="'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(plan.event.location)"
                  target="_blank" rel="noopener noreferrer" class="place">
                  <ion-icon :icon="locationOutline" />{{ plan.event.location }}
                </a>
                <button v-if="!plan.lesson" class="complete" :aria-label="(plan.event.is_completed ? 'Cofnij ukończenie ' : 'Oznacz jako zrealizowane ') + plan.event.title"
                  :aria-pressed="!!plan.event.is_completed" :disabled="busy.has(plan.event.id)" @click="toggle(plan.event.id)">
                  <ion-icon :icon="plan.event.is_completed ? checkmarkCircle : ellipseOutline" />
                </button>
                <button v-if="!plan.lesson" class="more" :aria-label="'Opcje planu ' + plan.event.title" @click="actions = plan.event">
                  <ion-icon :icon="ellipsisHorizontal" />
                </button>
              </article>
            </div>
            <DuoListLoading v-if="!groups.length && !listReady('events')" section="events" />
            <div v-else-if="!groups.length" class="empty">
              <DuoIcon name="calendar-heart" :size="32" />
              <span>{{ filter || query ? 'Brak pasujących planów' : emptyLabel }}</span>
              <button v-if="filter || query" @click="query = ''; setFilter(null)">Wyczyść filtry</button>
              <button v-else @click="addPlan()">Dodaj plan</button>
            </div>
          </section>
        </DuoCalendarDaySheet>
        <div class="dock">
          <button class="next" @click="goNext">
            <span v-if="upcoming">{{ upcomingLabel }}<strong>{{ upcoming.event.title }}</strong></span>
            <span v-else>{{ dayItems.length ? 'Plany dnia' : 'Brak kolejnych planów' }}<strong>{{ fullDay(selected) }}</strong></span>
          </button>
          <button aria-label="Opcje terminarza" @click="menuOpen = true"><ion-icon :icon="ellipsisHorizontal" /></button>
          <button class="new-plan" aria-label="Dodaj plan" @click="addPlan()"><ion-icon :icon="addOutline" /></button>
        </div>
        <input ref="picker" class="date-picker" tabindex="-1" type="date" :value="selected" aria-label="Wybierz dzień" @change="jump" />
      </main>
      <DuoActionSheet section="calendar" :is-open="menuOpen" title="Terminarz" :buttons="menuButtons" @dismiss="menuOpen = false" />
      <DuoCalendarPlanModal ref="editor" @saved="onSaved" @export="exportPlan = $event" />
      <DuoCalendarSyncModal :is-open="showSync" @close="showSync = false" />
      <DuoActionSheet section="calendar" :is-open="!!actions" :title="actions?.title" :buttons="actionButtons" @dismiss="actions = null" />
      <DuoActionSheet section="calendar" :is-open="!!exportPlan" title="Dodaj do kalendarza" :subtitle="exportPlan?.title" :buttons="exportButtons" @dismiss="exportPlan = null" />
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  addOutline, arrowBackOutline, calendarOutline, checkmarkCircle, chevronBackOutline, chevronDownOutline, chevronForwardOutline,
  closeOutline, ellipseOutline, ellipsisHorizontal, giftOutline, chevronUpOutline, listOutline, locationOutline,
  logoApple, logoGoogle, logoWindows, optionsOutline, pencilOutline, schoolOutline, searchOutline, syncOutline, trashOutline
} from 'ionicons/icons'
import type { EventItem } from '~/types/duo'
import { useDuoState } from '~/composables/useDuoState'
import { useConfirm } from '~/composables/useConfirm'
import { provideCalendarSources } from '~/composables/useCalendarSources'
import DuoCalendarPlanModal from '~/components/DuoCalendarPlanModal.vue'
import DuoCalendarDaySheet from '~/components/DuoCalendarDaySheet.vue'
import DuoCalendarTimeline from '~/components/DuoCalendarTimeline.vue'
import { ionRefresh } from '~/utils/ionRefresh'
import { calendarDay, calendarDays, calendarTime, dayAtNoon, planCategories, planRange, shiftDay, shiftMonth } from '~/utils/calendarDates'
import { downloadIcsFile, generateGoogleCalendarUrl, generateOutlookCalendarUrl, generateSingleEventIcs } from '~/utils/calendarSync'

const { eventsList, partnerUser, partnerTitle, deleteEvent, toggleEventCompleted, triggerToast, initFirebaseSync, listReady } = useDuoState()
const { confirm } = useConfirm()
const editor = ref<InstanceType<typeof DuoCalendarPlanModal>>()
const details = ref<InstanceType<typeof DuoCalendarDaySheet>>()
const timeline = ref<InstanceType<typeof DuoCalendarTimeline>>()
const picker = ref<HTMLInputElement>()
const searchInput = ref<HTMLInputElement>()
const menuOpen = ref(false)
const detailId = ref<string>()
const dayOpen = ref(false)
const mode = ref<'month' | 'week' | 'agenda'>('week')
const lastView = ref<'month' | 'week'>('week')
watch(mode, (view, previous) => {
  if (previous !== 'agenda') lastView.value = previous
  if (view !== 'agenda') query.value = ''
  filtersOpen.value = false
})
const lists = [
  { id: 'next', label: 'Nadchodzące', empty: 'Brak nadchodzących planów' },
  { id: 'past', label: 'Minione', empty: 'Brak minionych planów' },
  { id: 'done', label: 'Zrealizowane', empty: 'Brak zrealizowanych planów' }
] as const
const weekdays = ['Pon', 'Wt', 'Śr', 'Czw', 'Pt', 'Sob', 'Nd']
const list = ref<typeof lists[number]['id']>('next')
const emptyLabel = computed(() => lists.find(tab => tab.id === list.value)?.empty)
const query = ref('')
const filtersOpen = ref(false)
type CalendarFilter = EventItem['category'] | 'classes' | null
const filter = ref<CalendarFilter>(null)
const { sources, lessons, offline, reload } = provideCalendarSources()
const showSync = ref(false)
const busy = ref(new Set<string>())
const now = ref(new Date())
const today = computed(() => calendarDay(now.value))
const selected = ref(today.value)
const days = computed(() => calendarDays(selected.value, mode.value === 'week'))
const monthFormat = new Intl.DateTimeFormat('pl-PL', { month: 'long' })
const fullFormat = new Intl.DateTimeFormat('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' })
const shortFormat = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'short' })
const shortDay = (date: Date) => shortFormat.format(date)
const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)
const fullDay = (day: string) => {
  const date = dayAtNoon(day)
  const label = day === today.value ? 'Dziś, ' + date.toLocaleDateString('pl-PL', { day: 'numeric', month: 'long' }) : capitalize(fullFormat.format(date))
  return day.slice(0, 4) === today.value.slice(0, 4) ? label : label + ' ' + date.getFullYear()
}
const period = computed(() => {
  const day = dayAtNoon(selected.value)
  return capitalize(monthFormat.format(day)) + (day.getFullYear() === now.value.getFullYear() ? '' : ' ' + day.getFullYear())
})
function setFilter(value: CalendarFilter) {
  filter.value = value
  filtersOpen.value = false
}
const category = (value: EventItem['category']) => planCategories.find(cat => cat.value === value) ?? planCategories[5]
// Keep subscriptions out of the editable event store, outgoing feeds and points.
const visibleEvents = computed(() => [
  ...eventsList.value.map(event => ({ event, lesson: false, allDay: false, cat: category(event.category) })),
  ...lessons.value.map(item => ({
    lesson: true, allDay: !!item.dates,
    cat: { label: item.mine ? sources.value.find(s => s.id === item.sourceId)?.name || 'Zajęcia' : 'Plan zajęć',
      tone: item.mine ? 'teal' : 'lilac' },
    event: {
      id: 'class-' + item.id, title: item.title, location: item.location,
      start_time: item.dates ? item.dates.from + 'T00:00:00' : item.start,
      end_time: item.dates ? item.dates.until + 'T00:00:00' : item.end, category: 'other',
      planner_name: item.mine ? 'Ty' : partnerUser.value?.name || partnerTitle.value,
      partnership_id: '', created_at: item.start
    } as EventItem
  }))
])
const plans = computed(() => visibleEvents.value.flatMap(({ event, lesson, allDay: dateOnly, cat }) => {
  if (filter.value && (lesson ? 'classes' : event.category) !== filter.value) return []
  const range = planRange(event)
  if (!range) return []
  const allDay = dateOnly || !!(range.end && range.start.getHours() === 0 && range.end.getHours() === 0 &&
    !range.start.getMinutes() && !range.end.getMinutes() && calendarDay(range.end) !== range.first)
  const span = range.end && range.last !== range.first
    ? shortDay(range.start) + ' – ' + shortDay(allDay ? dayAtNoon(range.last) : range.end) : ''
  return [{ ...range, event, lesson, allDay, cat, span, style: { '--tone': 'var(--dn-icon-' + cat.tone + ')' } }]
}).sort((a, b) => a.start.getTime() - b.start.getTime()))
type Plan = typeof plans.value[number]

const cells = computed(() => days.value.map(day => {
  const items = plans.value.filter(plan => plan.first <= day && day <= plan.last)
  return {
    day, items, number: Number(day.slice(-2)),
    outside: mode.value === 'month' && day.slice(0, 7) !== selected.value.slice(0, 7),
    label: fullDay(day) + ', liczba planów: ' + items.length
  }
}))
const dayItems = computed(() => cells.value.find(cell => cell.day === selected.value)?.items ?? [])
const groups = computed(() => {
  if (mode.value !== 'agenda') {
    const items = detailId.value ? dayItems.value.filter(item => item.event.id === detailId.value) : dayItems.value
    return [{ day: selected.value, items }]
  }
  const text = query.value.trim().toLocaleLowerCase('pl')
  const result = new Map<string, Plan[]>()
  for (const plan of plans.value) {
    const { event } = plan
    const status = event.is_completed ? 'done' : plan.last < today.value ? 'past' : 'next'
    if (status !== list.value) continue
    if (text && ![event.title, event.location, event.description].some(field => field?.toLocaleLowerCase('pl').includes(text))) continue
    const items = result.get(plan.first) ?? []
    items.push(plan)
    result.set(plan.first, items)
  }
  const entries = Array.from(result, ([day, items]) => ({ day, items }))
  return list.value === 'next' ? entries : entries.reverse()
})
const upcoming = computed(() => plans.value.find(plan => !plan.event.is_completed && plan.start >= now.value))
const upcomingLabel = computed(() => {
  const plan = upcoming.value
  if (!plan) return ''
  const minutes = Math.ceil((plan.start.getTime() - now.value.getTime()) / 60_000)
  if (plan.first === today.value && minutes < 360) {
    if (minutes < 60) return 'Za ' + minutes + ' min'
    return 'Za ' + Math.floor(minutes / 60) + ' godz.' + (minutes % 60 ? ' ' + minutes % 60 + ' min' : '')
  }
  const day = plan.first === today.value ? 'Dziś' : plan.first === shiftDay(today.value, 1) ? 'Jutro' : shortDay(plan.start)
  return day + (plan.allDay ? ' · cały dzień' : ' · ' + calendarTime(plan.start))
})
async function goToday() {
  if (mode.value === 'agenda') mode.value = lastView.value
  selected.value = today.value
  await nextTick()
  timeline.value?.reveal()
}
async function goNext() {
  const plan = upcoming.value
  if (mode.value === 'agenda') mode.value = lastView.value
  if (plan) selected.value = plan.first
  await nextTick()
  if (plan) timeline.value?.reveal(plan.event.id)
  else openDetails()
}
async function search() {
  mode.value = 'agenda'
  await nextTick()
  searchInput.value?.focus()
}
function openDetails(id?: string) {
  detailId.value = id
  dayOpen.value = true
}
function navigate(step: number) {
  selected.value = mode.value === 'week' ? shiftDay(selected.value, step * 7) : shiftMonth(selected.value, step)
}
function chooseDay(day: string) {
  if (selected.value === day) openDetails()
  else selected.value = day
}
function jump(event: Event) {
  const day = (event.target as HTMLInputElement).value
  if (/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day)) selected.value = day
}
async function dayKey(event: KeyboardEvent, day: string) {
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: -7, ArrowDown: 7 }[event.key]
  if (!step) return
  event.preventDefault()
  const grid = (event.currentTarget as HTMLElement).parentElement
  selected.value = shiftDay(day, step)
  await nextTick()
  grid?.querySelector<HTMLButtonElement>(`[data-day="${selected.value}"]`)?.focus()
}
let touch: Touch | null = null
function touchStart(event: TouchEvent) {
  touch = event.touches.length === 1 ? event.touches[0] : null
}
function touchEnd(event: TouchEvent) {
  if (!touch) return
  const dx = event.changedTouches[0].clientX - touch.clientX
  const dy = event.changedTouches[0].clientY - touch.clientY
  touch = null
  if (Math.abs(dx) > 55 && Math.abs(dx) > 1.6 * Math.abs(dy)) navigate(dx < 0 ? 1 : -1)
}

async function addPlan(day = mode.value === 'agenda' ? today.value : selected.value, time?: string) {
  if (dayOpen.value) await details.value?.dismiss()
  editor.value?.open(day, filter.value && filter.value !== 'classes' ? filter.value : 'date', undefined, time)
}
async function editPlan(event: EventItem) {
  if (dayOpen.value) await details.value?.dismiss()
  editor.value?.open(selected.value, event.category, event)
}
function onSaved(day: string, cat: EventItem['category'], id: string) {
  selected.value = day
  if (filter.value && filter.value !== cat) setFilter(null)
  if (mode.value === 'agenda') mode.value = lastView.value
  void nextTick(() => timeline.value?.reveal(id))
}

async function toggle(id: string) {
  if (busy.value.has(id)) return
  busy.value.add(id)
  try { await toggleEventCompleted(id) } finally { busy.value.delete(id) }
}
async function remove(event: EventItem) {
  if (busy.value.has(event.id)) return
  const accepted = await confirm({
    title: 'Usuń plan', message: 'Usunąć ten plan ze wspólnego terminarza?', itemHighlight: event.title,
    confirmText: 'Usuń', cancelText: 'Anuluj', type: 'danger', icon: 'trash'
  })
  if (!accepted) return
  busy.value.add(event.id)
  try { await deleteEvent(event.id) } finally { busy.value.delete(event.id) }
}
const actions = ref<EventItem | null>(null)
const exportPlan = ref<EventItem | null>(null)
const cancel = { text: 'Anuluj', role: 'cancel' }
const menuButtons = computed(() => [
  { text: 'Synchronizacja kalendarza', icon: syncOutline, handler: () => { showSync.value = true } },
  { text: mode.value === 'agenda' ? 'Pokaż kalendarz' : 'Lista planów', icon: listOutline,
    handler: () => { mode.value = mode.value === 'agenda' ? lastView.value : 'agenda' } },
  { text: 'Filtruj plany', icon: optionsOutline, handler: () => { filtersOpen.value = !filtersOpen.value } },
  { text: 'Przejdź do daty', icon: calendarOutline, handler: () => {
    if (mode.value === 'agenda') mode.value = lastView.value
    if (picker.value?.showPicker) picker.value.showPicker()
    else picker.value?.click()
  } },
  { text: 'Odśwież terminarz', icon: syncOutline, handler: () => refresh() },
  cancel
])
const actionButtons = computed(() => {
  const event = actions.value
  return event ? [
    { text: 'Edytuj plan', icon: pencilOutline, handler: () => editPlan(event) },
    { text: 'Dodaj do innego kalendarza', icon: calendarOutline, handler: () => { exportPlan.value = event } },
    { text: 'Usuń plan', role: 'destructive', icon: trashOutline, handler: () => remove(event) },
    cancel
  ] : []
})
const exportButtons = computed(() => {
  const event = exportPlan.value
  return event ? [
    { text: 'Kalendarz Google', icon: logoGoogle, handler: () => { window.open(generateGoogleCalendarUrl(event), '_blank', 'noopener') } },
    { text: 'Apple / plik .ics', icon: logoApple, handler: async () => {
      try {
        await downloadIcsFile(event.title.replace(/[^\p{L}\p{N}_-]/gu, '_') + '.ics', generateSingleEventIcs(event))
      } catch (error) {
        if ((error as Error).name !== 'AbortError') triggerToast('Nie udało się wyeksportować planu.', { type: 'warning' })
      }
    } },
    { text: 'Microsoft Outlook', icon: logoWindows, handler: () => { window.open(generateOutlookCalendarUrl(event), '_blank', 'noopener') } },
    cancel
  ] : []
})
async function refresh() {
  try { await Promise.all([initFirebaseSync('events'), reload()]) }
  catch { triggerToast('Nie udało się odświeżyć terminarza.', { type: 'warning' }) }
}
const handleRefresh = ionRefresh(refresh)
function tick() {
  const followToday = selected.value === today.value
  now.value = new Date()
  if (followToday) selected.value = today.value
}
let timer: ReturnType<typeof setInterval>
onMounted(() => {
  timer = setInterval(tick, 60_000)
  document.addEventListener('visibilitychange', tick)
})
onUnmounted(() => {
  clearInterval(timer)
  document.removeEventListener('visibilitychange', tick)
})
</script>

<style scoped>
.calendar-page {
  --limit: 1150px;
  --paper: var(--dn-canvas);
  --hairline: rgba(var(--dn-accent-ink-rgb), .14);
  --today: var(--dn-accent-ink);
  --selection: var(--dn-accent-deep);
  --calendar-row: clamp(40px, 5.7dvh, 55px);
  color: var(--dn-ink);
}
.calendar-page > ion-header ion-toolbar { --background: var(--paper); --border-width: 0; --padding-start: 0; --padding-end: 0; }
.calendar-page.section-page--calendar > ion-content.planner-bg {
  --background: linear-gradient(to top, var(--ion-background-color) var(--padding-bottom), var(--paper) var(--padding-bottom));
  --padding-bottom: calc(78px + max(0px, env(safe-area-inset-bottom, 0px) - 12px));
}
.topbar, .planner { max-width: var(--limit); margin-inline: auto; color: var(--dn-ink); }
.topbar, .topbar :is(a, button), .steps, .dock, .dock button, .day-header, .agenda-tools div, .agenda-tools label, .filters { display: flex; align-items: center; }
.topbar { padding: 6px 12px 4px 5px; gap: 2px; min-height: 60px; }
.topbar .space { flex: 1; }
.topbar :is(button,a), .dock button {
  justify-content: center; min-width: 42px; min-height: 44px; padding: 0; font-size: 23px;
  background: transparent; color: var(--dn-accent-ink); border-radius: 12px;
}
.topbar .month-toggle, .topbar h1 { margin: 0; color: var(--dn-ink); font-size: clamp(20px, 6vw, 29px); letter-spacing: -.045em; font-weight: 850; }
.topbar .month-toggle { gap: 5px; padding: 0 9px; background: var(--selection); color: var(--dn-accent-ink); min-width: 0; text-align: left; }
.month-toggle strong { font-weight: 850; line-height: 1.05; }
.month-toggle ion-icon { flex: none; font-size: 16px; }
.topbar .steps button { min-width: 34px; font-size: 18px; }
.topbar .today span, .day[aria-current] .number { background: var(--today); color: var(--dn-bg); font-weight: 800; }
.topbar .today span { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 9px; font-size: 17px; }
.planner { height: 100%; display: flex; flex-direction: column; font-size: 14px; font-variant-numeric: tabular-nums; }
.workspace { display: grid; flex: 1; min-height: 0; grid-template-rows: auto minmax(0, 1fr); grid-template-columns: minmax(0, 1fr); }
.calendar-card { touch-action: pan-y; padding: 0 9px; background: var(--paper); }
.days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); }
.weekday { text-align: center; padding: 6px 0 4px; font-size: 12px; color: var(--dn-accent-ink); font-weight: 750; }
.day { display: grid; place-items: center; position: relative; height: var(--calendar-row); padding: 0; background: transparent; color: var(--dn-ink); font-size: 16px; font-weight: 650; }
.day.outside { color: color-mix(in srgb, var(--dn-ink) 45%, var(--dn-bg)); }
.day .number { display: grid; place-items: center; width: 34px; height: 32px; border-radius: 9px; transition: background .15s, transform .15s; }
.day[aria-pressed=true]:not([aria-current]) .number { background: var(--selection); font-weight: 850; }
.day:active .number { transform: scale(.88); }
.marks { position: absolute; top: calc(50% + 17px); display: flex; gap: 3px; }
.marks i { width: 4px; height: 4px; background: color-mix(in srgb, var(--tone) 85%, var(--dn-ink)); border-radius: 50%; }
.marks i.done { background: var(--dn-muted); }
.desktop-tools { display: none; }
.dock {
  --dn-accent-ink: var(--dn-ink);
  background: var(--ion-background-color); padding: 8px 15px 8px 20px; gap: 8px; border-top: 1px solid var(--dn-line);
  box-shadow: 0 -4px 16px rgba(var(--dn-ink-rgb), .035); border-radius: 20px 20px 0 0; position: relative;
}
.dock .next { flex: 1; min-width: 0; text-align: left; justify-content: flex-start; font-size: 12px; font-weight: 700; }
.next span { min-width: 0; }
.next strong { display: block; color: var(--dn-ink); font-size: 15px; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 3px; }
.dock .new-plan { background: var(--dn-accent-ink); color: var(--dn-bg); border-radius: 50%; width: 44px; height: 44px; font-size: 26px; }
.date-picker { position: absolute; opacity: 0; width: 1px; height: 1px; pointer-events: none; }
:is(.planner, .topbar, .schedule) :is(button, a):focus-visible, .desktop-tools label:focus-within { outline: 2px solid var(--dn-accent-ink); outline-offset: -2px; }
:is(.filters, .schedule, .agenda-tools) button, .clear-filter, .sync-warning, .place {
  display: flex; align-items: center; justify-content: center; gap: 6px; background: transparent; padding: 0; color: inherit; font: inherit; font-weight: 750; line-height: 1.3;
}
.filters { gap: 6px; overflow-x: auto; padding: 4px 12px; flex: none; }
.filters button, .clear-filter { flex: none; min-height: 38px; padding: 0 11px; border-radius: 12px; background: var(--dn-bg); font-size: 13px; }
.filters button[aria-pressed=true], .clear-filter { background: var(--dn-accent-ink); color: var(--dn-bg); }
.clear-filter { align-self: flex-start; margin: 0 0 4px 12px; }
.list-mode { max-width: 740px; min-height: 100%; height: auto; }
.list-mode .dock { position: sticky; bottom: 0; }
.list-mode .schedule { flex: 1; }
.agenda-tools { margin: 8px 12px 12px; }
.agenda-tools button { flex: 1; min-height: 40px; border-radius: 12px; color: var(--dn-muted); }
.agenda-tools button[aria-pressed=true] { background: var(--dn-bg); color: var(--dn-ink); }
.schedule { min-width: 0; border-radius: 18px; background: var(--dn-bg); overflow: hidden; }
.schedule { padding: 0 clamp(12px, 3.8vw, 20px); color: var(--dn-ink); font-size: 14px; font-variant-numeric: tabular-nums; }
.day-header { justify-content: space-between; gap: 6px; min-height: 64px; }
.day-header h2 { margin: 0; font-size: 18px; font-weight: 830; letter-spacing: -.025em; }
.day-header button, .empty button { min-height: 40px; padding: 0 12px; border-radius: 13px; color: var(--dn-accent-ink); background: var(--dn-accent); gap: 3px; }
.day-group + .day-group, .plan, .day-group .empty { border-top: 1px solid var(--dn-line); }
.empty { display: flex; flex-direction: column; align-items: center; gap: 9px; padding: 24px 0; color: var(--dn-muted); font-weight: 650; }
.day-group .empty { flex-direction: row; justify-content: center; flex-wrap: wrap; padding: 18px 0; }
.plan { --clock: 56px; display: grid; grid-template-columns: var(--clock) minmax(0,1fr) 80px; padding: 11px 0; position: relative; min-height: 80px; }
.plan .event-main { grid-area: 1/1/2/3; align-items: start; text-align: left; justify-content: start; gap: 0; min-width: 0; padding-block: 4px; }
.plan .lesson { display: flex; grid-column: 1/-1; font-weight: 750; line-height: 1.3; }
.planner .sync-warning { flex: none; min-height: 32px; color: var(--dn-accent-ink); font-size: 13px; }
.time { width: var(--clock); flex: none; font-size: 15px; padding-top: 1px; }
.time.all-day { font-size: 13px; padding-right: 10px; }
.time small { display: block; color: var(--dn-muted); font-weight: 600; margin-top: 6px; }
.summary { display: grid; gap: 6px; min-width: 0; overflow-wrap: anywhere; }
.summary strong { font-size: 17px; font-weight: 800; }
.metadata, .metadata span { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; }
.metadata, .summary small { font-size: 12px; color: var(--dn-muted); }
.metadata ion-icon { font-size: 14px; }
.tag { color: var(--dn-ink); background: color-mix(in srgb, var(--tone) 24%, white); border-radius: 6px; padding: 3px 7px; }
.plan .note { grid-column: 2/-1; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; text-align: left; color: var(--dn-muted); font-weight: 500; line-height: 1.45; }
.plan .place { grid-column: 2/-1; justify-content: start; font-size: 13px; font-weight: 650; min-height: 34px; overflow-wrap: anywhere; color: var(--dn-accent-ink); text-underline-offset: 3px; }
.place ion-icon { font-size: 15px; }
.plan .complete, .plan .more { position: absolute; right: -4px; width: 44px; height: 44px; border-radius: 50%; color: var(--dn-muted); }
.plan .complete { top: 9px; right: 40px; }
.plan .more { top: 9px; }
.complete ion-icon { font-size: 24px; }
.more ion-icon { font-size: 21px; }
.completed .complete { color: var(--dn-accent-ink); }
.completed strong { text-decoration: line-through; color: var(--dn-muted); }
.agenda-tools label { background: white; padding: 0 13px; border-radius: 15px; border: 1px solid var(--dn-line); gap: 8px; }
.agenda-tools input { flex: 1; min-width: 0; background: transparent; border: 0; height: 46px; font-size: 16px; }
.agenda-tools div { margin-top: 10px; }
.agenda-tools button { font-size: 13px; padding-inline: 5px; }

@media (max-width: 370px) {
  .topbar { gap: 0; padding-inline: 1px 5px; }
  .topbar .steps button { min-width: 28px; }
  .topbar .month-toggle { padding-inline: 5px; font-size: 18px; gap: 2px; }
  .agenda-tools button { font-size: 12px; }
}
@media (max-height: 680px) {
  .calendar-page { --calendar-row: 34px; }
  .day .number { height: 27px; }
  .marks { top: calc(50% + 14px); }
  .topbar { min-height: 48px; padding-block: 0; }
  .dock { padding-block: 4px; }
}
@media (min-width: 900px) {
  .topbar { padding: 18px 22px 14px; }
  .topbar .steps button { min-width: 44px; }
  .workspace { grid-template-columns: minmax(340px, 36%) minmax(0,1fr); grid-template-rows: minmax(0,1fr); }
  .calendar-card { overflow-y: auto; padding: 0 20px; }
  .calendar-card + .timeline { border: 1px solid var(--hairline); border-radius: 18px 18px 0 0; margin-right: 22px; }
  .desktop-tools { display: grid; margin: 20px 9px; padding-top: 14px; border-top: 1px solid var(--hairline); }
  .desktop-tools :is(button,label) { display: flex; align-items: center; gap: 12px; min-height: 44px; position: relative; background: transparent; font-size: 15px; font-weight: 700; color: var(--dn-ink); padding: 0 8px; }
  .desktop-tools input, .desktop-tools input::-webkit-calendar-picker-indicator { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
  .desktop-tools ion-icon { font-size: 19px; color: var(--dn-muted); }
  .planner:not(.list-mode) .dock { margin: 0 22px 8px 36%; border-radius: 0 0 18px 18px; border: 1px solid var(--hairline); border-top: 0; }
}
@media (max-height: 520px) and (max-width: 899px) { .calendar-card { max-height: 32dvh; overflow-y: auto; } }
@media (hover: hover) {
  .day:hover:not([aria-current]) .number, .topbar button:hover, .desktop-tools :is(button,label):hover { background: var(--selection); border-radius: 9px; }
}
@media (prefers-reduced-motion: reduce) { .day .number { transition: none; } }
</style>
