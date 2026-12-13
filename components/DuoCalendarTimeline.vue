<template>
  <section class="timeline" aria-label="Rozkład dnia" data-no-swipe>
    <div class="date-row">
      <small :title="zone">{{ zoneLabel }}</small>
      <button class="day-title" @click="emit('details')">
        <strong>{{ label }}</strong>
        <span v-if="items.length">{{ items.length }}</span>
        <ion-icon :icon="chevronForwardOutline" />
      </button>
    </div>
    <div v-if="allDay.length" class="all-day">
      <small>Cały dzień</small>
      <div>
        <button v-for="plan in allDay" :key="plan.event.id" :style="plan.style" @click="emit('details', plan.event.id)">{{ plan.event.title }}</button>
      </div>
    </div>
    <div ref="viewport" class="scroll-hours" tabindex="0" aria-label="Godziny dnia">
      <div class="hours" :style="{ '--height': hourHeight + 'px' }">
        <button v-for="(hour, index) in hours" :key="hour" class="hour" :aria-label="'Dodaj plan o ' + hour" @click="emit('add', hour)">
          <span :class="{ obscured: today && Math.abs(clockMinutes(now) - index * 60) < 15 }">{{ hour }}</span>
        </button>
        <div class="events">
          <button v-for="slot in slots" :key="slot.item.event.id" class="block" :style="{
              ...slot.item.style, top: slot.from / 14.4 + '%', height: 'calc(' + (slot.until - slot.from) / 14.4 + '% - 2px)',
              left: slot.column / slot.columns * 100 + '%', width: 'calc(' + 100 / slot.columns + '% - 3px)'
            }" :class="{ done: slot.item.event.is_completed }" :aria-label="slot.item.event.title + ', ' + time(slot.item)"
            @click="emit('details', slot.item.event.id)">
            <strong>{{ slot.item.event.title }}</strong>
            <small v-if="slot.until - slot.from >= 45">{{ time(slot.item) }}{{ slot.item.event.location ? ' · ' + slot.item.event.location : '' }}</small>
          </button>
        </div>
        <div v-if="today" class="current" :style="{ top: clockMinutes(now) / 14.4 + '%' }">
          <span>{{ calendarTime(now) }}</span>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { chevronForwardOutline } from 'ionicons/icons'
import { calendarTime, clockMinutes, dayAtNoon, dayTimeline } from '~/utils/calendarDates'
import type { EventItem } from '~/types/duo'

type Entry = { event: EventItem; style: { '--tone': string }; start: Date; end: Date | null; allDay: boolean }
const props = defineProps<{ day: string; label: string; items: Entry[]; now: Date; today: boolean }>()
const emit = defineEmits<{ add: [time: string]; details: [id?: string] }>()
const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0') + ':00')
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
const zoneLabel = computed(() => new Intl.DateTimeFormat('en-GB', { timeZoneName: 'short' })
  .formatToParts(dayAtNoon(props.day)).find(part => part.type === 'timeZoneName')?.value ?? '')
const time = (item: Entry) => calendarTime(item.start) + (item.end ? '–' + calendarTime(item.end) : '')
const allDay = computed(() => props.items.filter(item => item.allDay))
const slots = computed(() => dayTimeline(props.items, props.day))
const viewport = ref<HTMLElement>()
const hourHeight = 72
function reveal(id?: string) {
  const view = viewport.value
  if (!view) return
  const target = id && slots.value.find(slot => slot.item.event.id === id)
  const minute = target ? target.from : props.today ? clockMinutes(props.now) : slots.value[0]?.from ?? 9 * 60
  view.scrollTop = Math.max(0, minute / 60 * hourHeight + 16 - view.clientHeight * (target ? .18 : .35))
}
defineExpose({ reveal })
// Ionic mounts the tab before its first visible layout. Wait until it can scroll.
let firstLayout: ResizeObserver | undefined
onMounted(() => {
  firstLayout = new ResizeObserver(() => {
    if (!viewport.value?.clientHeight) return
    reveal()
    firstLayout?.disconnect()
  })
  firstLayout.observe(viewport.value!)
})
onUnmounted(() => firstLayout?.disconnect())
watch(() => props.day, () => reveal(), { flush: 'post' })
watch(() => slots.value.length, (size, old) => {
  if (!props.today && !old && size) reveal()
}, { flush: 'post' })
</script>

