<template>
  <section class="sources dn-local-button-colors" aria-label="Plan zajęć" :aria-busy="pending">
    <p v-if="pending && !sources.length && !ready" class="loading" role="status">
      <ion-spinner name="crescent" />Sprawdzam połączone plany…
    </p>
    <form v-else-if="showForm" autocomplete="off" @submit.prevent="save">
      <h3>{{ editing ? 'Ustawienia planu' : 'Połącz plan zajęć' }}</h3>
      <template v-if="!editing">
        <p>Wklej link iCalendar, by automatycznie pobierać zmiany.</p>
        <DuoNestDisclosure class="guide" label="Gdzie znaleźć link w USOSweb?">
          <ol>
            <li>W USOSweb otwórz <b>Mój USOSweb</b>, a następnie <b>Plan zajęć</b>.</li>
            <li>Wybierz <b>Eksportuj</b> i skopiuj <b>Odnośnik do planu</b>.</li>
            <li>Wklej go poniżej. USOS może udostępniać tylko najbliższe zajęcia.</li>
          </ol>
        </DuoNestDisclosure>
      </template>
      <fieldset :disabled="pending">
        <label v-if="!editing" class="field">
          Link do kalendarza
          <input v-model="url" aria-label="Link do kalendarza" type="url" required inputmode="url" autocomplete="off" autocapitalize="off"
            :spellcheck="false" placeholder="https:// lub webcal://" aria-describedby="calendar-url-hint" />
          <small id="calendar-url-hint">Link daje dostęp do planu. Zachowaj go dla siebie.</small>
        </label>
        <label class="field">
          Nazwa planu
          <input v-model="name" type="text" maxlength="48" placeholder="Plan zajęć" />
        </label>
        <fieldset class="permissions">
          <legend>Co zobaczy druga osoba?</legend>
          <label v-for="option in options" :key="option.value" class="choice" :class="{ chosen: visibility === option.value }">
            <ion-icon :icon="option.icon" aria-hidden="true" />
            <span>{{ option.label }}<small>{{ option.hint }}</small></span>
            <input v-model="visibility" type="radio" name="visibility" :value="option.value" :aria-label="option.label" />
          </label>
        </fieldset>
        <small v-if="!editing">Zakres planu do 7 dni wstecz i 120 dni naprzód.</small>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <button class="primary" type="submit" :disabled="!editing && !url.trim()">
          <ion-spinner v-if="saving" name="crescent" />
          <ion-icon v-else :icon="editing ? checkmarkOutline : linkOutline" aria-hidden="true" />
          {{ editing ? 'Zapisz zmiany' : 'Połącz plan' }}
        </button>
        <button v-if="sources.length" type="button" class="cancel" @click="reset">Anuluj</button>
        <button v-else-if="error" type="button" class="cancel" @click="reload()">Wczytaj plany ponownie</button>
      </fieldset>
    </form>

    <template v-else>
      <div class="list-heading">
        <h3>Połączone plany</h3>
        <span>{{ sources.length }} / 3</span>
      </div>
      <p>Zmiany pobierają się automatycznie. Zajęcia możesz edytować w kalendarzu źródłowym.</p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <article v-for="source in sources" :key="source.id" class="source" :aria-label="source.name">
        <div class="source-heading">
          <h4>{{ source.name }}</h4>
          <button type="button" class="disconnect" :aria-label="'Odłącz plan ' + source.name"
            :disabled="pending" @click="remove(source)">
            <ion-icon :icon="unlinkOutline" aria-hidden="true" />
          </button>
        </div>
        <p class="meta">{{ options.find(option => option.value === source.visibility)?.label }} · {{ countLabel(source.count) }}</p>
        <p v-if="source.failed" class="error">Odświeżanie nie powiodło się. Pokazujemy ostatnio pobrany plan.</p>
        <p v-if="source.lastSuccess" class="updated">Ostatnia synchronizacja {{ dateFormat.format(source.lastSuccess) }}</p>
        <div class="actions">
          <button type="button" :disabled="pending" @click="refresh(source.id)">
            <ion-spinner v-if="refreshing === source.id" name="crescent" />
            <ion-icon v-else :icon="refreshOutline" aria-hidden="true" />Odśwież
          </button>
          <button type="button" :disabled="pending" @click="edit(source)">
            <ion-icon :icon="optionsOutline" aria-hidden="true" />Ustawienia
          </button>
        </div>
      </article>
      <button v-if="sources.length < 3" type="button" class="primary" :disabled="pending" @click="adding = true">
        <ion-icon :icon="addOutline" aria-hidden="true" />Połącz kolejny plan
      </button>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  addOutline, checkmarkOutline, linkOutline, lockClosedOutline, optionsOutline, peopleOutline,
  refreshOutline, timeOutline, unlinkOutline
} from 'ionicons/icons'
import { useCalendarSources, type CalendarSource, type CalendarVisibility } from '~/composables/useCalendarSources'
import { useConfirm } from '~/composables/useConfirm'
import DuoNestDisclosure from '~/components/DuoNestDisclosure.vue'

const { sources, ready, pending, error, connect, change, refresh: refreshSource, disconnect, reload } = useCalendarSources()
const { confirm } = useConfirm()

