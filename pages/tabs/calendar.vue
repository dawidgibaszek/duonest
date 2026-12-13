<template>
  <ion-page class="section-page section-page--calendar" :class="{ 'compact-calendar': narrow, 'pocket-month': pocketMonth }">
    <ion-header class="ion-no-border" :translucent="true">
      <ion-toolbar v-if="narrow">
        <div class="pocket-header dn-local-button-colors">
          <NuxtLink to="/tabs/daily" replace aria-label="Wróć do organizacji"><ion-icon :icon="arrowBackOutline" /></NuxtLink>
          <h1 v-if="mode === 'agenda'" class="month-label">Terminarz</h1>
          <label v-else class="month-label">
            <strong aria-live="polite">{{ period }}</strong>
            <ion-icon :icon="chevronDownOutline" aria-hidden="true" />
            <input type="date" :value="selected" aria-label="Przejdź do daty" @change="jump" />
          </label>
          <button :aria-expanded="filtersOpen" :class="{ filtered: filter }" aria-label="Filtruj plany" @click="filtersOpen = !filtersOpen">
            <ion-icon :icon="optionsOutline" />
          </button>
          <button aria-label="Synchronizacja kalendarza" @click="showSync = true"><ion-icon :icon="syncOutline" /></button>
          <button v-if="mode !== 'agenda'" class="today" @click="selected = today">Dziś</button>
        </div>
      </ion-toolbar>
      <DuoSectionBack v-else />
      <ion-toolbar v-if="!narrow">
        <div class="dn-page-header planner-header">
          <button type="button" class="dn-header-btn dn-header-btn--icon" aria-label="Synchronizacja kalendarza" @click="showSync = true">
            <ion-icon :icon="syncOutline" />
          </button>
          <div>
            <h1 class="dn-header-title">Terminarz</h1>
            <small v-if="isPartnerOnline">{{ partnerUser?.name || partnerTitle }} w aplikacji</small>
          </div>
          <button type="button" class="dn-header-btn dn-header-btn--icon new-plan" aria-label="Dodaj plan" @click="addPlan()">
            <ion-icon :icon="addOutline" />
          </button>
        </div>
      </ion-toolbar>
    </ion-header>
    <ion-content ref="content" class="planner-bg dn-refreshable" :fullscreen="!narrow">
      <ion-refresher slot="fixed" @ionRefresh="refresh">
        <ion-refresher-content pulling-text="Przeciągnij, aby odświeżyć" refreshing-spinner="crescent" />
      </ion-refresher>
      <main class="planner dn-local-button-colors" :class="{ 'list-mode': mode === 'agenda' }">
        <div class="tools">
          <div class="views" role="group" aria-label="Widok terminarza">
            <button v-for="view in views" :key="view.id" :aria-pressed="mode === view.id" @click="mode = view.id">
              <ion-icon :icon="view.icon" aria-hidden="true" />{{ view.label }}
            </button>
          </div>
          <div v-if="narrow && mode !== 'agenda'" class="step-month">
            <button :aria-label="mode === 'week' ? 'Poprzedni tydzień' : 'Poprzedni miesiąc'" @click="navigate(-1)"><ion-icon :icon="chevronBackOutline" /></button>
            <button :aria-label="mode === 'week' ? 'Następny tydzień' : 'Następny miesiąc'" @click="navigate(1)"><ion-icon :icon="chevronForwardOutline" /></button>
          </div>
          <button v-else-if="narrow" class="agenda-add" aria-label="Dodaj plan" @click="addPlan()"><ion-icon :icon="addOutline" />Dodaj</button>
          <button v-if="!narrow" class="filter-toggle" :aria-expanded="filtersOpen" aria-controls="plan-filters" aria-label="Filtruj plany" @click="filtersOpen = !filtersOpen">
            <ion-icon :icon="optionsOutline" />
          </button>
        </div>
        <div v-if="filtersOpen" id="plan-filters" class="filters" role="group" aria-label="Filtr kategorii">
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

        <div class="workspace">
          <section v-if="mode !== 'agenda'" class="calendar-card" :class="{ week: mode === 'week' }" aria-label="Kalendarz"
            @touchstart.passive="touchStart" @touchend.passive="touchEnd" @touchcancel="touch = null">
            <div v-if="!narrow" class="month-nav">
              <label class="month-label">
                <strong aria-live="polite">{{ period }}</strong>
                <ion-icon :icon="chevronDownOutline" aria-hidden="true" />
                <input type="date" :value="selected" aria-label="Przejdź do daty" @change="jump" />
              </label>
              <button class="today" @click="selected = today">Dziś</button>
              <button :aria-label="mode === 'week' ? 'Poprzedni tydzień' : 'Poprzedni miesiąc'" @click="navigate(-1)"><ion-icon :icon="chevronBackOutline" /></button>
              <button :aria-label="mode === 'week' ? 'Następny tydzień' : 'Następny miesiąc'" @click="navigate(1)"><ion-icon :icon="chevronForwardOutline" /></button>
            </div>
            <div class="days" :style="{ '--weeks': days.length / 7, '--lanes': laneCount }">
              <span v-for="name in weekdays" :key="name" class="weekday">{{ name }}</span>
              <button v-for="(cell, i) in cells" :key="cell.day" class="day" :class="{ outside: cell.outside }"
                :aria-label="cell.label" :aria-pressed="cell.day === selected" :aria-current="cell.day === today ? 'date' : undefined"
                :data-day="cell.day" :tabindex="cell.day === selected ? 0 : -1"
                @click="chooseDay(cell.day)" @keydown="dayKey($event, cell.day)">
                <span class="number">{{ cell.number }}</span>
                <template v-if="mode === 'month'">
                  <small v-if="bars[i].hidden" class="overflow-count" aria-hidden="true">+{{ bars[i].hidden }}</small>
                  <span v-for="bar in bars[i].bars" :key="bar.plan.event.id" class="bar" aria-hidden="true"
                    :class="{ done: bar.plan.event.is_completed }"
                    :style="{ ...bar.plan.style, '--row': bar.row, '--span': bar.span }">{{ bar.plan.event.title }}</span>
                </template>
                <span v-if="mode === 'week'" class="marks" aria-hidden="true">
                  <i v-for="plan in cell.items.slice(0, 3)" :key="plan.event.id" :style="plan.style" :class="{ done: plan.event.is_completed }"></i>
                  <span v-if="cell.items.length > 3">+</span>
                </span>
                <span v-if="mode === 'week'" class="previews" aria-hidden="true">
                  <span v-for="plan in cell.items.slice(0, 2)" :key="plan.event.id" :style="plan.style" :class="{ done: plan.event.is_completed }">
                    {{ plan.event.title }}
                  </span>
                  <small v-if="cell.items.length > 2">+{{ cell.items.length - 2 }}</small>
                </span>
              </button>
            </div>
          </section>
          <section v-else class="agenda-tools" aria-label="Wyszukiwanie planów">
            <label><ion-icon :icon="searchOutline" /><input v-model="query" type="search" aria-label="Szukaj planu" placeholder="Szukaj po nazwie, miejscu lub notatce" /></label>
            <div role="group" aria-label="Status planu">
              <button v-for="tab in lists" :key="tab.id" :aria-pressed="list === tab.id" @click="list = tab.id">{{ tab.label }}</button>
            </div>
          </section>

          <div v-if="pocketMonth" class="month-actions">
            <button class="focus-day" @click="dayOpen = true">
              <span>{{ fullDay(selected) }}</span>
              <small>{{ selectedSummary }}</small>
            </button>
            <button class="new-plan" aria-label="Dodaj plan" @click="addPlan()"><ion-icon :icon="addOutline" /></button>
          </div>
          <DuoCalendarDaySheet ref="details" :as-sheet="pocketMonth" :open="dayOpen" :label="fullDay(selected)" @close="dayOpen = false">
            <section class="schedule dn-local-button-colors" aria-label="Plany">
              <div v-for="(group, index) in groups" :key="group.day" class="day-group">
                <h3 v-if="mode === 'week' && index === 1" class="week-rest">Pozostałe plany tygodnia</h3>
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
              <div v-if="!groups.length" class="empty">
                <DuoIcon name="calendar-heart" :size="32" />
                <span>{{ filter || query ? 'Brak pasujących planów' : emptyLabel }}</span>
                <button v-if="filter || query" @click="query = ''; setFilter(null)">Wyczyść filtry</button>
                <button v-else @click="addPlan()">Dodaj plan</button>
              </div>
              <button v-if="upcoming" class="upcoming" @click="selected = upcoming.first">
                <ion-icon :icon="calendarOutline" />
                <span><small>Najbliższy plan · {{ shortDay(upcoming.start) }}, {{ upcoming.allDay ? 'cały dzień' : calendarTime(upcoming.start) }}</small>
                  <strong>{{ upcoming.event.title }}</strong></span>
                <ion-icon :icon="chevronForwardOutline" />
              </button>
            </section>
          </DuoCalendarDaySheet>
        </div>
      </main>
      <DuoCalendarPlanModal ref="editor" @saved="onSaved" @export="exportPlan = $event" />
      <DuoCalendarSyncModal :is-open="showSync" @close="showSync = false" />
      <DuoActionSheet section="calendar" :is-open="!!actions" :title="actions?.title" :buttons="actionButtons" @dismiss="actions = null" />
      <DuoActionSheet section="calendar" :is-open="!!exportPlan" title="Dodaj do kalendarza" :subtitle="exportPlan?.title" :buttons="exportButtons" @dismiss="exportPlan = null" />
    </ion-content>
  </ion-page>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import {
  addOutline, arrowBackOutline, calendarOutline, checkmarkCircle, chevronBackOutline, chevronDownOutline, chevronForwardOutline,
  closeOutline, ellipseOutline, ellipsisHorizontal, giftOutline, gridOutline, listOutline, locationOutline,
  logoApple, logoGoogle, logoWindows, optionsOutline, pencilOutline, schoolOutline, searchOutline, syncOutline, trashOutline
} from 'ionicons/icons'
import type { EventItem } from '~/types/duo'
import { useDuoState } from '~/composables/useDuoState'
import { useConfirm } from '~/composables/useConfirm'
import { provideCalendarSources } from '~/composables/useCalendarSources'
import DuoCalendarPlanModal from '~/components/DuoCalendarPlanModal.vue'
import DuoCalendarDaySheet from '~/components/DuoCalendarDaySheet.vue'
import { calendarBars, calendarDay, calendarDays, calendarTime, dayAtNoon, planCategories, planRange, shiftDay, shiftMonth } from '~/utils/calendarDates'
import { downloadIcsFile, generateGoogleCalendarUrl, generateOutlookCalendarUrl, generateSingleEventIcs } from '~/utils/calendarSync'