<style scoped>
.timeline {
  --rail: 61px; display: flex; flex-direction: column; min-width: 0; min-height: 0;
  background: var(--dn-bg); font-variant-numeric: tabular-nums; color: var(--dn-ink);
}
button { background: transparent; padding: 0; color: inherit; font: inherit; }
button:focus-visible, .scroll-hours:focus-visible { outline: 2px solid var(--dn-accent-ink); outline-offset: -2px; }
.date-row, .all-day { display: grid; grid-template-columns: var(--rail) minmax(0,1fr); align-items: center; border-bottom: 1px solid var(--hairline); }
.date-row { position: relative; background: var(--paper); min-height: 40px; }
.date-row > small, .all-day > small { text-align: center; font-size: 11px; font-weight: 700; color: var(--dn-muted); }
.day-title { display: flex; align-items: center; justify-content: center; gap: 7px; padding-right: var(--rail); min-height: 42px; font-size: 14px; }
.day-title span { font-size: 11px; padding: 2px 6px; border-radius: 9px; background: var(--dn-accent); color: var(--dn-accent-ink); font-weight: 800; }
.day-title ion-icon { font-size: 14px; color: var(--dn-muted); }
.all-day > div { max-height: 74px; overflow: auto; padding: 3px 8px 3px 0; }
.scroll-hours { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; padding-block: 16px 36px; }
.hours { position: relative; height: calc(var(--height) * 24); }
.hour { display: block; position: relative; width: 100%; height: var(--height); text-align: right; }
.hour::before { content: ''; position: absolute; inset: 0 0 0 var(--rail); border-top: 1px solid var(--hairline); border-left: 1px solid var(--hairline); }
.hour span, .current span { position: absolute; top: 0; left: 0; transform: translateY(-50%); width: var(--rail); padding-right: 10px; text-align: right; font-size: 12px; color: var(--dn-muted); }
.obscured { visibility: hidden; }
.events { position: absolute; z-index: 1; inset: 0 6px 0 calc(var(--rail) + 5px); pointer-events: none; }
.block, .all-day button {
  text-align: left; background: color-mix(in srgb, var(--tone) 21%, var(--dn-bg)); color: var(--dn-ink);
  overflow: hidden; border-left: 4px solid color-mix(in srgb, var(--tone) 85%, var(--dn-ink)); border-radius: 6px;
  padding: 6px 9px; font-size: 14px; line-height: 1.35;
}
.block { display: flex; flex-direction: column; gap: 2px; position: absolute; min-height: 32px; pointer-events: auto; }
.all-day button { display: block; width: 100%; margin-bottom: 2px; }
.block strong, .block small, .all-day button { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; flex: none; font-weight: 800; }
.block small { font-size: 12px; font-weight: 600; }
.done strong { text-decoration: line-through; }
.current { position: absolute; inset-inline: 0; pointer-events: none; color: var(--today); }
.current span { font-weight: 800; color: inherit; }
.current::before, .current::after { content: ''; position: absolute; left: var(--rail); right: 0; background: currentColor; height: 1px; }
.current::after { width: 7px; height: 7px; border-radius: 50%; transform: translate(-50%, -3px); }
@media (hover: hover) { .hour:hover::before { background: var(--paper); } .block:hover { filter: brightness(.97); } }
@media (min-width: 900px) { .timeline { --rail: 76px; } .day-title { min-height: 54px; font-size: 16px; } }
</style>
