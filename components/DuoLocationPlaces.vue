<script lang="ts">
// The native geocoder accepts one lookup across all instances of the form.
let nativeAddressLookup = Promise.resolve()
</script>

<script setup lang="ts">
import { App } from '@capacitor/app'
import { barbellOutline, briefcaseOutline, checkmarkCircleOutline, chevronForwardOutline, heartOutline, homeOutline, locateOutline, locationOutline, pencilOutline, schoolOutline, searchOutline } from 'ionicons/icons'
import { captureLocation, maxLocationAddressQueryLength, readLocationPlaces, searchLocationAddresses, writeLocationPlaces, type LocationAddressMatch } from '~/composables/useDuoLocationPlaces'
import { locationPlaceKinds, maxSavedLocationPlaces, type LocationPlace, type LocationPlaceKind } from '../shared/locationPlaces'
import { useConfirm } from '~/composables/useConfirm'
import { isMobileUiPreview } from '~/utils/mobileUiPreview'

const props = defineProps<{ uid: string; available: boolean; visible: boolean }>()
const availabilityId = useId()
const positionGroupId = useId()
const addressQueryId = useId()
const addressListId = useId()
const addressHelpId = useId()
const { confirm } = useConfirm()
const kinds = { home: 'Dom', work: 'Praca', study: 'Uczelnia', fitness: 'Siłownia', favorite: 'Ulubione' }
const icons = { home: homeOutline, work: briefcaseOutline, study: schoolOutline, fitness: barbellOutline, favorite: heartOutline }
const places = shallowRef<LocationPlace[]>()
const editing = ref(false)
const emit = defineEmits<{ expand: [] }>()
const selected = shallowRef<LocationPlace>()
const name = ref('')
const radius = ref(150)
const kind = ref<LocationPlaceKind>('favorite')
const positionSource = ref<'current' | 'address'>('current')
const addressQuery = ref('')
const addressInput = ref<HTMLInputElement>()
const addressMatches = shallowRef<LocationAddressMatch[]>()
const addressChoice = shallowRef<LocationAddressMatch>()
const changeAddressButton = ref<HTMLButtonElement>()
const addressError = ref('')
const addressSearching = ref(false)
const activeSuggestion = ref(-1)
const operation = ref<'load' | 'save'>()
const busy = computed(() => operation.value !== undefined)
const useAddress = computed(() => !selected.value && positionSource.value === 'address')
const error = ref('')
const active = ref(true)
const canSearch = computed(() => props.available && props.visible && editing.value && useAddress.value &&
  active.value && !busy.value && !addressChoice.value)
const suggestionsOpen = computed(() => Boolean(addressMatches.value?.length))
let alive = true
let generation = 0
let listener: { remove(): Promise<void> } | undefined
let addressTimer: ReturnType<typeof setTimeout> | undefined
let addressRevision = 0

function reset() {
  generation++
  places.value = undefined
  name.value = ''
  operation.value = undefined
  closeEditor()
}

async function load() {
  if (busy.value) return
  const current = generation
  error.value = ''
  operation.value = 'load'
  try {
    const saved = await readLocationPlaces(props.uid)
    if (alive && current === generation) places.value = saved
  } catch {
    if (alive && current === generation) error.value = 'Nie udało się otworzyć zapisanych miejsc.'
  } finally { if (alive && current === generation) operation.value = undefined }
}

function clearAddressSuggestions() {
  clearTimeout(addressTimer)
  addressTimer = undefined
  addressRevision++
  addressSearching.value = false
  activeSuggestion.value = -1
  addressMatches.value = undefined
  addressError.value = ''
}

function resetAddress() {
  addressQuery.value = ''
  addressChoice.value = undefined
  clearAddressSuggestions()
}

function closeEditor() {
  editing.value = false
  selected.value = undefined
  resetAddress()
  error.value = ''
}

function edit(place?: LocationPlace) {
  resetAddress()
  selected.value = place
  name.value = place?.name ?? ''
  kind.value = place?.kind ?? 'favorite'
  radius.value = place?.radius ?? 150
  positionSource.value = 'current'
  editing.value = true
  error.value = ''
  emit('expand')
}