const { eventsList, partnerUser, partnerTitle, isPartnerOnline, deleteEvent, toggleEventCompleted, triggerToast, initFirebaseSync } = useDuoState()
const { confirm } = useConfirm()
const editor = ref<InstanceType<typeof DuoCalendarPlanModal>>()
const details = ref<InstanceType<typeof DuoCalendarDaySheet>>()
const content = ref<{ $el: HTMLIonContentElement }>()
const views = [
  { id: 'month', label: 'Miesiąc', icon: gridOutline },
  { id: 'week', label: 'Tydzień', icon: calendarOutline },
  { id: 'agenda', label: 'Lista', icon: listOutline }
] as const
const lists = [
  { id: 'next', label: 'Nadchodzące', empty: 'Brak nadchodzących planów' },
  { id: 'past', label: 'Minione', empty: 'Brak minionych planów' },
  { id: 'done', label: 'Zrealizowane', empty: 'Brak zrealizowanych planów' }
] as const
const weekdays = ['Pon', 'Wt', 'Śr', 'Czw', 'Pt', 'Sob', 'Nd']
const mode = ref<typeof views[number]['id']>('month')
const narrowScreen = import.meta.client ? window.matchMedia('(max-width: 979px)') : null
const shortScreen = import.meta.client ? window.matchMedia('(max-height: 770px)') : null
const short = ref(shortScreen?.matches ?? false)
const resizeHeight = () => { short.value = shortScreen?.matches ?? false }
const narrow = ref(narrowScreen?.matches ?? false)
const pocketMonth = computed(() => narrow.value && mode.value === 'month')
const dayOpen = ref(false)
function resizeCalendar() {
  narrow.value = narrowScreen?.matches ?? false
  dayOpen.value = false
}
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
const monthFormat = new Intl.DateTimeFormat('pl-PL', { month: 'long', year: 'numeric' })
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
  if (mode.value !== 'week') return capitalize(monthFormat.format(dayAtNoon(selected.value)))
  const first = dayAtNoon(days.value[0])
  const last = dayAtNoon(days.value[6])
  return (first.getMonth() === last.getMonth() ? first.getDate() : shortDay(first)) + '–' + shortDay(last)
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
const plans = computed(() => visibleEvents.value.flatMap(({ event, lesson, allDay, cat }) => {
  if (filter.value && (lesson ? 'classes' : event.category) !== filter.value) return []
  const range = planRange(event)
  if (!range) return []
  const span = range.end && range.last !== range.first
    ? shortDay(range.start) + ' – ' + shortDay(allDay ? dayAtNoon(range.last) : range.end) : ''
  return [{ ...range, event, lesson, allDay, cat, span, style: { '--tone': 'var(--dn-icon-' + cat.tone + ')' } }]
}).sort((a, b) => a.start.getTime() - b.start.getTime()))
type Plan = typeof plans.value[number]