const options = [
  { value: 'private', label: 'Tylko dla mnie', hint: 'Druga osoba nie widzi zajęć.', icon: lockClosedOutline },
  { value: 'busy', label: 'Tylko godziny', hint: 'Widać godziny i podpis „Zajęcia”.', icon: timeOutline },
  { value: 'details', label: 'Pełne szczegóły', hint: 'Widać nazwę zajęć, miejsce i godziny.', icon: peopleOutline }
] as const
const url = ref('')
const name = ref('')
const visibility = ref<CalendarVisibility>('private')
const editing = ref<string | null>(null)
const adding = ref(false)
const saving = ref(false)
const refreshing = ref<string | null>(null)
const showForm = computed(() => !sources.value.length || adding.value || !!editing.value)
const dateFormat = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const plural = new Intl.PluralRules('pl-PL')
function countLabel(count: number) {
  const form = plural.select(count)
  return count + (form === 'one' ? ' termin' : form === 'few' ? ' terminy' : ' terminów')
}

function reset() {
  url.value = ''
  name.value = ''
  visibility.value = 'private'
  editing.value = null
  adding.value = false
}

function edit(source: CalendarSource) {
  editing.value = source.id
  name.value = source.name
  visibility.value = source.visibility
}

async function save() {
  if (pending.value || saving.value) return
  const title = name.value.trim() || 'Plan zajęć'
  saving.value = true
  try {
    const saved = editing.value
      ? await change(editing.value, title, visibility.value)
      : await connect(url.value.trim(), title, visibility.value)
    if (saved) reset()
  } finally {
    saving.value = false
  }
}

async function refresh(id: string) {
  refreshing.value = id
  try { await refreshSource(id) } finally { refreshing.value = null }
}

async function remove(source: CalendarSource) {
  if (await confirm({
    title: 'Odłączyć plan?',
    message: 'Zajęcia znikną z terminarza DuoNest. Kalendarz źródłowy pozostanie bez zmian.',
    itemHighlight: source.name, confirmText: 'Odłącz', cancelText: 'Anuluj', type: 'danger', icon: 'unlink'
  })) await disconnect(source.id)
}
</script>

<style scoped>
.sources { padding: 16px clamp(12px, 4vw, 20px) calc(24px + var(--ion-safe-area-bottom, 0px)); color: var(--dn-ink); }
.sources, form, fieldset { display: grid; gap: 12px; min-width: 0; grid-template-columns: minmax(0, 1fr); }
form, fieldset { gap: 9px; }
fieldset { padding: 0; margin: 0; border: 0; }
h3, h4, p, ol { margin: 0; }
h3, h4 { font-size: 19px; font-weight: 850; letter-spacing: -.02em; overflow-wrap: anywhere; }
h4 { font-size: 17px; }
p, ol, small { color: var(--dn-muted); line-height: 1.4; font-size: 14px; font-weight: 550; }
small { display: block; font-size: 12.5px; }
.guide { color: var(--dn-accent-ink); font-size: 14px; font-weight: 750; margin-top: -6px; }
ol { padding: 4px 0 2px 21px; }
li + li { margin-top: 5px; }
button, .loading, .list-heading, .source-heading, .choice, .actions { display: flex; align-items: center; gap: 8px; }
button { justify-content: center; min-height: 44px; padding: 6px; font-size: 14px; font-weight: 750; background: transparent; color: var(--dn-accent-ink); border-radius: 13px; }
button:disabled, fieldset:disabled { opacity: .58; }
button:focus-visible, input:focus-visible { outline: 2px solid var(--dn-accent-ink); outline-offset: 2px; }
ion-icon, ion-spinner { font-size: 19px; flex: none; width: 1em; height: 1em; }
.field, legend, .choice { font-size: 14px; font-weight: 750; }
.field { display: grid; gap: 5px; }
.field input { width: 100%; min-width: 0; border-radius: 12px; border: 1px solid var(--dn-field-line); min-height: 45px; padding: 8px 12px; color: var(--dn-ink); background: var(--dn-bg); font-size: 16px; }
.field input::placeholder { color: var(--dn-muted); opacity: 1; }
.field input[type="url"]:not(:placeholder-shown):not(:focus) { -webkit-text-security: disc; }
.permissions { display: block; }
legend { padding: 0; margin-bottom: 6px; }
.choice { padding: 7px 11px; background: var(--dn-bg); border: 1px solid var(--dn-line); gap: 12px; cursor: pointer; }
.choice:first-of-type { border-radius: 14px 14px 0 0; }
.choice:last-of-type { border-radius: 0 0 14px 14px; }
.choice.chosen { background: var(--dn-accent-deep); border-color: var(--dn-accent-ink); }
.choice ion-icon, .choice.chosen small { color: var(--dn-accent-ink); }
.choice input { flex: none; margin: 0 0 0 auto; accent-color: var(--dn-accent-ink); width: 17px; height: 17px; }
.primary { background: var(--dn-accent-ink); color: var(--dn-bg); min-height: 48px; font-size: 16px; width: 100%; }
.error, .disconnect { color: var(--dn-danger); }
.list-heading, .source-heading { justify-content: space-between; }
.list-heading span, .meta { font-size: 14px; font-weight: 750; color: var(--dn-accent-ink); }
.source { padding: 8px 14px 14px; border-radius: 18px; border: 1px solid var(--dn-line); background: var(--dn-bg); }
.disconnect { width: 44px; flex: none; margin-right: -6px; }
.source p + p { margin-top: 6px; }
.updated { font-size: 13px; }
.actions { margin-top: 12px; }
.actions button { flex: 1; background: var(--dn-canvas); }
@media (max-width: 355px) {
  .choice { gap: 8px; }
  .actions button { font-size: 13px; gap: 4px; }
}
</style>