function queueAddressSearch(immediate = false) {
  clearAddressSuggestions()
  const query = addressQuery.value.trim()
  if (!canSearch.value || query.length < 3) return
  const uid = props.uid
  const revision = addressRevision
  const isCurrent = () => alive && canSearch.value && revision === addressRevision && uid === props.uid
  const enqueue = () => {
    addressTimer = undefined
    addressSearching.value = true
    nativeAddressLookup = nativeAddressLookup.then(async () => {
      if (!isCurrent()) return
      try {
        const matches = await searchLocationAddresses(uid, query)
        if (isCurrent()) addressMatches.value = matches
      } catch {
        if (isCurrent()) addressError.value = 'Nie udało się pobrać podpowiedzi adresu.'
      } finally {
        if (isCurrent()) addressSearching.value = false
      }
    })
  }
  if (immediate) enqueue()
  else addressTimer = setTimeout(enqueue, 550)
}

function chooseAddress(match: LocationAddressMatch) {
  clearAddressSuggestions()
  addressChoice.value = match
}

function changeAddress() {
  addressChoice.value = undefined
  queueAddressSearch()
  void nextTick(() => addressInput.value?.focus({ preventScroll: true }))
}

function handleAddressKeys(event: KeyboardEvent) {
  if (event.isComposing) return
  const matches = addressMatches.value
  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && matches?.length) {
    event.preventDefault()
    const index = activeSuggestion.value
    activeSuggestion.value = event.key === 'ArrowDown'
      ? (index + 1) % matches.length
      : index <= 0 ? matches.length - 1 : index - 1
    document.getElementById(addressListId + '-' + activeSuggestion.value)?.scrollIntoView({ block: 'nearest' })
  } else if (event.key === 'Enter') {
    event.preventDefault()
    const match = matches?.[activeSuggestion.value]
    if (match) {
      chooseAddress(match)
      void nextTick(() => changeAddressButton.value?.focus({ preventScroll: true }))
    } else if (!addressSearching.value) queueAddressSearch(true)
  } else if (event.key === 'Escape' && (suggestionsOpen.value || addressTimer !== undefined || addressSearching.value)) {
    event.preventDefault()
    event.stopPropagation()
    clearAddressSuggestions()
  }
}

async function persist(remove = false) {
  if (!props.available || !places.value || busy.value || !active.value) return
  const current = generation
  const uid = props.uid
  const previous = selected.value
  const match = useAddress.value ? addressChoice.value : undefined
  if (!remove && useAddress.value && !match) return
  if (remove && (!previous || !await confirm({
    title: 'Usunąć zapisane miejsce?', message: previous.name, type: 'danger', confirmText: 'Usuń'
  }))) return
  if (!alive || !active.value || current !== generation || !places.value) return
  operation.value = 'save'
  error.value = ''
  try {
    let next = places.value.filter(place => place.id !== previous?.id)
    if (!remove) {
      const location = previous ?? match ?? await captureLocation(uid)
      if (!alive || !active.value || current !== generation) return
      if ('accuracy' in location && location.accuracy > radius.value) {
        error.value = 'Dokładność aktualnego pomiaru jest mniejsza niż wybrany obszar. Zmierz ponownie na otwartej przestrzeni lub zwiększ promień.'
        return
      }
      const address = previous?.address ?? match?.label
      const place: LocationPlace = {
        id: previous?.id ?? crypto.randomUUID(), name: name.value.trim(), kind: kind.value, radius: radius.value,
        latitude: location.latitude, longitude: location.longitude, ...(address ? { address } : {})
      }
      next = [...next, place]
    }
    await writeLocationPlaces(uid, next)
    if (alive && current === generation) {
      places.value = next
      closeEditor()
    }
  } catch {
    if (alive && current === generation) {
      error.value = remove || previous || match
        ? 'Nie udało się zapisać zmiany. Spróbuj ponownie.'
        : 'Nie udało się zapisać bieżącej pozycji. Sprawdź dostęp do lokalizacji.'
    }
  } finally { if (alive && current === generation) operation.value = undefined }
}