const laneCount = computed(() => short.value && narrow.value && days.value.length === 42 ? 2 : 3)
const bars = computed(() => calendarBars(days.value, plans.value, laneCount.value))
const cells = computed(() => days.value.map(day => {
  const items = plans.value.filter(plan => plan.first <= day && day <= plan.last)
  return {
    day, items, number: Number(day.slice(-2)),
    outside: mode.value === 'month' && day.slice(0, 7) !== selected.value.slice(0, 7),
    label: fullDay(day) + ', liczba planów: ' + items.length
  }
}))
const selectedSummary = computed(() => {
  const items = cells.value.find(cell => cell.day === selected.value)?.items ?? []
  if (!items.length) return filter.value ? 'Brak planów w tej kategorii' : 'Ten dzień jest wolny'
  const first = items[0]
  const time = first.allDay ? 'Cały dzień · ' : first.first === selected.value ? calendarTime(first.start) + ' · ' : ''
  return time + first.event.title + (items.length > 1 ? '  +' + (items.length - 1) : '')
})
const groups = computed(() => {
  if (mode.value !== 'agenda') {
    const current = cells.value.find(cell => cell.day === selected.value)!
    if (mode.value === 'month') return [current]
    const seen = new Set(current.items)
    const others = cells.value.map(cell => {
      const items = cell.items.filter(item => !seen.has(item))
      items.forEach(item => seen.add(item))
      return { day: cell.day, items }
    })
    return [current, ...others.filter(cell => cell.items.length)]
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
const upcoming = computed(() => {
  if (mode.value !== 'month') return null
  const next = plans.value.find(plan => !plan.event.is_completed && plan.start >= now.value)
  return next && next.first !== selected.value ? next : null
})

function navigate(step: number) {
  selected.value = mode.value === 'week' ? shiftDay(selected.value, step * 7) : shiftMonth(selected.value, step)
}
function chooseDay(day: string) {
  selected.value = day
  if (pocketMonth.value) dayOpen.value = true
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

async function addPlan(day = mode.value === 'agenda' ? today.value : selected.value) {
  if (dayOpen.value) await details.value?.dismiss()
  editor.value?.open(day, filter.value && filter.value !== 'classes' ? filter.value : 'date')
}
async function editPlan(event: EventItem) {
  if (dayOpen.value) await details.value?.dismiss()
  editor.value?.open(selected.value, event.category, event)
}
function onSaved(day: string, cat: EventItem['category']) {
  selected.value = day
  if (filter.value && filter.value !== cat) setFilter(null)
  if (mode.value === 'agenda') mode.value = 'month'
  content.value?.$el.scrollToTop(0)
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
    { text: 'Apple / plik .ics', icon: logoApple, handler: () => {
      downloadIcsFile(event.title.replace(/[^\p{L}\p{N}_-]/gu, '_') + '.ics', generateSingleEventIcs(event))
      triggerToast('Pobrano plik planu (.ics)')
    } },
    { text: 'Microsoft Outlook', icon: logoWindows, handler: () => { window.open(generateOutlookCalendarUrl(event), '_blank', 'noopener') } },
    cancel
  ] : []
})
async function refresh(event?: CustomEvent) {
  try { await Promise.all([initFirebaseSync(), reload()]) }
  catch { triggerToast('Nie udało się odświeżyć terminarza.', { type: 'warning' }) }
  finally { await (event?.target as HTMLIonRefresherElement | undefined)?.complete() }
}
function tick() {
  const followToday = selected.value === today.value
  now.value = new Date()
  if (followToday) selected.value = today.value
}
let timer: ReturnType<typeof setInterval>
onMounted(() => {
  shortScreen?.addEventListener('change', resizeHeight)
  narrowScreen?.addEventListener('change', resizeCalendar)
  void refresh()
  timer = setInterval(tick, 60_000)
  document.addEventListener('visibilitychange', tick)
})
onUnmounted(() => {
  shortScreen?.removeEventListener('change', resizeHeight)
  narrowScreen?.removeEventListener('change', resizeCalendar)
  clearInterval(timer)
  document.removeEventListener('visibilitychange', tick)
})
</script>

<style scoped>
.section-page--calendar { --gutter: clamp(12px, 4vw, 26px); --limit: 1150px; }
.planner-bg { --background: var(--dn-canvas); }
.planner, .planner-header { max-width: var(--limit); margin-inline: auto; padding-inline: var(--gutter); color: var(--dn-ink); }
.planner-header { display: grid; grid-template-columns: 44px 1fr 44px; align-items: center; text-align: center; }
.planner-header button { height: 44px; width: 44px; border-radius: 50%; }
.planner-header .new-plan { --dn-button-surface: var(--dn-ink); --dn-button-ink: var(--dn-bg); }
.new-plan ion-icon { color: inherit; font-size: 24px; }
.dn-header-title { justify-content: center; margin: 0; font-size: 25px; }
.planner-header small { font-size: 12px; color: var(--dn-muted); }
.planner { padding-top: 10px; padding-bottom: 32px; font-size: 14px; font-variant-numeric: tabular-nums; }
.week-rest { margin: 0 -20px; padding: 11px 20px; background: var(--dn-canvas); color: var(--dn-accent-ink); font-size: 14px; font-weight: 750; }
:is(.planner,.schedule) button, .place { display: flex; align-items: center; justify-content: center; gap: 6px; background: transparent; padding: 0; color: inherit; font: inherit; font-weight: 750; line-height: 1.3; }
:is(.planner,.schedule) button:focus-visible, :is(.planner,.schedule) a:focus-visible, .month-label:focus-within { outline: 2px solid var(--dn-accent-ink); outline-offset: -2px; }
:is(.planner,.schedule) ion-icon { flex: none; font-size: 18px; }
.tools, .month-nav, .views, .filters, .day-header, .agenda-tools div, .agenda-tools label { display: flex; align-items: center; }
.tools { gap: 10px; margin-bottom: 12px; }
.views { flex: 1; padding: 4px; background: var(--dn-accent); border-radius: 16px; }
.views button, .agenda-tools button { flex: 1; min-height: 38px; border-radius: 12px; color: var(--dn-accent-ink); }
.views button[aria-pressed=true], .agenda-tools button[aria-pressed=true] { background: white; color: var(--dn-ink); box-shadow: 0 2px 6px #24343312; }
.views ion-icon { font-size: 16px; }
.planner .filter-toggle { height: 44px; width: 44px; background: var(--dn-bg); border: 1px solid var(--dn-line); border-radius: 15px; }
.filter-toggle ion-icon { font-size: 21px; }
.planner .filter-toggle[aria-expanded=true] { color: white; background: var(--dn-ink); }
.filters { gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
.filters button, .planner .clear-filter { min-height: 38px; padding: 0 11px; border-radius: 12px; background: white; font-size: 13px; }
.filters button[aria-pressed=true], .planner .clear-filter { background: var(--dn-ink); color: white; }
.planner .clear-filter { margin-bottom: 12px; }
.workspace { display: grid; gap: 14px; align-items: start; grid-template-columns: minmax(0, 1fr); }
.calendar-card, .schedule { min-width: 0; border-radius: 22px; background: var(--dn-bg); border: 1px solid var(--dn-line); overflow: hidden; }
.calendar-card { touch-action: pan-y; }
.month-nav { padding: 9px 8px 6px 16px; }
.month-label { position: relative; display: flex; gap: 5px; align-items: center; flex: 1; min-width: 0; min-height: 42px; font-size: clamp(17px, 4.7vw, 22px); letter-spacing: -.025em; }
.month-label strong { font-weight: 850; }
.month-label ion-icon { font-size: 14px; color: var(--dn-muted); }
.month-label input { opacity: 0; position: absolute; inset: 0; width: 100%; height: 100%; cursor: pointer; }
.month-label input::-webkit-calendar-picker-indicator { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; cursor: pointer; }
.month-nav button { width: 40px; height: 40px; border-radius: 12px; }
.month-nav .today { background: var(--dn-accent); color: var(--dn-accent-ink); width: 53px; font-size: 14px; margin-right: 4px; }
.days { display: grid; grid-template-columns: repeat(7,minmax(0, 1fr)); }
.weekday { color: var(--dn-muted); font-weight: 700; font-size: 12px; text-align: center; padding: 5px 0 9px; }
.days > :nth-child(7n), .days > :nth-child(7n-1) { background: color-mix(in srgb, var(--dn-canvas) 42%, white); }
.days .day { position: relative; flex-direction: column; min-width: 0; gap: 1px; min-height: clamp(46px, 6.1vh, 58px); font-size: 15px; border-top: 1px solid var(--dn-line); }
.day:not(:nth-child(7n)) { border-right: 1px solid var(--dn-line); }
.day .number { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; }
.day.outside { color: var(--dn-muted); font-weight: 450; }
.day[aria-current] .number { background: var(--dn-accent-deep); color: var(--dn-accent-ink); font-weight: 900; }
.day[aria-pressed=true] { background: var(--dn-canvas); }
.day[aria-pressed=true] .number { background: var(--dn-ink); color: white; }
.marks { display: flex; align-items: center; gap: 3px; height: 8px; font-size: 11px; }
.marks i { width: 6px; height: 6px; background: var(--tone); border-radius: 50%; }
.marks i.done { background: transparent; border: 1px solid var(--dn-muted); }
.previews { display: none; }
.schedule { padding: 0 clamp(12px, 3.8vw, 20px); color: var(--dn-ink); font-size: 14px; font-variant-numeric: tabular-nums; }
.day-header { justify-content: space-between; gap: 6px; min-height: 64px; }
.day-header h2 { margin: 0; font-size: 18px; font-weight: 830; letter-spacing: -.025em; }
.day-header button, .empty button { min-height: 40px; padding: 0 12px; border-radius: 13px; color: var(--dn-accent-ink); background: var(--dn-accent); gap: 3px; }
.day-group + .day-group, .plan, .upcoming, .day-group .empty { border-top: 1px solid var(--dn-line); }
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
.tag, .previews span { color: var(--dn-ink); background: color-mix(in srgb, var(--tone) 24%, white); border-radius: 6px; padding: 3px 7px; }
.plan .note { grid-column: 2/-1; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; text-align: left; color: var(--dn-muted); font-weight: 500; line-height: 1.45; }
.plan .place { grid-column: 2/-1; justify-content: start; font-size: 13px; font-weight: 650; min-height: 34px; overflow-wrap: anywhere; color: var(--dn-accent-ink); text-underline-offset: 3px; }
.place ion-icon { font-size: 15px; }
.plan .complete, .plan .more { position: absolute; right: -4px; width: 44px; height: 44px; border-radius: 50%; color: var(--dn-muted); }
.plan .complete { top: 9px; right: 40px; }
.plan .more { top: 9px; }
.complete ion-icon { font-size: 24px; }
.more ion-icon { font-size: 21px; }
.completed .complete { color: var(--dn-accent-ink); }
.completed strong, .previews .done { text-decoration: line-through; color: var(--dn-muted); }
.schedule .upcoming { width: 100%; padding: 15px 0; gap: 12px; color: var(--dn-accent-ink); text-align: left; }
.upcoming span { flex: 1; min-width: 0; }
.upcoming strong { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dn-ink); margin-top: 3px; font-size: 15px; }
.agenda-tools label { background: white; padding: 0 13px; border-radius: 15px; border: 1px solid var(--dn-line); gap: 8px; }
.agenda-tools input { flex: 1; min-width: 0; background: transparent; border: 0; height: 46px; font-size: 16px; }
.agenda-tools div { margin-top: 10px; }
.agenda-tools button { font-size: 13px; padding-inline: 5px; }
@media (max-width: 370px) {
  .views ion-icon { display: none; }
  .month-nav { padding-left: 9px; }
  .month-label { font-size: 15px; gap: 2px; }
  .month-nav button { width: 36px; }
  .month-nav .today { width: 43px; margin-right: 0; }
  .day-header h2 { font-size: 16px; }
  .agenda-tools button { font-size: 12px; }
}
@media (min-width: 700px) {
  .tools { max-width: 460px; }
  .marks { display: none; }
  .previews { display: grid; gap: 3px; width: 100%; font-size: 12px; text-align: left; }
  .previews span { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow-wrap: anywhere; overflow: hidden; }
  .previews small { font-size: 11px; padding-left: 6px; }
  .days .day { justify-content: start; min-height: 100px; padding: 5px; align-items: start; }
  .weekday { text-align: left; padding-left: 13px; }
  .month-nav { padding: 12px 14px 10px 18px; }
  .list-mode { max-width: 760px; }
  .list-mode .tools { max-width: none; }
}
@media (min-width: 980px) {
  .workspace:has(.calendar-card) { grid-template-columns: minmax(0, 1fr) minmax(335px, 33%); gap: 18px; }
  .calendar-card { position: sticky; top: 8px; }
}
.calendar-card:not(.week) .day {
  --bar-height: 19px;
  justify-content: flex-start; align-items: center; min-height: 106px; padding: 4px 0 0;
  border-radius: 0; overflow: visible;
}
.bar {
  position: absolute; z-index: 1; pointer-events: none;
  left: 1px; top: calc(35px + var(--row) * (var(--bar-height) + 2px));
  width: calc(var(--span) * (100% + 1px) - 3px); height: var(--bar-height);
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis; text-align: left;
  font-size: 12px; line-height: var(--bar-height); font-weight: 750; padding-inline: 4px;
  background: color-mix(in srgb, var(--tone) 36%, var(--dn-bg)); color: var(--dn-ink); border-radius: 4px;
}
.bar.done { text-decoration: line-through; background: var(--dn-canvas); color: var(--dn-muted); }
.overflow-count { position: absolute; top: 10px; right: 3px; font-size: 11px; color: var(--dn-accent-ink); }
.calendar-card:not(.week) .day:nth-child(7n) { background: color-mix(in srgb, var(--dn-icon-rose) 6%, white); }
.calendar-card:not(.week) .day:nth-child(7n-1) { background: color-mix(in srgb, var(--dn-icon-sky) 7%, white); }
.calendar-card:not(.week) .day[aria-pressed=true] { box-shadow: inset 0 0 0 1.5px var(--dn-icon-fill); }
.calendar-card:not(.week) .day[aria-current] .number { background: var(--dn-accent-ink); color: var(--dn-bg); }
.calendar-card:not(.week) .day:not([aria-current]) .number { background: transparent; color: inherit; }
.calendar-card:not(.week) .weekday { text-align: center; padding-inline: 0; }
.pocket-header, .step-month, .month-actions { display: flex; align-items: center; }
.pocket-header { padding-inline: 5px 12px; color: var(--dn-ink); }
.pocket-header button, .pocket-header a, .step-month button {
  display: grid; place-items: center; color: var(--dn-accent-ink); width: 42px; height: 42px;
  font-size: 21px; background: transparent; border-radius: 12px;
}
.pocket-header .today { font-size: 14px; font-weight: 800; background: var(--dn-bg); width: 54px; margin-left: 4px; }
.pocket-header .filtered, .pocket-header [aria-expanded=true] { background: var(--dn-accent-deep); }
.pocket-header h1 { margin: 0; font-weight: 850; }
.compact-calendar .planner { padding: 3px 6px 0; max-width: none; }
.compact-calendar .tools { margin: 0 5px 8px; gap: 6px; max-width: none; }
.compact-calendar .tools, .compact-calendar .filters, .compact-calendar .clear-filter { flex: none; }
.compact-calendar .clear-filter { align-self: flex-start; }
.compact-calendar .views { border-radius: 14px; padding: 3px; }
.compact-calendar .views button { font-size: 13px; min-height: 36px; gap: 4px; }
.compact-calendar .step-month ion-icon { font-size: 20px; }
.compact-calendar .week { padding-top: 6px; }
.compact-calendar .agenda-add { width: 84px; height: 42px; border-radius: 14px; color: var(--dn-bg); background: var(--dn-accent-ink); }
.section-page.section-page--calendar.pocket-month > ion-content.planner-bg { --padding-bottom: calc(80px + env(safe-area-inset-bottom, 0px)); }
.pocket-month .planner { height: 100%; display: flex; flex-direction: column; }
.pocket-month .workspace { grid-template-rows: 1fr auto; flex: 1; gap: 0; align-items: stretch; }
.pocket-month .calendar-card { display: flex; flex-direction: column; border-radius: 16px; }
.pocket-month .days { flex: 1; grid-template-rows: 30px repeat(var(--weeks), minmax(calc(27px + 17px * var(--lanes)), 1fr)); }
.pocket-month .weekday { line-height: 30px; padding: 0; font-size: 11px; font-weight: 800; color: var(--dn-accent-ink); }
.pocket-month .calendar-card .day { min-height: 0; padding-top: 3px; font-size: 13px; --bar-height: 15px; }
.pocket-month .number { width: 22px; height: 22px; }
.pocket-month .bar { top: calc(27px + var(--row) * 17px); font-size: clamp(10px, 2.7vw, 12px); padding-inline: 2px; border-radius: 3px; }
.pocket-month .overflow-count { right: 1px; font-size: 10px; top: 8px; }
.pocket-month .day:has(.overflow-count) .number { align-self: flex-start; }
.month-actions { justify-content: space-between; gap: 10px; padding: 7px 10px 8px; }
.month-actions .focus-day { flex-direction: column; gap: 2px; align-items: start; flex: 1; min-width: 0; min-height: 46px; }
.focus-day small, .focus-day span { max-width: 100%; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.focus-day small { font-size: 13px; color: var(--dn-accent-ink); font-weight: 600; }
.month-actions .new-plan {
  width: 50px; height: 50px; border-radius: 17px; color: var(--dn-bg); background: var(--dn-accent-ink);
  box-shadow: 0 4px 10px rgba(var(--dn-accent-ink-rgb), .23);
}
.month-actions .new-plan ion-icon { font-size: 27px; }
@media (max-width: 400px) {
  .compact-calendar .views ion-icon { display: none; }
  .pocket-header .month-label { font-size: 16px; }
}
@media (max-width: 350px) {
  .pocket-header button, .pocket-header a, .step-month button { width: 36px; }
  .pocket-header .today { width: 44px; }
  .compact-calendar .views button { font-size: 12px; }
  .compact-calendar .agenda-add { width: 72px; }
}
@media (hover: hover) {
  .day:hover, .month-nav button:hover, .tools button:not([aria-pressed=true]):hover, .plan .more:hover, .plan .complete:hover { background: var(--dn-accent); }
  button.event-main:hover strong, .upcoming:hover strong { text-decoration: underline; }
}
</style>