watch(addressQuery, () => queueAddressSearch())
watch(positionSource, () => {
  resetAddress()
  error.value = ''
})
watch(() => props.visible, visible => {
  if (!visible) clearAddressSuggestions()
  else if (canSearch.value) queueAddressSearch()
}, { flush: 'sync' })
watch([() => props.uid, () => props.available], () => {
  reset()
  if (props.available && active.value) void load()
}, { immediate: true })
onMounted(() => {
  if (!props.available) return
  void App.addListener('appStateChange', state => {
    active.value = state.isActive
    if (!active.value) reset()
    else void load()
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
  <div class="location-places">
    <p v-if="available && !editing" class="place-intro">Zapisane miejsca i ich adresy pozostają na tym telefonie.</p>
    <p v-else-if="!available" :id="availabilityId" class="place-intro">Miejsca są przechowywane na telefonie. Możesz je wyświetlać i dodawać w aplikacji DuoNest na iOS lub Androidzie.</p>
    <p v-if="error" class="places-error" role="alert">{{ error }}</p>
    <p v-if="!places && busy" role="status">Otwieram zapisane miejsca…</p>
    <button v-else-if="available && !places" type="button" class="dn-button-secondary" @click="load">Spróbuj ponownie</button>
    <form v-else-if="editing" class="place-form" @submit.prevent="persist()">
      <header class="place-form-heading">
        <span class="place-glyph"><ion-icon :icon="icons[kind]" aria-hidden="true" /></span>
        <h3>{{ selected ? 'Edytuj miejsce' : 'Nowe miejsce' }}</h3>
      </header>
      <label class="place-field">Nazwa miejsca
        <input v-model.trim="name" :disabled="busy" required maxlength="60" autocomplete="off" placeholder="Np. Dom">
      </label>
      <div class="place-form-section">
        <p v-if="selected?.address" class="place-chosen">
          <ion-icon :icon="locationOutline" aria-hidden="true" />
          <span>{{ selected.address }}</span>
        </p>
        <fieldset v-if="!selected" class="place-source" :disabled="busy">
          <legend>Położenie</legend>
          <div class="place-source-options">
            <label>
              <input v-model="positionSource" :name="positionGroupId" type="radio" value="current">
              <span><ion-icon :icon="locateOutline" aria-hidden="true" /> Bieżąca pozycja</span>
            </label>
            <label>
              <input v-model="positionSource" :name="positionGroupId" type="radio" value="address">
              <span><ion-icon :icon="locationOutline" aria-hidden="true" /> Adres</span>
            </label>
          </div>
        </fieldset>
        <div v-if="useAddress" class="place-address-search">
          <div v-if="addressChoice" class="place-chosen">
            <ion-icon :icon="checkmarkCircleOutline" aria-hidden="true" />
            <div class="place-chosen-details">
              <strong>Wybrany adres</strong>
              <span>{{ addressChoice.label }}</span>
            </div>
            <button ref="changeAddressButton" type="button" class="place-icon-button"
              aria-label="Zmień adres" :disabled="busy" @click="changeAddress">
              <ion-icon :icon="pencilOutline" aria-hidden="true" />
            </button>
          </div>
          <template v-else>
            <label :for="addressQueryId">Adres miejsca</label>
            <div class="place-address-field">
              <ion-icon :icon="searchOutline" aria-hidden="true" />
              <input :id="addressQueryId" ref="addressInput" v-model="addressQuery" :maxlength="maxLocationAddressQueryLength"
                :disabled="busy" autocomplete="off" enterkeyhint="search" placeholder="Ulica, numer, miasto"
                role="combobox" aria-autocomplete="list" aria-haspopup="listbox" :aria-describedby="addressHelpId"
                :aria-expanded="suggestionsOpen" :aria-controls="suggestionsOpen ? addressListId : undefined"
                :aria-activedescendant="activeSuggestion >= 0 ? addressListId + '-' + activeSuggestion : undefined"
                @keydown="handleAddressKeys">
            </div>
            <p v-if="!available" :id="addressHelpId">Podpowiedzi adresów są dostępne w aplikacji na telefonie.</p>
            <template v-else>
              <div :id="addressHelpId" role="status" aria-live="polite">
                <p v-if="addressSearching">Szukam pasujących adresów…</p>
                <p v-else-if="addressMatches?.length === 0">Brak pasujących adresów. Dodaj numer budynku lub nazwę miasta.</p>
                <p v-else-if="!addressError && addressQuery.trim().length < 3">Po wpisaniu 3 znaków telefon wyszuka adres.</p>
              </div>
              <div v-if="addressError" class="place-address-error">
                <p role="alert">{{ addressError }}</p>
                <button type="button" class="dn-button-secondary" @click="queueAddressSearch(true)">Spróbuj ponownie</button>
              </div>
            </template>
            <ul v-if="suggestionsOpen" :id="addressListId" class="place-suggestions" role="listbox" aria-label="Pasujące adresy">
              <li v-for="(match, index) in addressMatches" :id="addressListId + '-' + index"
                :key="match.label + '|' + match.latitude + '|' + match.longitude" role="option"
                :aria-selected="activeSuggestion === index" @mousedown.prevent @click="chooseAddress(match)">
                <ion-icon :icon="locationOutline" aria-hidden="true" />
                <span>{{ match.label }}</span>
                <ion-icon :icon="chevronForwardOutline" aria-hidden="true" />
              </li>
            </ul>
          </template>
        </div>
      </div>
      <div class="place-parameters">
        <label class="place-field">Typ miejsca
          <select v-model="kind" :disabled="busy">
            <option v-for="value in locationPlaceKinds" :key="value" :value="value">{{ kinds[value] }}</option>
          </select>
        </label>
        <label class="place-field">Promień (m)
          <input v-model.number="radius" :disabled="busy" type="number" min="50" max="1000" required inputmode="numeric">
        </label>
      </div>
      <div class="place-actions">
        <button type="button" class="dn-button-secondary" :disabled="busy" @click="closeEditor">Anuluj</button>
        <button type="submit" class="dn-button-primary" :disabled="!available || busy || !name || (useAddress && !addressChoice)">
          {{ selected ? 'Zapisz zmiany' : 'Zapisz miejsce' }}
        </button>
      </div>
      <button v-if="selected" type="button" class="place-delete" :disabled="busy" @click="persist(true)">Usuń miejsce</button>
    </form>
    <template v-else>
      <p v-if="places?.length === 0" class="place-empty">Brak zapisanych miejsc.</p>
      <ul v-else-if="places?.length" class="place-list">
        <li v-for="place in places" :key="place.id">
          <button type="button" @click="edit(place)">
            <ion-icon :icon="icons[place.kind]" aria-hidden="true" />
            <span>
              <strong>{{ place.name }}</strong>
              <small v-if="place.address">{{ place.address }}</small>
              <small>{{ kinds[place.kind] }} · {{ place.radius }} m</small>
            </span>
          </button>
        </li>
      </ul>
      <button type="button" class="dn-button-primary place-add" :disabled="available ? !places || places.length >= maxSavedLocationPlaces : !isMobileUiPreview"
        :aria-describedby="!available ? availabilityId : undefined" @click="edit()">{{ isMobileUiPreview ? 'Podgląd dodawania miejsca' : 'Dodaj miejsce' }}</button>
    </template>
  </div>
</template>

<style scoped>
.location-places { display: grid; gap: 10px; color: var(--dn-ink); }
.location-places h3 { margin: 0; font: 700 1rem/1.26 var(--dn-sans, system-ui); }
.location-places p { margin: 0; color: var(--location-glass-muted); font-size: .8125rem; line-height: 1.45; }
.location-places button { min-height: 44px; }
.location-places :is(.place-intro, .place-empty) { padding: 12px; border: 1px solid var(--location-glass-edge); border-radius: 16px; background: var(--location-glass-control); }
.location-places .places-error { margin: 12px 0; padding: 12px; color: var(--dn-cream-ink); background: var(--dn-cream); border-radius: 12px; }
.place-list { display: grid; overflow: hidden; list-style: none; padding: 0; margin: 0; border: 1px solid var(--location-glass-edge); border-radius: 18px; background: var(--location-glass-control); }
.place-list li + li { border-top: 1px solid var(--location-glass-edge); }
.place-list button { --dn-button-surface: transparent; width: 100%; color: inherit; border: 0; padding: 9px 11px; display: flex; align-items: center; gap: 11px; text-align: left; overflow-wrap: anywhere; }
.place-list button:hover { --dn-button-surface: var(--dn-canvas); }
.place-list ion-icon { flex: none; width: 44px; height: 44px; padding: 11px; border-radius: 50%; background: var(--dn-cream); color: var(--dn-cream-ink); }
.place-list small { display: block; color: var(--location-glass-muted); }
.place-form {
  display: grid;
  gap: 15px;
  padding: clamp(12px, 4vw, 18px);
  border: 1px solid var(--location-glass-edge);
  border-radius: 20px;
  background: var(--location-glass-control);
}
.place-form-heading {
  display: flex;
  align-items: center;
  gap: 10px;
}
.place-form-heading h3 { font: 800 1.0625rem/1.26 var(--dn-sans, system-ui); }
.place-glyph {
  display: grid;
  flex: 0 0 40px;
  height: 40px;
  place-items: center;
  border-radius: 14px;
  background: var(--dn-cream);
  color: var(--dn-cream-ink);
  font-size: 19px;
}
.place-field, .place-form-section, .place-address-search {
  display: grid;
  gap: 7px;
  min-width: 0;
}
.place-parameters { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 10px; }
.place-field, .place-form legend, .place-address-search > label { font-size: .8125rem; font-weight: 750; }
.place-form :is(input:not([type="radio"]), select) {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  padding: 8px 11px;
  border: 1px solid var(--location-glass-edge);
  border-radius: 12px;
  background: var(--dn-bg);
  color: var(--dn-ink);
  font: 500 1rem/1.25 var(--dn-sans, system-ui);
}
.place-form :is(input, select):focus-visible {
  outline: 2px solid var(--dn-ink);
  outline-offset: -2px;
}
.place-source { display: block; min-width: 0; margin: 0; padding: 0; border: 0; }
.place-source legend { margin-bottom: 7px; padding: 0; }
.place-source-options {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
  gap: 4px;
  padding: 3px;
  border-radius: 16px;
  background: var(--dn-canvas);
}
.place-source label { position: relative; min-width: 0; cursor: pointer; }
.place-source label input { position: absolute; width: 1px; height: 1px; opacity: 0; }
.place-source label span {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 44px;
  padding: 5px;
  border-radius: 13px;
  font-size: .8125rem;
  font-weight: 720;
  text-align: center;
}
.place-source ion-icon { flex: none; font-size: 16px; }
.place-source input:checked + span { background: var(--dn-ink); color: var(--dn-bg); }
.place-source input:focus-visible + span { outline: 2px solid var(--dn-ink); outline-offset: 2px; }
.place-source:disabled label { opacity: .65; cursor: default; }
.place-address-search { margin-block-start: 4px; }
.place-address-field { position: relative; display: grid; align-items: center; }
.place-address-field > ion-icon { position: absolute; inset-inline-start: 11px; color: var(--dn-muted); font-size: 17px; pointer-events: none; }
.place-form .place-address-field input { padding-inline-start: 36px; }
.place-address-search [role="status"]:empty { display: none; }
.place-address-error { display: grid; justify-items: start; gap: 5px; }
.place-suggestions {
  display: grid;
  margin: 0;
  padding: 0;
  overflow: hidden;
  list-style: none;
  border: 1px solid var(--location-glass-edge);
  border-radius: 13px;
  background: var(--dn-bg);
}
.place-suggestions li {
  display: flex;
  gap: 9px;
  align-items: center;
  min-height: 44px;
  padding: 9px 10px;
  font-size: .8125rem;
  line-height: 1.35;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.place-suggestions li + li { border-block-start: 1px solid var(--dn-line); }
.place-suggestions ion-icon { flex: none; font-size: 16px; }
.place-suggestions ion-icon:last-child { margin-inline-start: auto; color: var(--dn-muted); }
.place-suggestions [aria-selected="true"] { background: var(--dn-cream); }
@media (hover: hover) {
  .place-suggestions li:hover { background: var(--dn-cream); }
}
.location-places .place-chosen {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  padding: 8px 8px 8px 11px;
  border-radius: 13px;
  background: var(--dn-canvas);
  overflow-wrap: anywhere;
}
.place-chosen > ion-icon { flex: none; font-size: 20px; }
.place-chosen-details { flex: 1; display: grid; gap: 2px; font-size: .8125rem; line-height: 1.35; }
.place-icon-button {
  display: grid;
  flex: 0 0 44px;
  place-items: center;
  border: 1px solid var(--location-glass-edge);
  border-radius: 12px;
  background: var(--dn-bg);
  color: var(--dn-ink);
  font-size: 18px;
  cursor: pointer;
}
.place-actions { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr); gap: 8px; }
.place-actions button { padding-inline: 8px; }
.place-actions .dn-button-secondary, .place-address-error .dn-button-secondary {
  border: 1px solid var(--location-glass-edge);
  background: var(--dn-bg);
}
.place-delete { justify-self: start; padding-inline: 8px; border: 0; background: transparent; color: var(--dn-danger); cursor: pointer; }
.place-add, .place-actions .dn-button-primary { background: var(--dn-ink); color: var(--dn-bg); }
.place-add:disabled, .place-actions .dn-button-primary:disabled { background: var(--dn-canvas); color: var(--location-glass-muted); opacity: 1; cursor: default; }
</style>
